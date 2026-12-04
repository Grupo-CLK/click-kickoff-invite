import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAccessJwtVerifier, type AccessKeySet } from '../src/features/admin-auth/access-jwt.ts';
import { authorizeAdminRequest, isAdminRequest } from '../src/features/admin-auth/admin-guard.ts';

const TEAM = 'https://click-team.cloudflareaccess.com';
const AUD = 'aud-tag-123';
const NOW = 1_800_000_000;

type SigningKey = { kid: string; privateKey: CryptoKey; publicJwk: JsonWebKey };

async function signingKey(kid: string): Promise<SigningKey> {
	const pair = (await crypto.subtle.generateKey(
		{ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
		true,
		['sign', 'verify'],
	)) as CryptoKeyPair;
	const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
	return { kid, privateKey: pair.privateKey, publicJwk: { ...publicJwk, kid, alg: 'RS256', use: 'sig' } as JsonWebKey };
}

function base64url(value: string | Uint8Array): string {
	const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
	return Buffer.from(bytes).toString('base64url');
}

async function sign(key: SigningKey, claims: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
	const head = base64url(JSON.stringify({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header }));
	const body = base64url(JSON.stringify(claims));
	const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(`${head}.${body}`));
	return `${head}.${body}.${base64url(new Uint8Array(signature))}`;
}

function validClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { aud: [AUD], email: 'ana@clk.example', iss: TEAM, iat: NOW - 10, nbf: NOW - 10, exp: NOW + 600, type: 'app', ...overrides };
}

function keyServer(...keySets: SigningKey[][]) {
	const calls: string[] = [];
	let index = 0;
	const fetchKeys = async (url: string): Promise<AccessKeySet> => {
		calls.push(url);
		const keys = keySets[Math.min(index, keySets.length - 1)] ?? [];
		index++;
		return { keys: keys.map((k) => k.publicJwk) };
	};
	return { calls, fetchKeys };
}

describe('Cloudflare Access JWT verification', () => {
	it('accepts a token signed by the team key for this application and returns the email', async () => {
		const key = await signingKey('k1');
		const server = keyServer([key]);
		const verify = createAccessJwtVerifier({ teamDomain: TEAM, audience: AUD }, { fetchKeys: server.fetchKeys, now: () => NOW });

		assert.deepEqual(await verify(await sign(key, validClaims())), { email: 'ana@clk.example' });
		assert.deepEqual(await verify(await sign(key, validClaims({ aud: AUD }))), { email: 'ana@clk.example' });
		assert.deepEqual(server.calls, [`${TEAM}/cdn-cgi/access/certs`]);
	});

	it('rejects tokens for another application, another issuer, or without an email', async () => {
		const key = await signingKey('k1');
		const verify = createAccessJwtVerifier({ teamDomain: TEAM, audience: AUD }, { fetchKeys: keyServer([key]).fetchKeys, now: () => NOW });

		assert.equal(await verify(await sign(key, validClaims({ aud: ['other-app'] }))), null);
		assert.equal(await verify(await sign(key, validClaims({ iss: 'https://evil.cloudflareaccess.com' }))), null);
		assert.equal(await verify(await sign(key, validClaims({ email: undefined }))), null);
	});

	it('rejects expired and not-yet-valid tokens beyond a one-minute clock skew', async () => {
		const key = await signingKey('k1');
		const verify = createAccessJwtVerifier({ teamDomain: TEAM, audience: AUD }, { fetchKeys: keyServer([key]).fetchKeys, now: () => NOW });

		assert.equal(await verify(await sign(key, validClaims({ exp: NOW - 61 }))), null);
		assert.equal(await verify(await sign(key, validClaims({ nbf: NOW + 61 }))), null);
		assert.equal(await verify(await sign(key, validClaims({ exp: undefined }))), null);
		assert.deepEqual(await verify(await sign(key, validClaims({ exp: NOW - 30 }))), { email: 'ana@clk.example' });
	});

	it('rejects a tampered payload, a foreign signing key and non-RS256 headers', async () => {
		const key = await signingKey('k1');
		const foreign = await signingKey('k1');
		const verify = createAccessJwtVerifier({ teamDomain: TEAM, audience: AUD }, { fetchKeys: keyServer([key]).fetchKeys, now: () => NOW });
		const [head, , signature] = (await sign(key, validClaims())).split('.');
		const forgedBody = base64url(JSON.stringify(validClaims({ email: 'intruder@example.com' })));

		assert.equal(await verify(`${head}.${forgedBody}.${signature}`), null);
		assert.equal(await verify(await sign(foreign, validClaims())), null);
		assert.equal(await verify(await sign(key, validClaims(), { alg: 'HS256' })), null);
		assert.equal(await verify(`${base64url(JSON.stringify({ alg: 'none', kid: 'k1' }))}.${forgedBody}.`), null);
	});

	it('rejects malformed tokens', async () => {
		const key = await signingKey('k1');
		const verify = createAccessJwtVerifier({ teamDomain: TEAM, audience: AUD }, { fetchKeys: keyServer([key]).fetchKeys, now: () => NOW });

		for (const token of ['', 'abc', 'a.b', 'a.b.c.d', '!!.@@.##']) {
			assert.equal(await verify(token), null, token);
		}
	});

	it('refreshes the team keys once when a token uses a new key id, and rate-limits further refreshes', async () => {
		const oldKey = await signingKey('old');
		const newKey = await signingKey('new');
		const server = keyServer([oldKey], [oldKey, newKey]);
		let now = NOW;
		const verify = createAccessJwtVerifier({ teamDomain: TEAM, audience: AUD }, { fetchKeys: server.fetchKeys, now: () => now });
		await verify(await sign(oldKey, validClaims()));
		now += 120;

		assert.deepEqual(await verify(await sign(newKey, validClaims({ exp: now + 600 }))), { email: 'ana@clk.example' });
		const unknown = await signingKey('unknown');
		assert.equal(await verify(await sign(unknown, validClaims({ exp: now + 600 }))), null);
		assert.equal(await verify(await sign(unknown, validClaims({ exp: now + 600 }))), null);
		assert.equal(server.calls.length, 2);
	});

	it('keeps trusting fetched keys through a refresh outage for at most 24 hours', async () => {
		const key = await signingKey('k1');
		let online = true;
		let now = NOW;
		const verify = createAccessJwtVerifier(
			{ teamDomain: TEAM, audience: AUD },
			{
				fetchKeys: async () => {
					if (!online) throw new Error('certs unreachable');
					return { keys: [key.publicJwk] };
				},
				now: () => now,
			},
		);
		await verify(await sign(key, validClaims()));
		online = false;

		now = NOW + 2 * 60 * 60;
		assert.deepEqual(await verify(await sign(key, validClaims({ exp: now + 600 }))), { email: 'ana@clk.example' });
		now = NOW + 25 * 60 * 60;
		assert.equal(await verify(await sign(key, validClaims({ exp: now + 600 }))), null);
	});

	it('fails closed when the team keys cannot be fetched', async () => {
		const key = await signingKey('k1');
		const verify = createAccessJwtVerifier(
			{ teamDomain: TEAM, audience: AUD },
			{ fetchKeys: async () => { throw new Error('network down'); }, now: () => NOW },
		);

		assert.equal(await verify(await sign(key, validClaims())), null);
	});
});

