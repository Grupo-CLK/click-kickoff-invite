/**
 * Attributes every session cookie shares. The `__Host-` prefix requires
 * Secure, Path=/ and no Domain, and a delete only works when its path and
 * secure flag match the ones the cookie was set with.
 */
export const SESSION_COOKIE_BASE = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;

/** Options to set a session cookie that lives `maxAgeSeconds` (0 clears it). */
export function sessionCookie(maxAgeSeconds: number) {
	return { ...SESSION_COOKIE_BASE, maxAge: maxAgeSeconds };
}
