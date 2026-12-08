import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { handleGuestForm } from '../src/features/guest/guest-form.ts';
import { findInvitationByToken, hasValidViewSession, openEnvelope } from '../src/features/guest/guest-repository.ts';
import { clearTables, createTestDb, invitationToken, seedInvitation, type TestDb } from './support/test-db.ts';

describe('ending the guest view session', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	async function openedGuest() {
		const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
		const invitation = await findInvitationByToken(t.db, await invitationToken(t.db, id));
		if (!invitation) throw new Error('invitation');
		const opened = await openEnvelope(t.db, id, null);
		if (!opened.ok) throw new Error('open');
		return { invitation, sessionToken: opened.sessionToken };
	}

	function endForm(): FormData {
		const data = new FormData();
		data.append('intent', 'end_session');
		return data;
	}

	it('deletes the session row, asks the page to clear the cookie and spends no open', async () => {
		const { invitation, sessionToken } = await openedGuest();

		const outcome = await handleGuestForm(t.db, invitation, sessionToken, endForm(), null);

		assert.deepEqual(outcome, { ok: true, step: null, clearSession: true });
		assert.equal(await hasValidViewSession(t.db, invitation.id, sessionToken), false);
		const count = await t.db.prepare('SELECT COUNT(*) AS n FROM guest_view_sessions').first<{ n: number }>();
		assert.equal(count?.n, 0);
		const refreshed = await findInvitationByToken(t.db, invitation.token);
		assert.equal(refreshed?.openCount, 1);
	});

	it('removes only the session it was given, leaving the invitation other sessions alone', async () => {
		const { invitation, sessionToken } = await openedGuest();
		const second = await openEnvelope(t.db, invitation.id, null);
		if (!second.ok) throw new Error('open');

		await handleGuestForm(t.db, invitation, sessionToken, endForm(), null);

		assert.equal(await hasValidViewSession(t.db, invitation.id, second.sessionToken), true);
	});

	it('is harmless without a session or with a forged one, and still clears the cookie', async () => {
		const { invitation } = await openedGuest();

		for (const token of [undefined, 'A'.repeat(22), 'not-a-token']) {
			const outcome = await handleGuestForm(t.db, invitation, token, endForm(), null);
			assert.deepEqual(outcome, { ok: true, step: null, clearSession: true });
		}
		const count = await t.db.prepare('SELECT COUNT(*) AS n FROM guest_view_sessions').first<{ n: number }>();
		assert.equal(count?.n, 1);
	});
});
