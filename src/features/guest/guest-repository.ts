import { auditIfChangedStatement, auditIfInsertedStatement } from '../audit/audit-log.ts';
import { changedRows, NOW_SQL } from '../db/d1.ts';
import { encodeBase64url } from '../admin-auth/passwords.ts';
import {
	type InvitationStatus,
	MAX_ENVELOPE_OPENS,
	setInvitationStatus,
} from '../invitations/invitation-repository.ts';
import { generateSecretToken } from '../invitations/tokens.ts';
import { isValidGuestToken } from './guest-routes.ts';

export const GUEST_VIEW_HOURS = 24;
export const GUEST_ACTOR = 'guest';
export const COMPANION_NAME_MIN = 2;
export const COMPANION_NAME_MAX = 80;
const USER_AGENT_MAX = 300;

export type GuestInvitation = {
	id: number;
	token: string;
	guestName: string;
	status: InvitationStatus;
	openCount: number;
	maxCompanions: number;
	seatingTableId: number | null;
};

export type PartyMember = { id: number; role: 'host' | 'companion'; fullName: string; qrCode: string };

/**
 * Name of the cookie that holds the view session of one invitation. It carries
 * the invitation id so two links opened in the same browser keep separate
 * sessions instead of overwriting each other's.
 */
export function guestViewCookieName(invitationId: number): string {
	return `__Host-guest_view_${invitationId}`;
}

/** An attendee id taken from a request: a plain positive number of at most nine digits, or null. */
export function parseAttendeeId(value: string | null | undefined): number | null {
	const text = (value ?? '').trim();
	return /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null;
}

export async function findInvitationByToken(db: D1Database, token: string | undefined): Promise<GuestInvitation | null> {
	if (!isValidGuestToken(token)) return null;
	const row = await db
		.prepare(
			`SELECT id, token, guest_name, status, open_count, max_companions, seating_table_id
			 FROM invitations WHERE token = ?`,
		)
		.bind(token)
		.first<{
			id: number;
			token: string;
			guest_name: string;
			status: InvitationStatus;
			open_count: number;
			max_companions: number;
			seating_table_id: number | null;
		}>();
	if (!row) return null;
	return {
		id: row.id,
		token: row.token,
		guestName: row.guest_name,
		status: row.status,
		openCount: row.open_count,
		maxCompanions: row.max_companions,
		seatingTableId: row.seating_table_id,
	};
}

export type OpenResult =
	| { ok: true; sessionToken: string }
	| { ok: false; reason: 'not_found' | 'already_attending' | 'opens_used_up' };

/**
 * Spends one envelope open and starts a view session. The limit check, the
 * count, the `link_opens` row, the session and the audit row are one batch
 * where each statement runs only if the update before it changed a row, so
 * concurrent taps never pass `MAX_ENVELOPE_OPENS` and nothing is half written.
 * An attending guest already has the pass and spends nothing.
 */
export async function openEnvelope(db: D1Database, invitationId: number, userAgent: string | null): Promise<OpenResult> {
	const sessionToken = generateSecretToken();
	const results = await db.batch([
		db.prepare(`DELETE FROM guest_view_sessions WHERE expires_at <= ${NOW_SQL}`),
		db.prepare(
			`UPDATE invitations SET open_count = open_count + 1, updated_at = ${NOW_SQL}
			 WHERE id = ?1 AND open_count < ?2 AND status != 'attending'`,
		).bind(invitationId, MAX_ENVELOPE_OPENS),
		db.prepare('INSERT INTO link_opens (invitation_id, user_agent) SELECT ?, ? WHERE changes() = 1')
			.bind(invitationId, userAgent === null ? null : userAgent.slice(0, USER_AGENT_MAX)),
		db.prepare(
			`INSERT INTO guest_view_sessions (token_hash, invitation_id, expires_at)
			 SELECT ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?) WHERE changes() = 1`,
		).bind(await hashToken(sessionToken), invitationId, `+${GUEST_VIEW_HOURS} hours`),
		auditIfChangedStatement(db, {
			actor: GUEST_ACTOR,
			action: 'invitation.envelope_opened',
			entity: 'invitation',
			entityId: invitationId,
		}),
	]);
	if (changedRows(results, 1)) return { ok: true, sessionToken };

	const current = await db
		.prepare('SELECT status FROM invitations WHERE id = ?')
		.bind(invitationId)
		.first<{ status: InvitationStatus }>();
	if (!current) return { ok: false, reason: 'not_found' };
	return { ok: false, reason: current.status === 'attending' ? 'already_attending' : 'opens_used_up' };
}

/** Whether `token` is an unexpired view session of this invitation. */
export async function hasValidViewSession(db: D1Database, invitationId: number, token: string | undefined): Promise<boolean> {
	if (!isValidGuestToken(token)) return false;
	const session = await db
		.prepare(
			`SELECT 1 AS found FROM guest_view_sessions
			 WHERE token_hash = ? AND invitation_id = ? AND expires_at > ${NOW_SQL}`,
		)
		.bind(await hashToken(token), invitationId)
		.first();
	return session !== null;
}

/** Deletes the view session behind `token`; a missing, forged or foreign token deletes nothing. */
export async function endViewSession(db: D1Database, invitationId: number, token: string | undefined): Promise<void> {
	if (!isValidGuestToken(token)) return;
	await db
		.prepare('DELETE FROM guest_view_sessions WHERE token_hash = ? AND invitation_id = ?')
		.bind(await hashToken(token), invitationId)
		.run();
}

export type RespondResult = { ok: true; changed: boolean } | { ok: false; reason: 'not_found' | 'standby' };

