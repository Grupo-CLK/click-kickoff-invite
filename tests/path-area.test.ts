import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isAdminRequest } from '../src/features/admin-auth/admin-guard.ts';
import { isGuestRequest } from '../src/features/guest/guest-routes.ts';
import { isPathUnder } from '../src/features/routing/path-area.ts';

// Each row: the request path, the matched route, and what each guard must answer.
const CASES: [pathname: string, routePattern: string, admin: boolean, guest: boolean][] = [
	['/admin', '/admin', true, false],
	['/admin/tables', '/404', true, false],
	['/%61dmin', '/404', true, false],
	['/%2e%2e/admin', '/404', false, false],
	['/ADMIN/', '/404', true, false],
	['//admin', '/404', true, false],
	['/x', '/admin/invitations/[id]', true, false],
	['/x', '/ADMIN', true, false],
	['/%E0%A4%A', '/404', true, true],
	['/administrator', '/administrator', false, false],
	['/administracion', '/404', false, false],
	['/i', '/i', false, true],
	['/i/abc', '/i/[token]', false, true],
	['/I/abc', '/404', false, true],
	['/%69/abc', '/404', false, true],
	['//i/abc', '/404', false, true],
	['/index', '/index', false, false],
	['/invoice', '/invoice', false, false],
	['/', '/', false, false],
	['/api/health', '/api/health', false, false],
];

describe('path area', () => {
	it('the admin guard covers /admin and the guest guard covers /i, each through the shared matcher', () => {
		for (const [pathname, routePattern, admin, guest] of CASES) {
			assert.equal(isAdminRequest(pathname, routePattern), admin, `admin ${pathname} ${routePattern}`);
			assert.equal(isGuestRequest(pathname, routePattern), guest, `guest ${pathname} ${routePattern}`);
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
