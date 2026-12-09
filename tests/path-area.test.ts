import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isAdminRequest } from '../src/features/admin-auth/admin-guard.ts';
import { isGuestRequest } from '../src/features/guest/guest-routes.ts';
import { isPathUnder } from '../src/features/routing/path-area.ts';

const INPUTS: [pathname: string, routePattern: string][] = [
	['/admin', '/admin'],
	['/admin/tables', '/404'],
	['/%61dmin', '/404'],
	['/%2e%2e/admin', '/404'],
	['/ADMIN/', '/404'],
	['//admin', '/404'],
	['/x', '/admin/invitations/[id]'],
	['/x', '/ADMIN'],
	['/%E0%A4%A', '/404'],
	['/administrator', '/administrator'],
	['/administracion', '/404'],
	['/i', '/i'],
	['/i/abc', '/i/[token]'],
	['/I/abc', '/404'],
	['/%69/abc', '/404'],
	['//i/abc', '/404'],
	['/index', '/index'],
	['/invoice', '/invoice'],
	['/', '/'],
	['/api/health', '/api/health'],
];

describe('path area', () => {
	it('the admin and guest guards are the shared matcher with their prefix', () => {
		for (const [pathname, routePattern] of INPUTS) {
			assert.equal(isAdminRequest(pathname, routePattern), isPathUnder('/admin', pathname, routePattern), `${pathname} ${routePattern}`);
			assert.equal(isGuestRequest(pathname, routePattern), isPathUnder('/i', pathname, routePattern), `${pathname} ${routePattern}`);
		}
	});

	it('matches the prefix itself and anything under it, decoded, lowercased and with repeated slashes collapsed', () => {
		assert.equal(isPathUnder('/admin', '/admin', '/404'), true);
		assert.equal(isPathUnder('/admin', '/admin/x/y', '/404'), true);
		assert.equal(isPathUnder('/admin', '/%2561dmin', '/404'), false);
		assert.equal(isPathUnder('/admin', '/%61DMIN', '/404'), true);
		assert.equal(isPathUnder('/admin', '//admin//x', '/404'), true);
	});

	it('matches by the route pattern even when the path does not', () => {
		assert.equal(isPathUnder('/admin', '/x', '/Admin/tables'), true);
		assert.equal(isPathUnder('/admin', '/x', '/other'), false);
	});

	it('treats a path that cannot be decoded as inside the area', () => {
		assert.equal(isPathUnder('/admin', '/%E0%A4%A', '/404'), true);
		assert.equal(isPathUnder('/i', '/%E0%A4%A', '/404'), true);
	});

	it('does not match a longer name that merely starts with the prefix', () => {
		assert.equal(isPathUnder('/admin', '/administrator', '/administrator'), false);
		assert.equal(isPathUnder('/i', '/index', '/index'), false);
		assert.equal(isPathUnder('/i', '/invoice', '/404'), false);
	});
});