/**
 * Records the guest's answer through the same status change the admin uses, so
 * a declined party gives its seats back. A standby invitation can only be
 * changed by an admin.
 */
export async function respondToInvitation(
	db: D1Database,
	invitationId: number,
	answer: 'attending' | 'declined',
): Promise<RespondResult> {
	const current = await db
		.prepare('SELECT status FROM invitations WHERE id = ?')
		.bind(invitationId)
		.first<{ status: InvitationStatus }>();
	if (!current) return { ok: false, reason: 'not_found' };
	if (current.status === 'standby') return { ok: false, reason: 'standby' };
	if (current.status === answer) return { ok: true, changed: false };
	if (await setInvitationStatus(db, invitationId, answer, GUEST_ACTOR, { onlyFrom: current.status })) {
		return { ok: true, changed: true };
	}
	// The status changed between the read and the write (an admin acted at the
	// same moment): the answer was not applied, so report what holds now.
	const now = await db
		.prepare('SELECT status FROM invitations WHERE id = ?')
		.bind(invitationId)
		.first<{ status: InvitationStatus }>();
	if (!now) return { ok: false, reason: 'not_found' };
	if (now.status === 'standby') return { ok: false, reason: 'standby' };
	return { ok: true, changed: false };
}

export type AddCompanionResult =
	| { ok: true; attendeeId: number }
	| { ok: false; reason: 'invalid_name' | 'not_found' | 'not_attending' | 'max_reached' | 'table_full' };

/** A companion name without surrounding or repeated whitespace, or null when its length is out of range. */
export function normalizeCompanionName(value: string): string | null {
	const name = value.trim().replace(/\s+/g, ' ');
	const length = [...name].length;
	return length >= COMPANION_NAME_MIN && length <= COMPANION_NAME_MAX ? name : null;
}

/**
 * Adds a companion in one conditional INSERT: the invitation must be
 * attending, below its `max_companions`, and, when seated, its table must
 * still have a free seat. Two companions added at the same time cannot pass
 * either limit.
 */
export async function addCompanion(db: D1Database, invitationId: number, fullName: string): Promise<AddCompanionResult> {
	const name = normalizeCompanionName(fullName);
	if (name === null) return { ok: false, reason: 'invalid_name' };

	const results = await db.batch([
		db.prepare(
			`INSERT INTO attendees (invitation_id, role, full_name, qr_code)
			 SELECT ?1, 'companion', ?2, ?3
			 WHERE EXISTS (
				SELECT 1 FROM invitations i
				WHERE i.id = ?1 AND i.status = 'attending'
				  AND i.max_companions > (SELECT COUNT(*) FROM attendees WHERE invitation_id = ?1 AND role = 'companion')
				  AND (i.seating_table_id IS NULL
				       OR (SELECT capacity FROM seating_tables WHERE id = i.seating_table_id) >=
				          (SELECT COUNT(*) FROM attendees a JOIN invitations j ON j.id = a.invitation_id
				           WHERE j.seating_table_id = i.seating_table_id) + 1))`,
		).bind(invitationId, name, generateSecretToken()),
		auditIfInsertedStatement(db, {
			actor: GUEST_ACTOR,
			action: 'attendee.added',
			entity: 'attendee',
			details: { invitationId, role: 'companion', fullName: name },
		}),
	]);
	if (changedRows(results, 0)) return { ok: true, attendeeId: Number(results[0]?.meta.last_row_id) };

	const invitation = await db
		.prepare(
			`SELECT status, max_companions,
				(SELECT COUNT(*) FROM attendees WHERE invitation_id = invitations.id AND role = 'companion') AS companions
			 FROM invitations WHERE id = ?`,
		)
		.bind(invitationId)
		.first<{ status: InvitationStatus; max_companions: number; companions: number }>();
	if (!invitation) return { ok: false, reason: 'not_found' };
	if (invitation.status !== 'attending') return { ok: false, reason: 'not_attending' };
	if (invitation.companions >= invitation.max_companions) return { ok: false, reason: 'max_reached' };
	return { ok: false, reason: 'table_full' };
}

/** Removes a companion of this invitation. The host and other parties' attendees never match. */
export async function removeCompanion(
	db: D1Database,
	invitationId: number,
	attendeeId: number,
): Promise<{ ok: true } | { ok: false; reason: 'not_found' }> {
	const results = await db.batch([
		db.prepare(
			`DELETE FROM attendees
			 WHERE id = ?1 AND invitation_id = ?2 AND role = 'companion'
			   AND EXISTS (SELECT 1 FROM invitations WHERE id = ?2 AND status = 'attending')`,
		).bind(attendeeId, invitationId),
		auditIfChangedStatement(db, {
			actor: GUEST_ACTOR,
			action: 'attendee.removed',
			entity: 'attendee',
			entityId: attendeeId,
			details: { invitationId, role: 'companion' },
		}),
	]);
	return changedRows(results, 0) ? { ok: true } : { ok: false, reason: 'not_found' };
}

/** The host first, then the companions in the order they were added. */
export async function listParty(db: D1Database, invitationId: number): Promise<PartyMember[]> {
	const { results } = await db
		.prepare(
			`SELECT id, role, full_name, qr_code FROM attendees
			 WHERE invitation_id = ? ORDER BY role = 'companion', id`,
		)
		.bind(invitationId)
		.all<{ id: number; role: 'host' | 'companion'; full_name: string; qr_code: string }>();
	return results.map((row) => ({ id: row.id, role: row.role, fullName: row.full_name, qrCode: row.qr_code }));
}

async function hashToken(token: string): Promise<string> {
	return encodeBase64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}
