import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { unstable_splitSqlQuery } from 'wrangler';
import { applyMigrations, ensureSchema, splitSqlStatements } from '../src/features/schema/apply-migrations.ts';
import { createTestDb, readMigrationFiles, type TestDb } from './support/test-db.ts';

async function appliedNames(db: D1Database): Promise<string[]> {
	const { results } = await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all<{ name: string }>();
	return results.map((row) => row.name);
}

async function tableNames(db: D1Database): Promise<string[]> {
	const { results } = await db
		.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`)
		.all<{ name: string }>();
	return results.map((row) => row.name);
}

describe('runtime schema migrations', () => {
	let t: TestDb | undefined;
	afterEach(async () => { await t?.dispose(); t = undefined; });

	it('applies every migration in name order on an empty database and records each file name', async () => {
		t = await createTestDb({ migrate: false });
		const files = await readMigrationFiles();

		const applied = await applyMigrations(t.db, [...files].reverse());

		const names = files.map((file) => file.name);
		assert.deepEqual(applied, names);
		assert.deepEqual(await appliedNames(t.db), names);
		const tables = await tableNames(t.db);
		for (const table of ['invitations', 'attendees', 'seating_tables', 'link_opens', 'audit_log']) {
			assert.ok(tables.includes(table), `missing table ${table}`);
		}
	});

	it('applies nothing the second time', async () => {
		t = await createTestDb({ migrate: false });
		const files = await readMigrationFiles();
		await applyMigrations(t.db, files);
		const before = await tableNames(t.db);

		assert.deepEqual(await applyMigrations(t.db, files), []);
		assert.deepEqual(await tableNames(t.db), before);
		assert.deepEqual(await appliedNames(t.db), files.map((file) => file.name));
	});

	it('records migrations in the same table wrangler uses, so `wrangler d1 migrations apply` skips them', async () => {
		t = await createTestDb({ migrate: false });
		await applyMigrations(t.db, await readMigrationFiles());

		const { results } = await t.db.prepare('PRAGMA table_info(d1_migrations)').all<{ name: string; type: string }>();
		assert.deepEqual(results.map((column) => [column.name, column.type]), [
			['id', 'INTEGER'],
			['name', 'TEXT'],
			['applied_at', 'TIMESTAMP'],
		]);
	});

	it('lets two instances start at once: both succeed and each migration is applied once', async () => {
		t = await createTestDb({ migrate: false });
		const files = await readMigrationFiles();

		await Promise.all([applyMigrations(t.db, files), applyMigrations(t.db, files)]);

		assert.deepEqual(await appliedNames(t.db), files.map((file) => file.name));
	});

	it('rolls back a failing migration whole and keeps the ones before it', async () => {
		t = await createTestDb({ migrate: false });
		const broken = [
			{ name: '0001_ok.sql', sql: 'CREATE TABLE first_table (id INTEGER PRIMARY KEY);' },
			{ name: '0002_broken.sql', sql: 'CREATE TABLE second_table (id INTEGER PRIMARY KEY);\nINSERT INTO missing_table VALUES (1);' },
		];

		await assert.rejects(applyMigrations(t.db, broken));

		assert.deepEqual(await appliedNames(t.db), ['0001_ok.sql']);
		const tables = await tableNames(t.db);
		assert.ok(tables.includes('first_table'));
		assert.ok(!tables.includes('second_table'));
	});

	it('retries on the next request after a failed run instead of remembering the failure', async () => {
		t = await createTestDb({ migrate: false });
		const broken = [{ name: '0001_broken.sql', sql: 'INSERT INTO missing_table VALUES (1);' }];
		const fixed = [{ name: '0001_broken.sql', sql: 'CREATE TABLE fixed_table (id INTEGER PRIMARY KEY);' }];

		await assert.rejects(ensureSchema(t.db, broken));
		await ensureSchema(t.db, fixed);

		assert.deepEqual(await appliedNames(t.db), ['0001_broken.sql']);
	});
});

describe('splitSqlStatements', () => {
	it('splits on semicolons outside quotes and comments, dropping the comments', () => {
		const sql = [
			'-- a comment; with a semicolon',
			"CREATE TABLE a (note TEXT DEFAULT 'x;y');",
			'/* block; comment */',
			'CREATE TABLE "b;c" (id INTEGER);',
			"INSERT INTO a VALUES ('it''s; fine')",
		].join('\n');

		assert.deepEqual(splitSqlStatements(sql), [
			"CREATE TABLE a (note TEXT DEFAULT 'x;y')",
			'CREATE TABLE "b;c" (id INTEGER)',
			"INSERT INTO a VALUES ('it''s; fine')",
		]);
	});

	it('refuses triggers, whose bodies contain semicolons', () => {
		assert.throws(
			() => splitSqlStatements('CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1; END;'),
			/Triggers are not supported/,
		);
	});

	it('splits every repository migration into the same number of statements as wrangler', async () => {
		for (const file of await readMigrationFiles()) {
			assert.equal(splitSqlStatements(file.sql).length, unstable_splitSqlQuery(file.sql).length, file.name);
		}
	});
});
