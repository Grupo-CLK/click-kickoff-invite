/**
 * Secret tokens for personalized links, QR codes and sessions: 16 random bytes
 * (128 bits) encoded as base64url without padding. Only a hash of a session
 * token is ever stored.
 */
const TOKEN_BYTES = 16;
// ceil(TOKEN_BYTES * 8 / 6) = 22 base64url characters.
const SECRET_TOKEN = /^[A-Za-z0-9_-]{22}$/;

export function encodeBase64url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function generateSecretToken(): string {
	return encodeBase64url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
}

/** Whether `value` has the shape `generateSecretToken()` produces. */
export function isSecretToken(value: unknown): value is string {
	return typeof value === 'string' && SECRET_TOKEN.test(value);
}

/** The digest stored in place of a token: SHA-256 of its UTF-8 bytes, as base64url. */
export async function hashSecretToken(token: string): Promise<string> {
	return encodeBase64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}
