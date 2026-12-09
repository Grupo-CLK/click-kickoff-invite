import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { guestViewCookieName } from '../src/features/guest/guest-session-cookie.ts';
import { SESSION_COOKIE_BASE, sessionCookie } from '../src/features/http/session-cookie.ts';

describe('session cookie policy', () => {
	it('is HttpOnly, Secure, SameSite=Lax and site-wide, with no domain', () => {
		const cookie = sessionCookie(60);
		assert.equal(cookie.httpOnly, true);
		assert.equal(cookie.secure, true);
		assert.equal(cookie.sameSite, 'lax');
		assert.equal(cookie.path, '/');
		assert.equal('domain' in cookie, false);
	});

	it('differs between lifetimes only in maxAge', () => {
		const { maxAge: shortAge, ...short } = sessionCookie(0);
		const { maxAge: longAge, ...long } = sessionCookie(12 * 60 * 60);
		assert.equal(shortAge, 0);
		assert.equal(longAge, 43200);
		assert.deepEqual(short, long);
	});

	it('keeps the base attributes of a cookie that is cleared', () => {
		const { maxAge, ...rest } = sessionCookie(0);
		assert.equal(maxAge, 0);
		assert.deepEqual(rest, SESSION_COOKIE_BASE);
	});
});

describe('guest view cookie name', () => {
	it('is named after its invitation, so two links opened in one browser keep separate sessions', () => {
		assert.equal(guestViewCookieName(7), '__Host-guest_view_7');
		assert.notEqual(guestViewCookieName(7), guestViewCookieName(8));
	});
});
