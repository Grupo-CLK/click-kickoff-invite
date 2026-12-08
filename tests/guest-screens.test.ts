import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveGuestScreen, type GuestScreenInput } from '../src/features/guest/guest-screens.ts';

const base: GuestScreenInput = {
	status: 'pending',
	openCount: 0,
	maxOpens: 3,
	hasSession: false,
	step: null,
	maxCompanions: 0,
	videoConfigured: false,
};

function screen(overrides: Partial<GuestScreenInput>): string {
	return resolveGuestScreen({ ...base, ...overrides });
}

describe('guest screen resolution', () => {
	it('shows the pass to an attending guest without spending an open, with opens left or used up, with or without session', () => {
		for (const openCount of [0, 2, 3]) {
			for (const hasSession of [false, true]) {
				assert.equal(screen({ status: 'attending', openCount, hasSession }), 'pass', `${openCount} ${hasSession}`);
			}
		}
	});

	it('shows the envelope without a session while opens remain, and the used-up screen after the last open', () => {
		for (const status of ['pending', 'declined', 'standby'] as const) {
			assert.equal(screen({ status, openCount: 0 }), 'envelope', status);
			assert.equal(screen({ status, openCount: 2 }), 'envelope', status);
			assert.equal(screen({ status, openCount: 3 }), 'opens_used_up', status);
		}
	});

	it('plays the intro after an open for a pending guest, then the convocatoria on a refresh', () => {
		assert.equal(screen({ hasSession: true, openCount: 1, step: 'intro' }), 'intro');
		assert.equal(screen({ hasSession: true, openCount: 1, step: null }), 'convocatoria');
		assert.equal(screen({ hasSession: true, openCount: 3, step: null }), 'convocatoria');
	});

	it('skips the video step while no video is configured and shows it when one is', () => {
		assert.equal(screen({ hasSession: true, step: 'video', videoConfigured: false }), 'convocatoria');
		assert.equal(screen({ hasSession: true, step: 'video', videoConfigured: true }), 'video');
	});

	it('shows the convocatoria to a declined guest with a session, who can change the answer', () => {
		assert.equal(screen({ status: 'declined', hasSession: true, step: 'intro' }), 'convocatoria');
		assert.equal(screen({ status: 'declined', hasSession: true, step: null }), 'convocatoria');
	});

	it('shows the declined screen only right after answering no', () => {
		assert.equal(screen({ status: 'declined', hasSession: true, step: 'declined' }), 'declined');
		assert.equal(screen({ status: 'pending', hasSession: true, step: 'declined' }), 'convocatoria');
	});

	it('shows the standby screen to a standby guest with a session, whatever the step', () => {
		for (const step of [null, 'intro', 'declined', 'companions'] as const) {
			assert.equal(screen({ status: 'standby', hasSession: true, step }), 'standby', String(step));
		}
	});

	it('shows the companions screen to an attending guest with a session and room for companions only', () => {
		assert.equal(screen({ status: 'attending', hasSession: true, step: 'companions', maxCompanions: 2 }), 'companions');
		assert.equal(screen({ status: 'attending', hasSession: true, step: 'companions', maxCompanions: 0 }), 'pass');
		assert.equal(screen({ status: 'attending', hasSession: false, step: 'companions', maxCompanions: 2 }), 'pass');
		assert.equal(screen({ status: 'attending', hasSession: true, step: null, maxCompanions: 2 }), 'pass');
	});

	it('shows the main menu and the program to an attending guest, with opens left or used up, with or without session', () => {
		for (const openCount of [0, 3]) {
			for (const hasSession of [false, true]) {
				const attending = { status: 'attending', openCount, hasSession, maxCompanions: 2 } as const;
				assert.equal(screen({ ...attending, step: 'menu' }), 'menu', `${openCount} ${hasSession}`);
				assert.equal(screen({ ...attending, step: 'program' }), 'program', `${openCount} ${hasSession}`);
			}
		}
	});

	it('keeps the menu and the program for attending guests: other guests get their usual screen', () => {
		for (const step of ['menu', 'program'] as const) {
			assert.equal(screen({ status: 'pending', step }), 'envelope', step);
			assert.equal(screen({ status: 'pending', openCount: 3, step }), 'opens_used_up', step);
			assert.equal(screen({ status: 'pending', hasSession: true, step }), 'convocatoria', step);
			assert.equal(screen({ status: 'declined', hasSession: true, step }), 'convocatoria', step);
			assert.equal(screen({ status: 'standby', hasSession: true, step }), 'standby', step);
		}
	});
});
