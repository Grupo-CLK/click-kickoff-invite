/**
 * Applies the repository's D1 migrations from the Worker itself, so a deploy
 * from `main` needs no `wrangler d1 migrations apply` step. Applied
 * migrations are recorded in the same table, with the same file names, that
 * `wrangler d1 migrations apply` uses, so both ways stay interchangeable.
 */

export type Migration = { name: string; sql: string };

/** Same definition as wrangler 4 (`getCreateMigrationsTableQuery`). */
const CREATE_MIGRATIONS_TABLE = `CREATE TABLE IF NOT EXISTS d1_migrations(
	id         INTEGER PRIMARY KEY AUTOINCREMENT,
	name       TEXT UNIQUE,
	applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`;

/**
 * Applies, in file-name order, every migration not yet recorded. Each one runs
 * together with its record in one `batch()`, which D1 commits or rolls back
 * whole. Returns the names this call applied.
 */
export async function applyMigrations(db: D1Database, migrations: Migration[]): Promise<string[]> {
	await db.prepare(CREATE_MIGRATIONS_TABLE).run();
	const recorded = await appliedNames(db);
	const pending = [...migrations]
		.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
		.filter((migration) => !recorded.has(migration.name));

	const applied: string[] = [];
	for (const migration of pending) {
		const statements = splitSqlStatements(migration.sql).map((sql) => db.prepare(sql));
		try {
			await db.batch([...statements, db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(migration.name)]);
			applied.push(migration.name);
		} catch (error) {
			// Another instance may have applied it at the same moment: its batch
			// committed and this one rolled back whole. Anything else is a failure.
			if (!(await appliedNames(db)).has(migration.name)) throw error;
		}
	}
	return applied;
}

const schemaReady = new WeakMap<D1Database, Promise<void>>();

/**
 * Runs `applyMigrations` once per database binding in this isolate and shares
 * the result with concurrent requests. A failure is not remembered: the next
 * request tries again.
 */
export function ensureSchema(db: D1Database, migrations: Migration[]): Promise<void> {
	let ready = schemaReady.get(db);
	if (!ready) {
		ready = applyMigrations(db, migrations).then(
			() => undefined,
			(error: unknown) => {
				schemaReady.delete(db);
				throw error;
			},
		);
		schemaReady.set(db, ready);
	}
	return ready;
}

async function appliedNames(db: D1Database): Promise<Set<string>> {
	const { results } = await db.prepare('SELECT name FROM d1_migrations').all<{ name: string }>();
	return new Set(results.map((row) => row.name));
}

/**
 * Splits a migration file into statements on the semicolons outside quotes
 * and comments, dropping the comments. Triggers are refused because their
 * bodies hold semicolons this splitter does not track.
 */
export function splitSqlStatements(sql: string): string[] {
	const statements: string[] = [];
	let current = '';
	let i = 0;
	while (i < sql.length) {
		const char = sql[i]!;
		const pair = sql.slice(i, i + 2);
		if (pair === '--') {
			const end = sql.indexOf('\n', i);
			i = end === -1 ? sql.length : end;
		} else if (pair === '/*') {
			const end = sql.indexOf('*/', i + 2);
			if (end === -1) throw new Error('Unclosed block comment in migration');
			current += ' ';
			i = end + 2;
		} else if (char === "'" || char === '"' || char === '`') {
			let end = i + 1;
			// A doubled quote inside a quoted value is an escaped quote.
			while (end < sql.length && !(sql[end] === char && sql[end + 1] !== char)) end += sql[end] === char ? 2 : 1;
			if (end >= sql.length) throw new Error('Unclosed quote in migration');
			current += sql.slice(i, end + 1);
			i = end + 1;
		} else if (char === ';') {
			pushStatement(statements, current);
			current = '';
			i += 1;
		} else {
			current += char;
			i += 1;
		}
	}
	pushStatement(statements, current);
	return statements;
}

function pushStatement(statements: string[], text: string): void {
	const statement = text.trim();
	if (statement === '') return;
	if (/^CREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(statement)) {
		throw new Error('Triggers are not supported by the runtime migration splitter');
	}
	statements.push(statement);
}
