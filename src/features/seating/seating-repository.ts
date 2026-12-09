import { auditIfChangedStatement, auditIfInsertedStatement } from '../audit/audit-log.ts';
import { changedRows, NOW_SQL } from '../db/d1.ts';

export type SeatingTable = {
	id: number;
	name: string;
	capacity: number;
	seatsTaken: number;
	parties: number;
};

export type SeatingResult<Reason extends string> = { ok: true } | { ok: false; reason: Reason };

/**
 * People seated at a table: every attendee of every invitation assigned to it.
 * A seat is an attendee of an invitation assigned to the table; change this,
 * `addCompanion` in guest-repository.ts and the `assignInvitationToTable`
 * query together.
 */
const SEATS_TAKEN_SQL = `(SELECT COUNT(*) FROM attendees a JOIN invitations i ON i.id = a.invitation_id
	WHERE i.seating_table_id = seating_tables.id)`;

export async function listSeatingTables(db: D1Database): Promise<SeatingTable[]> {
	const { results } = await db
		.prepare(
			`SELECT id, name, capacity,
				${SEATS_TAKEN_SQL} AS seats_taken,
				(SELECT COUNT(*) FROM invitations i WHERE i.seating_table_id = seating_tables.id) AS parties
			 FROM seating_tables ORDER BY name COLLATE NOCASE`,
		)
		.all<{ id: number; name: string; capacity: number; seats_taken: number; parties: number }>();
	return results.map((row) => ({
		id: row.id,
		name: row.name,
		capacity: row.capacity,
		seatsTaken: row.seats_taken,
		parties: row.parties,
	}));
}

export async function createSeatingTable(
	db: D1Database,
	input: { name: string; capacity: number },
	actor: string,
): Promise<{ ok: true; id: number } | { ok: false; reason: 'duplicate_name' }> {
	const name = input.name.trim();
	const results = await db.batch([
		db.prepare(`INSERT INTO seating_tables (name, capacity) VALUES (?, ?) ON CONFLICT (name) DO NOTHING`)
			.bind(name, input.capacity),
		auditIfInsertedStatement(db, {
			actor,
			action: 'seating_table.created',
			entity: 'seating_table',
			details: { name, capacity: input.capacity },
		}),
	]);
	if (!changedRows(results, 0)) return { ok: false, reason: 'duplicate_name' };
	return { ok: true, id: Number(results[0]?.meta.last_row_id) };
}

export async function updateSeatingTableCapacity(
	db: D1Database,
	tableId: number,
	capacity: number,
	actor: string,
): Promise<SeatingResult<'not_found' | 'below_occupancy'>> {
	const results = await db.batch([
		db.prepare(
			`UPDATE seating_tables SET capacity = ?2, updated_at = ${NOW_SQL}
			 WHERE id = ?1 AND ?2 >= ${SEATS_TAKEN_SQL}`,
		).bind(tableId, capacity),
		auditIfChangedStatement(db, {
			actor,
			action: 'seating_table.capacity_changed',
			entity: 'seating_table',
			entityId: tableId,
			details: { capacity },
		}),
	]);
	if (changedRows(results, 0)) return { ok: true };
	return (await tableExists(db, tableId)) ? { ok: false, reason: 'below_occupancy' } : { ok: false, reason: 'not_found' };
}

export async function deleteSeatingTable(
	db: D1Database,
	tableId: number,
	actor: string,
): Promise<SeatingResult<'not_found' | 'not_empty'>> {
	const results = await db.batch([
		db.prepare(
			`DELETE FROM seating_tables
			 WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM invitations WHERE seating_table_id = ?1)`,
		).bind(tableId),
		auditIfChangedStatement(db, {
			actor,
			action: 'seating_table.deleted',
			entity: 'seating_table',
			entityId: tableId,
		}),
	]);
	if (changedRows(results, 0)) return { ok: true };
	return (await tableExists(db, tableId)) ? { ok: false, reason: 'not_empty' } : { ok: false, reason: 'not_found' };
}

/**
 * Seats the whole party of an invitation at a table. The capacity check and
 * the assignment are one statement, so two parties seated at the same time
 * cannot overbook the table.
 */
export async function assignInvitationToTable(
	db: D1Database,
	invitationId: number,
	tableId: number,
	actor: string,
): Promise<SeatingResult<'not_found' | 'declined' | 'over_capacity'>> {
	const results = await db.batch([
		db.prepare(
			`UPDATE invitations SET seating_table_id = ?2, updated_at = ${NOW_SQL}
			 WHERE id = ?1
			   AND status != 'declined'
			   AND (SELECT capacity FROM seating_tables WHERE id = ?2) >=
			       (SELECT COUNT(*) FROM attendees a JOIN invitations i ON i.id = a.invitation_id
			        WHERE i.seating_table_id = ?2 AND i.id != ?1)
			       + (SELECT COUNT(*) FROM attendees WHERE invitation_id = ?1)`,
		).bind(invitationId, tableId),
		auditIfChangedStatement(db, {
			actor,
			action: 'invitation.seated',
			entity: 'invitation',
			entityId: invitationId,
			details: { seatingTableId: tableId },
		}),
	]);
	if (changedRows(results, 0)) return { ok: true };

	const invitation = await db
		.prepare('SELECT status FROM invitations WHERE id = ?')
		.bind(invitationId)
		.first<{ status: string }>();
	if (!invitation || !(await tableExists(db, tableId))) return { ok: false, reason: 'not_found' };
	if (invitation.status === 'declined') return { ok: false, reason: 'declined' };
	return { ok: false, reason: 'over_capacity' };
}

export type UnassignResult = { ok: true } | { ok: false; reason: 'not_found' | 'not_seated' };

export async function unassignInvitation(db: D1Database, invitationId: number, actor: string): Promise<UnassignResult> {
	const results = await db.batch([
		db.prepare(
			`UPDATE invitations SET seating_table_id = NULL, updated_at = ${NOW_SQL}
			 WHERE id = ? AND seating_table_id IS NOT NULL`,
		).bind(invitationId),
		auditIfChangedStatement(db, {
			actor,
			action: 'invitation.unseated',
			entity: 'invitation',
			entityId: invitationId,
		}),
	]);
	if (changedRows(results, 0)) return { ok: true };
	const invitation = await db.prepare('SELECT 1 AS found FROM invitations WHERE id = ?').bind(invitationId).first<{ found: number }>();
	return { ok: false, reason: invitation ? 'not_seated' : 'not_found' };
}

async function tableExists(db: D1Database, tableId: number): Promise<boolean> {
	const row = await db.prepare('SELECT 1 AS found FROM seating_tables WHERE id = ?').bind(tableId).first<{ found: number }>();
	return row !== null;
}
