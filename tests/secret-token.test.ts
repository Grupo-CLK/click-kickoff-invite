import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { encodeBase64url, generateSecretToken, hashSecretToken, isSecretToken } from '../src/features/secrets/secret-token.ts';

// SHA-256('abc') as base64url, captured from the digest the stored session hashes were built with.
const ABC_HASH = 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0';

describe('secret tokens', () => {
	it('accepts only the 22-character base64url shape of a generated token', () => {
		assert.equal(isSecretToken('A'.repeat(22)), true);
		assert.equal(isSecretToken('a-_B1'.repeat(4) + 'ab'), true);
		assert.equal(isSecretToken('A'.repeat(21)), false);
		assert.equal(isSecretToken('A'.repeat(23)), false);
		assert.equal(isSecretToken('A'.repeat(21) + '='), false);
		assert.equal(isSecretToken('A'.repeat(21) + "'"), false);
		assert.equal(isSecretToken(undefined), false);
		assert.equal(isSecretToken(null), false);
		assert.equal(isSecretToken(''), false);
	});

	it('generates tokens that satisfy the shape check', () => {
		for (let i = 0; i < 200; i++) {
			const token = generateSecretToken();
			assert.equal(token.length, 22);
			assert.equal(isSecretToken(token), true);
		}
	});

	it('hashes a token to the same digest the stored session hashes use', async () => {
		assert.equal(await hashSecretToken('abc'), ABC_HASH);
	});

	it('encodes bytes as unpadded base64url', () => {
		const encoded = encodeBase64url(Uint8Array.from([251, 255, 254, 250]));
		assert.equal(encoded, '-__--g');
		assert.doesNotMatch(encoded, /[+/=]/);
	});
});
