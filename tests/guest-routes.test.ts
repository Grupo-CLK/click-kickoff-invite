import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isGuestRequest, isValidGuestToken } from '../src/features/guest/guest-routes.ts';

describe('guest routes', () => {
	it('recognizes the guest link by matched route and by decoded, lowercased path', () => {
		assert.equal(isGuestRequest('/i/abc', '/i/[token]'), true);
		assert.equal(isGuestRequest('/i', '/i'), true);
		assert.equal(isGuestRequest('/I/abc', '/404'), true);
		assert.equal(isGuestRequest('/%69/abc', '/404'), true);
		assert.equal(isGuestRequest('//i/abc', '/404'), true);
		assert.equal(isGuestRequest('/%E0%A4%A', '/404'), true); // undecodable: fail closed, like the admin check
	});

	it('leaves other routes alone', () => {
		assert.equal(isGuestRequest('/', '/'), false);
		assert.equal(isGuestRequest('/admin', '/admin'), false);
		assert.equal(isGuestRequest('/invoice', '/invoice'), false);
		assert.equal(isGuestRequest('/api/health', '/api/health'), false);
	});

	it('accepts only the 22-character base64url shape of a generated token', () => {
		assert.equal(isValidGuestToken('A'.repeat(22)), true);
		assert.equal(isValidGuestToken('a-_B1'.repeat(4) + 'ab'), true);
		assert.equal(isValidGuestToken('A'.repeat(21)), false);
		assert.equal(isValidGuestToken('A'.repeat(23)), false);
		assert.equal(isValidGuestToken('A'.repeat(21) + '='), false);
		assert.equal(isValidGuestToken("A".repeat(21) + "'"), false);
		assert.equal(isValidGuestToken(undefined), false);
	});
});
