/**
 * Admin passwords. Their hashes are published in `wrangler.jsonc`, in a public
 * repository, so passwords are never chosen by people: each one is generated
 * with 100 random bits, which no offline guessing can cover even with a fast
 * hash. Sign-in refuses any password not in the generated shape, so a weak
 * password cannot be configured by hand. A deliberately slow hash would add
 * little here and could exceed the Workers CPU limit on every sign-in.
 */

// 32 symbols, without the look-alikes i, l, o and 1: 5 bits per character.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz023456789';
const GROUPS = 4;
const GROUP_LENGTH = 5;
const GENERATED_PASSWORD = /^[a-hjkmnp-z02-9]{5}(?:-[a-hjkmnp-z02-9]{5}){3}$/;
const PASSWORD_HASH = /^sha256\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;

/** A new password such as `k7m2q-9xw4p-hc3ve-tr8na` (4 groups of 5, 100 bits). */
export function generatePassword(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(GROUPS * GROUP_LENGTH));
	const symbols = Array.from(bytes, (byte) => ALPHABET[byte & 31]).join('');
	const groups: string[] = [];
	for (let i = 0; i < symbols.length; i += GROUP_LENGTH) groups.push(symbols.slice(i, i + GROUP_LENGTH));
	return groups.join('-');
}

/** `sha256$<salt>$<digest>`: SHA-256 of a random 16-byte salt followed by the password. */
export async function hashPassword(password: string): Promise<string> {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	return `sha256$${encodeBase64url(salt)}$${encodeBase64url(await saltedDigest(salt, normalizePassword(password)))}`;
}

export function isPasswordHash(value: string): boolean {
	return PASSWORD_HASH.test(value);
}

/**
 * Whether `password` matches `hash`. Typing is forgiven (case, surrounding
 * spaces); a password not in the generated shape never matches.
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
	const normalized = normalizePassword(password);
	const parts = PASSWORD_HASH.exec(hash);
	if (!GENERATED_PASSWORD.test(normalized) || !parts) return false;
	const salt = decodeBase64url(parts[1]!);
	const expected = decodeBase64url(parts[2]!);
	return constantTimeEqual(await saltedDigest(salt, normalized), expected);
}

function normalizePassword(password: string): string {
	return password.trim().toLowerCase();
}

async function saltedDigest(salt: Uint8Array, password: string): Promise<Uint8Array> {
	const text = new TextEncoder().encode(password);
	const input = new Uint8Array(salt.length + text.length);
	input.set(salt);
	input.set(text, salt.length);
	return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let difference = 0;
	for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!;
	return difference === 0;
}

export function encodeBase64url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64url(value: string): Uint8Array {
	const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
	const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
	return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
