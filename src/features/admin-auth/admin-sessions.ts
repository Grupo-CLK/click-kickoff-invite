import { auditIfChangedStatement, auditStatement } from '../audit/audit-log.ts';
import { NOW_SQL } from '../db/d1.ts';
import { generateSecretToken } from '../invitations/tokens.ts';
import type { AdminAccounts } from './admin-accounts.ts';
import { encodeBase64url, verifyPassword } from './passwords.ts';

export const SESSION_COOKIE = '__Host-admin_session';
export const SESSION_HOURS = 12;
export const MAX_FAILED_SIGN_INS = 5;
export const FAILED_SIGN_IN_WINDOW_MINUTES = 15;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export type SignInAttempt = { username: string; password: string; clientAddress: string };
export type SignInResult = { ok: true; token: string } | { ok: false; reason: 'wrong_credentials' | 'too_many_attempts' };

/**
 * Opens a session when the password matches the username's hash. An address
 * with `MAX_FAILED_SIGN_INS` failures in the last
 * `FAILED_SIGN_IN_WINDOW_MINUTES` is refused before checking the password; a
 * successful sign-in clears that address's failures.
 */
export async function signIn(db: D1Database, accounts: AdminAccounts, attempt: SignInAttempt): Promise<SignInResult> {
	const username = attempt.username.trim().toLowerCase().slice(0, 100);
	const failures = await db
		.prepare(
			`SELECT COUNT(*) AS failures FROM admin_sign_in_attempts
			 WHERE client_address = ? AND succeeded = 0
			   AND attempted_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)`,
		)
		.bind(attempt.clientAddress, `-${FAILED_SIGN_IN_WINDOW_MINUTES} minutes`)
		.first<number>('failures');
	if ((failures ?? 0) >= MAX_FAILED_SIGN_INS) return { ok: false, reason: 'too_many_attempts' };

	const hash = accounts.get(username);
	if (hash === undefined || !(await verifyPassword(attempt.password, hash))) {
		await db
			.prepare('INSERT INTO admin_sign_in_attempts (client_address, username, succeeded) VALUES (?, ?, 0)')
			.bind(attempt.clientAddress, username)
			.run();
		return { ok: false, reason: 'wrong_credentials' };
	}

	const token = generateSecretToken();
	await db.batch([
		db.prepare(`DELETE FROM admin_sessions WHERE expires_at <= ${NOW_SQL}`),
		db.prepare(`DELETE FROM admin_sign_in_attempts WHERE attempted_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')`),
		db.prepare('DELETE FROM admin_sign_in_attempts WHERE client_address = ? AND succeeded = 0').bind(attempt.clientAddress),
		db
			.prepare('INSERT INTO admin_sign_in_attempts (client_address, username, succeeded) VALUES (?, ?, 1)')
			.bind(attempt.clientAddress, username),
		db
			.prepare(
				`INSERT INTO admin_sessions (token_hash, username, account_hash, expires_at)
				 VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?))`,
			)
			.bind(await hashToken(token), username, hash, `+${SESSION_HOURS} hours`),
		auditStatement(db, { actor: username, action: 'admin.signed_in', entity: 'admin_session', entityId: null }),
	]);
	return { ok: true, token };
}

/**
 * The admin a session token belongs to, or null when the token is missing,
 * unknown or expired, or its admin is no longer in `ADMINS` or has a new
 * password since signing in.
 */
export async function sessionUser(db: D1Database, accounts: AdminAccounts, token: string | undefined): Promise<string | null> {
	if (!token || !TOKEN_PATTERN.test(token)) return null;
	const session = await db
		.prepare(`SELECT username, account_hash FROM admin_sessions WHERE token_hash = ? AND expires_at > ${NOW_SQL}`)
		.bind(await hashToken(token))
		.first<{ username: string; account_hash: string }>();
	return session !== null && accounts.get(session.username) === session.account_hash ? session.username : null;
}

/** Closes the session of `token`, audited as `actor` when one was open. */
export async function signOut(db: D1Database, token: string | undefined, actor: string): Promise<void> {
	if (!token || !TOKEN_PATTERN.test(token)) return;
	await db.batch([
		db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(await hashToken(token)),
		auditIfChangedStatement(db, { actor, action: 'admin.signed_out', entity: 'admin_session', entityId: null }),
	]);
}

async function hashToken(token: string): Promise<string> {
	return encodeBase64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}
