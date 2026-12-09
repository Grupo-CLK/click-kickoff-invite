import { auditIfChangedStatement } from '../audit/audit-log.ts';
import { changedRows, NOW_SQL } from '../db/d1.ts';

export const INVITATION_STATUSES = ['pending', 'attending', 'declined', 'standby'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** Times a guest can open the envelope of their personalized link. */
export const MAX_ENVELOPE_OPENS = 3;

export function isInvitationStatus(value: unknown): value is InvitationStatus {
	return typeof value === 'string' && (INVITATION_STATUSES as readonly string[]).includes(value);
}

export type InvitationSummary = {
	id: number;
	token: string;
	guestName: string;
	email: string;
	status: InvitationStatus;
	respondedAt: string | null;
	maxCompanions: number;
	openCount: number;
	partySize: number;
	seatingTableId: number | null;
	seatingTableName: string | null;
};

export type Attendee = {
	id: number;
	role: 'host' | 'companion';
	fullName: string;
	email: string | null;
	checkedInAt: string | null;
};

export type EnvelopeOpen = { openedAt: string; userAgent: string | null };

export type InvitationDetail = InvitationSummary & {
	attendees: Attendee[];
	opens: EnvelopeOpen[];
};

type SummaryRow = {
	id: number;
	token: string;
	guest_name: string;
	email: string;
	status: InvitationStatus;
	responded_at: string | null;
	max_companions: number;
	open_count: number;
	party_size: number;
	seating_table_id: number | null;
	seating_table_name: string | null;
};

const SUMMARY_SQL = `SELECT i.id, i.token, i.guest_name, i.email, i.status, i.responded_at,
		i.max_companions, i.open_count, i.seating_table_id, t.name AS seating_table_name,
		(SELECT COUNT(*) FROM attendees a WHERE a.invitation_id = i.id) AS party_size
	FROM invitations i LEFT JOIN seating_tables t ON t.id = i.seating_table_id`;

function toSummary(row: SummaryRow): InvitationSummary {
	return {
		id: row.id,
		token: row.token,
		guestName: row.guest_name,
		email: row.email,
		status: row.status,
		respondedAt: row.responded_at,
		maxCompanions: row.max_companions,
		openCount: row.open_count,
		partySize: row.party_size,
		seatingTableId: row.seating_table_id,
		seatingTableName: row.seating_table_name,
	};
}

export async function listInvitations(db: D1Database): Promise<InvitationSummary[]> {
	const { results } = await db
		.prepare(`${SUMMARY_SQL} ORDER BY i.guest_name COLLATE NOCASE, i.id`)
		.all<SummaryRow>();
	return results.map(toSummary);
}

export async function getInvitationDetail(db: D1Database, id: number): Promise<InvitationDetail | null> {
	const [summary, attendees, opens] = await db.batch([
		db.prepare(`${SUMMARY_SQL} WHERE i.id = ?`).bind(id),
		db.prepare(
			`SELECT id, role, full_name, email, checked_in_at FROM attendees
			 WHERE invitation_id = ? ORDER BY role = 'companion', id`,
		).bind(id),
		db.prepare('SELECT opened_at, user_agent FROM link_opens WHERE invitation_id = ? ORDER BY id').bind(id),
	]);
	const row = (summary?.results as SummaryRow[] | undefined)?.[0];
	if (!row) return null;
	return {
		...toSummary(row),
		attendees: (attendees?.results as {
			id: number;
			role: 'host' | 'companion';
			full_name: string;
			email: string | null;
			checked_in_at: string | null;
		}[]).map((a) => ({
			id: a.id,
			role: a.role,
			fullName: a.full_name,
			email: a.email,
			checkedInAt: a.checked_in_at,
		})),
		opens: (opens?.results as { opened_at: string; user_agent: string | null }[]).map((o) => ({
			openedAt: o.opened_at,
			userAgent: o.user_agent,
		})),
	};
}

/**
 * Changes the RSVP status. A declined invitation also gives up its seats,
 * in the same batch, so a table never holds a party that is not coming.
 * With `onlyFrom`, the change applies only while the status is still that
 * one, so a caller that decided from a status it read cannot overwrite a
 * change made in between; it then returns false.
 */
export async function setInvitationStatus(
	db: D1Database,
	id: number,
	status: InvitationStatus,
	actor: string,
	options: { onlyFrom?: InvitationStatus } = {},
): Promise<boolean> {
	const current = await db.prepare('SELECT status FROM invitations WHERE id = ?').bind(id).first<{ status: string }>();
	if (!current) return false;
	const expected = options.onlyFrom ?? null;
	if (expected !== null && current.status !== expected) return false;
	// Saving the status it already has changes nothing: keep responded_at and write no audit row.
	if (expected === null && current.status === status) return true;
	const results = await db.batch([
		db.prepare(
			`UPDATE invitations SET
				status = ?2,
				responded_at = CASE WHEN ?2 = 'pending' THEN NULL ELSE ${NOW_SQL} END,
				seating_table_id = CASE WHEN ?2 = 'declined' THEN NULL ELSE seating_table_id END,
				updated_at = ${NOW_SQL}
			 WHERE id = ?1 AND (?3 IS NULL OR status = ?3)`,
		).bind(id, status, expected),
		auditIfChangedStatement(db, {
			actor,
			action: 'invitation.status_changed',
			entity: 'invitation',
			entityId: id,
			details: { from: current.status, to: status },
		}),
	]);
	return changedRows(results, 0);
}

export async function setMaxCompanions(
	db: D1Database,
	id: number,
	maxCompanions: number,
	actor: string,
): Promise<{ ok: true } | { ok: false; reason: 'not_found' | 'below_current_companions' }> {
	const results = await db.batch([
		db.prepare(
			`UPDATE invitations SET max_companions = ?2, updated_at = ${NOW_SQL}
			 WHERE id = ?1
			   AND ?2 >= (SELECT COUNT(*) FROM attendees WHERE invitation_id = ?1 AND role = 'companion')`,
		).bind(id, maxCompanions),
		auditIfChangedStatement(db, {
			actor,
			action: 'invitation.max_companions_changed',
			entity: 'invitation',
			entityId: id,
			details: { maxCompanions },
		}),
	]);
	if (changedRows(results, 0)) return { ok: true };
	const exists = await db.prepare('SELECT 1 AS found FROM invitations WHERE id = ?').bind(id).first();
	return { ok: false, reason: exists ? 'below_current_companions' : 'not_found' };
}

/** Gives the guest their envelope opens back; the open log is kept as history. */
export async function resetEnvelopeOpens(db: D1Database, id: number, actor: string): Promise<boolean> {
	const current = await db.prepare('SELECT open_count FROM invitations WHERE id = ?').bind(id).first<{ open_count: number }>();
	if (!current) return false;
	const results = await db.batch([
		db.prepare(`UPDATE invitations SET open_count = 0, updated_at = ${NOW_SQL} WHERE id = ?`).bind(id),
		auditIfChangedStatement(db, {
			actor,
			action: 'invitation.opens_reset',
			entity: 'invitation',
			entityId: id,
			details: { previousOpenCount: current.open_count },
		}),
	]);
	return changedRows(results, 0);
}
