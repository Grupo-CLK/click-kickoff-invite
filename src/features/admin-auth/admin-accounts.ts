import { isPasswordHash } from './passwords.ts';

/** Username → password hash, from the `ADMINS` var in `wrangler.jsonc`. */
export type AdminAccounts = ReadonlyMap<string, string>;

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/;

/**
 * Reads the `ADMINS` var: an object, or its JSON text, of username → hash.
 * An entry with an invalid username or hash is skipped with a warning, so a
 * typo locks that admin out instead of letting anyone in.
 */
export function parseAdminAccounts(value: unknown): AdminAccounts {
	let source = value;
	if (typeof source === 'string') {
		if (source.trim() === '') return new Map();
		try {
			source = JSON.parse(source);
		} catch {
			console.warn('ADMINS is not valid JSON; nobody can sign in to the admin panel');
			return new Map();
		}
	}
	if (source === null || typeof source !== 'object' || Array.isArray(source)) {
		if (source !== undefined) console.warn('ADMINS must map usernames to password hashes; nobody can sign in');
		return new Map();
	}

	const accounts = new Map<string, string>();
	for (const [username, hash] of Object.entries(source)) {
		if (USERNAME_PATTERN.test(username) && typeof hash === 'string' && isPasswordHash(hash)) {
			accounts.set(username, hash);
		} else {
			console.warn(`ADMINS entry "${username}" ignored: use \`npm run admin:password -- <username>\` to create it`);
		}
	}
	return accounts;
}
