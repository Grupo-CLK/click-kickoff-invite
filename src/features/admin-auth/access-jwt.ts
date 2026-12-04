/**
 * Validation of the Cloudflare Access application token that Access adds to
 * every request as the `Cf-Access-Jwt-Assertion` header.
 * https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
 */

export type AccessConfig = { teamDomain: string; audience: string };
export type AccessIdentity = { email: string };
export type AccessKeySet = { keys?: JsonWebKey[] };
export type AccessJwtVerifier = (token: string) => Promise<AccessIdentity | null>;

type VerifierOptions = {
	fetchKeys?: (url: string) => Promise<AccessKeySet>;
	/** Current time in seconds since the epoch. */
	now?: () => number;
};

const TEAM_DOMAIN_PATTERN = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;
const CLOCK_SKEW_SECONDS = 60;
const KEYS_MAX_AGE_SECONDS = 60 * 60;
const KEYS_HARD_MAX_AGE_SECONDS = 24 * 60 * 60;
const MIN_REFRESH_INTERVAL_SECONDS = 60;
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

export function isValidAccessConfig(config: AccessConfig): boolean {
	return TEAM_DOMAIN_PATTERN.test(config.teamDomain) && config.audience.trim() !== '';
}

/**
 * Returns a verifier that accepts only RS256 tokens signed by a key of the
 * configured team (looked up by `kid`, keys fetched from the configured team
 * domain, never from the token), issued by that team for this application's
 * audience, inside their validity window, and carrying an email.
 */
export function createAccessJwtVerifier(config: AccessConfig, options: VerifierOptions = {}): AccessJwtVerifier {
	const certsUrl = `${config.teamDomain}/cdn-cgi/access/certs`;
	const fetchKeys = options.fetchKeys ?? fetchKeySet;
	const now = options.now ?? (() => Math.floor(Date.now() / 1000));

	let keys = new Map<string, CryptoKey>();
	let fetchedAt: number | null = null;
	let lastAttemptAt: number | null = null;
	let inflight: Promise<void> | null = null;

	async function refresh(): Promise<void> {
		lastAttemptAt = now();
		try {
			const next = new Map<string, CryptoKey>();
			for (const jwk of (await fetchKeys(certsUrl)).keys ?? []) {
				const kid = (jwk as { kid?: unknown }).kid;
				if (jwk.kty !== 'RSA' || typeof kid !== 'string') continue;
				try {
					next.set(kid, await crypto.subtle.importKey('jwk', jwk, RS256, false, ['verify']));
				} catch {
					// Skip a key this runtime cannot import as RS256.
				}
			}
			keys = next;
			fetchedAt = now();
		} catch (error) {
			console.warn('Cloudflare Access keys could not be fetched', error instanceof Error ? error.message : error);
		}
	}

	async function keyFor(kid: string): Promise<CryptoKey | null> {
		if (inflight) await inflight;
		const current = now();
		const stale = fetchedAt === null || current - fetchedAt > KEYS_MAX_AGE_SECONDS;
		const mayRefresh = lastAttemptAt === null || current - lastAttemptAt >= MIN_REFRESH_INTERVAL_SECONDS;
		if ((stale || !keys.has(kid)) && mayRefresh) {
			inflight ??= refresh().finally(() => { inflight = null; });
			await inflight;
		}
		// Keys fetched long ago may have been revoked: past this age, an outage
		// of the certs endpoint denies access instead of trusting them.
		if (fetchedAt === null || now() - fetchedAt > KEYS_HARD_MAX_AGE_SECONDS) return null;
		return keys.get(kid) ?? null;
	}

	return async (token) => {
		const parts = token.split('.');
		if (parts.length !== 3) return null;
		const [encodedHeader = '', encodedPayload = '', encodedSignature = ''] = parts;
		const header = decodeJson(encodedHeader);
		const payload = decodeJson(encodedPayload);
		const signature = decodeBase64url(encodedSignature);
		if (!header || !payload || !signature || signature.length === 0) return null;
		if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

		const key = await keyFor(header.kid);
		if (!key) return null;
		const signed = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
		if (!(await crypto.subtle.verify(RS256.name, key, signature, signed))) return null;

		return identityFromClaims(payload, config, now());
	};
}

function identityFromClaims(claims: Record<string, unknown>, config: AccessConfig, now: number): AccessIdentity | null {
	if (claims.iss !== config.teamDomain) return null;
	const audiences = typeof claims.aud === 'string' ? [claims.aud] : claims.aud;
	if (!Array.isArray(audiences) || !audiences.includes(config.audience)) return null;
	if (typeof claims.exp !== 'number' || now > claims.exp + CLOCK_SKEW_SECONDS) return null;
	if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf - CLOCK_SKEW_SECONDS > now)) return null;
	if (typeof claims.email !== 'string' || claims.email.trim() === '') return null;
	return { email: claims.email.trim().toLowerCase() };
}

function decodeBase64url(value: string): Uint8Array<ArrayBuffer> | null {
	if (!BASE64URL_PATTERN.test(value)) return null;
	try {
		const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
		const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
		return Uint8Array.from(binary, (char) => char.charCodeAt(0));
	} catch {
		return null;
	}
}

function decodeJson(value: string): Record<string, unknown> | null {
	const bytes = decodeBase64url(value);
	if (!bytes) return null;
	try {
		const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
		return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

async function fetchKeySet(url: string): Promise<AccessKeySet> {
	// Bounded so an unresponsive certs endpoint denies admin requests promptly.
	const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5_000) });
	if (!response.ok) throw new Error(`Access certs responded ${response.status}`);
	return (await response.json()) as AccessKeySet;
}