describe('admin guard', () => {
	const allow = async () => ({ email: 'ana@clk.example' });

	it('protects the /admin routes, including encoded and differently cased paths', () => {
		assert.equal(isAdminRequest('/admin', '/'), true);
		assert.equal(isAdminRequest('/admin/tables', '/admin/tables'), true);
		assert.equal(isAdminRequest('/%61dmin', '/404'), true);
		assert.equal(isAdminRequest('/ADMIN/', '/404'), true);
		assert.equal(isAdminRequest('/x', '/admin/invitations/[id]'), true);
		assert.equal(isAdminRequest('/administracion', '/404'), false);
		assert.equal(isAdminRequest('/', '/'), false);
		assert.equal(isAdminRequest('/api/health', '/api/health'), false);
	});

	it('uses the verified Access identity when Access is configured', async () => {
		const request = new Request('https://example.com/admin', { headers: { 'Cf-Access-Jwt-Assertion': 'token' } });

		const identity = await authorizeAdminRequest(request, { teamDomain: TEAM, audience: AUD }, { allowDevIdentity: false, verify: allow });

		assert.deepEqual(identity, { email: 'ana@clk.example' });
	});

	it('denies a request without the Access assertion header', async () => {
		const request = new Request('https://example.com/admin', { headers: { Cookie: 'CF_Authorization=token' } });

		assert.equal(await authorizeAdminRequest(request, { teamDomain: TEAM, audience: AUD }, { allowDevIdentity: false, verify: allow }), null);
	});

	it('fails closed when Access is not configured outside local development', async () => {
		const request = new Request('https://example.com/admin', { headers: { 'Cf-Access-Jwt-Assertion': 'token' } });

		assert.equal(await authorizeAdminRequest(request, { teamDomain: '', audience: '' }, { allowDevIdentity: false, verify: allow }), null);
		assert.equal(await authorizeAdminRequest(request, { teamDomain: 'https://evil.example.com', audience: AUD }, { allowDevIdentity: false, verify: allow }), null);
	});

	it('uses a local identity only in local development without Access configured', async () => {
		const request = new Request('http://localhost:4321/admin');

		assert.deepEqual(
			await authorizeAdminRequest(request, { teamDomain: '', audience: '' }, { allowDevIdentity: true, verify: allow }),
			{ email: 'dev@localhost' },
		);
		assert.equal(
			await authorizeAdminRequest(request, { teamDomain: TEAM, audience: AUD }, { allowDevIdentity: true, verify: allow }),
			null,
		);
	});
});
