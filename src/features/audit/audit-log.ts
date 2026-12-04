export const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export type AuditEntry = {
	actor: string;
	action: string;
	entity: string;
	entityId: number | null;
	details?: Record<string, unknown>;
};

export type AuditRecord = {
	id: number;
	actor: string;
	action: string;
	entity: string;
	entityId: number | null;
	details: Record<string, unknown> | null;
	createdAt: string;
};

const INSERT_COLUMNS = 'INSERT INTO audit_log (actor, action, entity, entity_id, details)';

function bindEntry(statement: D1PreparedStatement, entry: AuditEntry): D1PreparedStatement {
	return statement.bind(
		entry.actor,
		entry.action,
		entry.entity,
		entry.entityId,
		entry.details ? JSON.stringify(entry.details) : null,
	);
}

/** Unconditional audit row, to batch together with the change it describes. */
export function auditStatement(db: D1Database, entry: AuditEntry): D1PreparedStatement {
	return bindEntry(db.prepare(`${INSERT_COLUMNS} VALUES (?, ?, ?, ?, ?)`), entry);
}

/**
 * Audit row written only when the statement right before it in the same
 * `batch()` changed exactly one row, so a refused conditional update leaves
 * no trace and an applied one is never left unaudited.
 */
export function auditIfChangedStatement(db: D1Database, entry: AuditEntry): D1PreparedStatement {
	return bindEntry(db.prepare(`${INSERT_COLUMNS} SELECT ?, ?, ?, ?, ? WHERE changes() = 1`), entry);
}

/**
 * Like `auditIfChangedStatement`, for an INSERT right before it in the same
 * `batch()`: the audited entity id is the row that INSERT created.
 */
export function auditIfInsertedStatement(db: D1Database, entry: Omit<AuditEntry, 'entityId'>): D1PreparedStatement {
	return db
		.prepare(`${INSERT_COLUMNS} SELECT ?, ?, ?, last_insert_rowid(), ? WHERE changes() = 1`)
		.bind(entry.actor, entry.action, entry.entity, entry.details ? JSON.stringify(entry.details) : null);
}

/** Whether the statement at `index` of a `batch()` result changed at least one row. */
export function changedRows(results: D1Result[], index: number): boolean {
	return (results[index]?.meta.changes ?? 0) > 0;
}

export async function listAuditRecords(db: D1Database, limit = 200): Promise<AuditRecord[]> {
	const { results } = await db
		.prepare(
			`SELECT id, actor, action, entity, entity_id, details, created_at
			 FROM audit_log ORDER BY id DESC LIMIT ?`,
		)
		.bind(limit)
		.all<{
			id: number;
			actor: string;
			action: string;
			entity: string;
			entity_id: number | null;
			details: string | null;
			created_at: string;
		}>();
	return results.map((row) => ({
		id: row.id,
		actor: row.actor,
		action: row.action,
		entity: row.entity,
		entityId: row.entity_id,
		details: row.details ? (JSON.parse(row.details) as Record<string, unknown>) : null,
		createdAt: row.created_at,
	}));
}
