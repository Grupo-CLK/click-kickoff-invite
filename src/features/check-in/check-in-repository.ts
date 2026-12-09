import { auditIfChangedStatement } from '../audit/audit-log.ts';
import { changedRows, NOW_SQL } from '../db/d1.ts';
import { isSecretToken } from '../secrets/secret-token.ts';
import type {
	CheckInResult,
	CheckInSource,
	CheckInTarget,
	DoorPartyMember,
	DoorPerson,
	UndoResult,
} from './check-in-types.ts';

type PersonRow = {
	id: number;
	invitation_id: number;
	role: 'host' | 'companion';
	full_name: string;
	checked_in_at: string | null;
	seconds_ago: number | null;
	status: DoorPerson['invitationStatus'];
	table_name: string | null;
};

// The scanned code is only ever a WHERE value: it is never selected, so it
// cannot reach a result, a log line or an audit row. The age comes from the
// database clock so a skewed Worker clock cannot produce a negative age.
const PERSON_SELECT = `
	SELECT a.id, a.invitation_id, a.role, a.full_name, a.checked_in_at,
	       CASE WHEN a.checked_in_at IS NULL THEN NULL
	            ELSE MAX(0, CAST(strftime('%s', 'now') AS INTEGER) - CAST(strftime('%s', a.checked_in_at) AS INTEGER)) END AS seconds_ago,
	       i.status, t.name AS table_name
	FROM attendees a
	JOIN invitations i ON i.id = a.invitation_id
	LEFT JOIN seating_tables t ON t.id = i.seating_table_id`;

function toPerson(row: PersonRow): DoorPerson {
	return {
		attendeeId: row.id,
		invitationId: row.invitation_id,
		role: row.role,
		fullName: row.full_name,
		invitationStatus: row.status,
		tableName: row.table_name,
		checkedInAt: row.checked_in_at,
		secondsAgo: row.seconds_ago,
	};
}

async function findPerson(db: D1Database, target: CheckInTarget): Promise<DoorPerson | null> {
	const statement =
		'code' in target
			? db.prepare(`${PERSON_SELECT} WHERE a.qr_code = ?1`).bind(target.code)
			: db.prepare(`${PERSON_SELECT} WHERE a.id = ?1 AND a.invitation_id = ?2`).bind(target.attendeeId, target.invitationId);
	const row = await statement.first<PersonRow>();
	return row ? toPerson(row) : null;
}

/** The host first, then the companions in the order they were added. */
async function findParty(db: D1Database, invitationId: number): Promise<DoorPartyMember[]> {
	const { results } = await db
		.prepare(
			`SELECT id, role, full_name, checked_in_at IS NOT NULL AS arrived
			 FROM attendees WHERE invitation_id = ? ORDER BY role = 'companion', id`,
		)
		.bind(invitationId)
		.all<{ id: number; role: 'host' | 'companion'; full_name: string; arrived: number }>();
	return results.map((row) => ({ attendeeId: row.id, role: row.role, fullName: row.full_name, arrived: row.arrived === 1 }));
}

/**
 * What a person's state means at the door. The invitation status comes first,
 * so someone who arrived and was later set to "No asistirá" is not admitted
 * nor shown as already registered.
 */
async function classify(db: D1Database, person: DoorPerson): Promise<Extract<CheckInResult, { outcome: 'already' | 'not_attending' }> | null> {
	if (person.invitationStatus !== 'attending') return { outcome: 'not_attending', person };
	if (person.checkedInAt !== null) return { outcome: 'already', person, party: await findParty(db, person.invitationId) };
	return null;
}

/**
 * Registers the arrival with one conditional UPDATE (only a person who has not
 * arrived, of an attending invitation) and its audit row in the same batch.
 * Two devices racing for the same person change one row in total. When the
 * UPDATE changes nothing, the fresh state decides the answer. Exported for
 * tests that drive the write after a stale read.
 */
export async function admitPerson(
	db: D1Database,
	person: Pick<DoorPerson, 'attendeeId' | 'invitationId' | 'fullName'>,
	actor: string,
	source: CheckInSource,
): Promise<CheckInResult> {
	const results = await db.batch([
		db.prepare(
			`UPDATE attendees SET checked_in_at = ${NOW_SQL}, updated_at = ${NOW_SQL}
			 WHERE id = ?1 AND checked_in_at IS NULL
			   AND EXISTS (SELECT 1 FROM invitations WHERE id = attendees.invitation_id AND status = 'attending')`,
		).bind(person.attendeeId),
		auditIfChangedStatement(db, {
			actor,
			action: 'attendee.checked_in',
			entity: 'attendee',
			entityId: person.attendeeId,
			details: { invitationId: person.invitationId, fullName: person.fullName, source },
		}),
	]);
	const target = { attendeeId: person.attendeeId, invitationId: person.invitationId };
	const [fresh, party] = await Promise.all([findPerson(db, target), findParty(db, person.invitationId)]);
	if (!fresh) return { outcome: 'unknown' };
	if (changedRows(results, 0)) return { outcome: 'admitted', person: fresh, party };
	return (await classify(db, fresh)) ?? { outcome: 'unknown' };
}

export async function checkIn(db: D1Database, target: CheckInTarget, actor: string, source: CheckInSource): Promise<CheckInResult> {
	let lookup = target;
	if ('code' in target) {
		const code = target.code.trim();
		if (!isSecretToken(code)) return { outcome: 'malformed' };
		lookup = { code };
	}
	const person = await findPerson(db, lookup);
	if (!person) return { outcome: 'unknown' };
	return (await classify(db, person)) ?? admitPerson(db, person, actor, source);
}

/** Clears an arrival (for a test scan or a mistake) and audits it; the invitation id must match the person. */
export async function undoCheckIn(db: D1Database, attendeeId: number, invitationId: number, actor: string): Promise<UndoResult> {
	const person = await findPerson(db, { attendeeId, invitationId });
	if (!person) return { outcome: 'unknown' };
	const results = await db.batch([
		db.prepare(
			`UPDATE attendees SET checked_in_at = NULL, updated_at = ${NOW_SQL}
			 WHERE id = ?1 AND invitation_id = ?2 AND checked_in_at IS NOT NULL`,
		).bind(attendeeId, invitationId),
		auditIfChangedStatement(db, {
			actor,
			action: 'attendee.check_in_undone',
			entity: 'attendee',
			entityId: attendeeId,
			details: { invitationId, fullName: person.fullName, previousCheckedInAt: person.checkedInAt },
		}),
	]);
	const fresh = (await findPerson(db, { attendeeId, invitationId })) ?? person;
	return changedRows(results, 0) ? { outcome: 'undone', person: fresh } : { outcome: 'not_checked_in', person: fresh };
}
