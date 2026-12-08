import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { handleGuestForm, readGuestForm, stepQuery } from '../src/features/guest/guest-form.ts';
import { findInvitationByToken, listParty, openEnvelope } from '../src/features/guest/guest-repository.ts';
import { clearTables, createTestDb, invitationToken, seedInvitation, type TestDb } from './support/test-db.ts';

function form(fields: Record<string, string>): FormData {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) data.append(name, value);
	return data;
}

describe('guest form', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	async function guest(seed: Parameters<typeof seedInvitation>[1]) {
		const id = await seedInvitation(t.db, seed);
		const invitation = await findInvitationByToken(t.db, await invitationToken(t.db, id));
		if (!invitation) throw new Error('invitation');
		return invitation;
	}

	/** A live view session; an attending guest cannot open, so the status is lifted for the open. */
	async function withSession(invitationId: number): Promise<string> {
		const previous = await status(invitationId);
		await t.db.prepare(`UPDATE invitations SET status = 'pending' WHERE id = ?`).bind(invitationId).run();
		const opened = await openEnvelope(t.db, invitationId, null);
		await t.db.prepare('UPDATE invitations SET status = ? WHERE id = ?').bind(previous, invitationId).run();
		if (!opened.ok) throw new Error('open');
		return opened.sessionToken;
	}

	async function status(id: number): Promise<string | undefined> {
		return (await t.db.prepare('SELECT status FROM invitations WHERE id = ?').bind(id).first<{ status: string }>())?.status;
	}

	describe('reading the body', () => {
		it('returns null for a body that is not a form, so the page answers 400, not 500', async () => {
			const request = new Request('https://example.com/i/x', {
				method: 'POST',
				headers: { 'Content-Type': 'multipart/form-data; boundary=nope' },
				body: 'garbage',
			});

			assert.equal(await readGuestForm(request), null);
			assert.ok(await readGuestForm(new Request('https://example.com/i/x', { method: 'POST', body: new URLSearchParams({ intent: 'open' }) })));
		});
	});

	describe('the intent', () => {
		it('answers 400 for a missing form, a missing intent and an unknown intent', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com' });
			const token = await withSession(invitation.id);

			for (const body of [null, form({}), form({ intent: 'delete_everything' }), form({ intent: ['open', 'rsvp_yes'].join(',') })]) {
				const outcome = await handleGuestForm(t.db, invitation, token, body, null);
				assert.equal(!outcome.ok && outcome.status, 400);
			}
		});
	});

	describe('open', () => {
		it('spends an open, starts a session and moves on to the intro', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com' });

			const outcome = await handleGuestForm(t.db, invitation, undefined, form({ intent: 'open' }), 'UA');

			assert.equal(outcome.ok, true);
			assert.equal(outcome.ok && outcome.step, 'intro');
			assert.match(outcome.ok ? (outcome.sessionToken ?? '') : '', /^[A-Za-z0-9_-]{22}$/);
			assert.equal((await findInvitationByToken(t.db, invitation.token))?.openCount, 1);
		});

		it('does not spend another open for a guest who already has a valid session', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com' });
			const token = await withSession(invitation.id);

			const outcome = await handleGuestForm(t.db, invitation, token, form({ intent: 'open' }), null);

			assert.deepEqual(outcome, { ok: true, step: null });
			assert.equal((await findInvitationByToken(t.db, invitation.token))?.openCount, 1);
		});

		it('answers 409 when the opens are used up', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', openCount: 3 });

			const outcome = await handleGuestForm(t.db, invitation, undefined, form({ intent: 'open' }), null);

			assert.equal(!outcome.ok && outcome.status, 409);
		});

		it('sends an attending guest straight to the pass without spending an open', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'attending' });

			const outcome = await handleGuestForm(t.db, invitation, undefined, form({ intent: 'open' }), null);

			assert.deepEqual(outcome, { ok: true, step: null });
			assert.equal((await findInvitationByToken(t.db, invitation.token))?.openCount, 0);
		});
	});

	describe('answers that need a session', () => {
		it('refuses with 403 every answer and companion change without a valid session, changing nothing', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 2, companions: 1 });
			const [, companion] = await listParty(t.db, invitation.id);
			const attempts: Record<string, string>[] = [
				{ intent: 'rsvp_no' },
				{ intent: 'add_companion', full_name: 'Luis' },
				{ intent: 'remove_companion', attendee_id: String(companion!.id) },
				{ intent: 'skip_companions' },
			];

			for (const fields of attempts) {
				for (const token of [undefined, 'A'.repeat(22)]) {
					const outcome = await handleGuestForm(t.db, invitation, token, form(fields), null);
					assert.equal(!outcome.ok && outcome.status, 403, `${fields.intent} ${token}`);
				}
			}
			assert.equal(await status(invitation.id), 'attending');
			assert.equal((await listParty(t.db, invitation.id)).length, 2);
		});
	});

	describe('rsvp', () => {
		it('yes goes to the companions screen when companions are allowed, and to the pass otherwise', async () => {
			const withRoom = await guest({ name: 'Ana', email: 'ana@example.com', maxCompanions: 2 });
			const alone = await guest({ name: 'Luis', email: 'luis@example.com' });

			const first = await handleGuestForm(t.db, withRoom, await withSession(withRoom.id), form({ intent: 'rsvp_yes' }), null);
			const second = await handleGuestForm(t.db, alone, await withSession(alone.id), form({ intent: 'rsvp_yes' }), null);

			assert.deepEqual(first, { ok: true, step: 'companions' });
			assert.deepEqual(second, { ok: true, step: null });
			assert.equal(await status(withRoom.id), 'attending');
			assert.equal(await status(alone.id), 'attending');
		});

		it('no records declined and goes to the declined screen', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com' });

			const outcome = await handleGuestForm(t.db, invitation, await withSession(invitation.id), form({ intent: 'rsvp_no' }), null);

			assert.deepEqual(outcome, { ok: true, step: 'declined' });
			assert.equal(await status(invitation.id), 'declined');
		});

		it('lets a declined guest change to yes', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'declined' });

			const outcome = await handleGuestForm(t.db, invitation, await withSession(invitation.id), form({ intent: 'rsvp_yes' }), null);

			assert.equal(outcome.ok, true);
			assert.equal(await status(invitation.id), 'attending');
		});

		it('answers 409 for a standby guest and keeps the status', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'standby' });

			const outcome = await handleGuestForm(t.db, invitation, await withSession(invitation.id), form({ intent: 'rsvp_yes' }), null);

			assert.equal(!outcome.ok && outcome.status, 409);
			assert.equal(await status(invitation.id), 'standby');
		});
	});

	describe('companions', () => {
		it('adds a companion and stays on the companions screen', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 2 });
			const token = await withSession(invitation.id);

			const outcome = await handleGuestForm(t.db, invitation, token, form({ intent: 'add_companion', full_name: ' Luis Pérez ' }), null);

			assert.deepEqual(outcome, { ok: true, step: 'companions' });
			assert.deepEqual((await listParty(t.db, invitation.id)).map((m) => m.fullName), ['Ana', 'Luis Pérez']);
		});

		it('answers 400 for a bad name and 409 past the maximum', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 1 });
			const token = await withSession(invitation.id);

			const bad = await handleGuestForm(t.db, invitation, token, form({ intent: 'add_companion', full_name: 'x' }), null);
			const missing = await handleGuestForm(t.db, invitation, token, form({ intent: 'add_companion' }), null);
			await handleGuestForm(t.db, invitation, token, form({ intent: 'add_companion', full_name: 'Luis' }), null);
			const over = await handleGuestForm(t.db, invitation, token, form({ intent: 'add_companion', full_name: 'Marta' }), null);

			assert.equal(!bad.ok && bad.status, 400);
			assert.equal(!missing.ok && missing.status, 400);
			assert.equal(!over.ok && over.status, 409);
		});

		it('answers 409 when the table of the party has no room', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 2 });
			const token = await withSession(invitation.id);
			const table = await t.db.prepare(`INSERT INTO seating_tables (name, capacity) VALUES ('T', 1) RETURNING id`).first<{ id: number }>();
			await t.db.prepare('UPDATE invitations SET seating_table_id = ? WHERE id = ?').bind(table!.id, invitation.id).run();

			const outcome = await handleGuestForm(t.db, invitation, token, form({ intent: 'add_companion', full_name: 'Luis' }), null);

			assert.equal(!outcome.ok && outcome.status, 409);
		});

		it('removes a companion, and answers 400 for a bad id and 404 for one that is not theirs', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'attending', companions: 1 });
			const other = await guest({ name: 'Luis', email: 'luis@example.com', status: 'attending', companions: 1 });
			const token = await withSession(invitation.id);
			const [host, companion] = await listParty(t.db, invitation.id);
			const [, foreign] = await listParty(t.db, other.id);

			const bad = await handleGuestForm(t.db, invitation, token, form({ intent: 'remove_companion', attendee_id: 'abc' }), null);
			const notTheirs = await handleGuestForm(t.db, invitation, token, form({ intent: 'remove_companion', attendee_id: String(foreign!.id) }), null);
			const theHost = await handleGuestForm(t.db, invitation, token, form({ intent: 'remove_companion', attendee_id: String(host!.id) }), null);
			const done = await handleGuestForm(t.db, invitation, token, form({ intent: 'remove_companion', attendee_id: String(companion!.id) }), null);

			assert.equal(!bad.ok && bad.status, 400);
			assert.equal(!notTheirs.ok && notTheirs.status, 404);
			assert.equal(!theHost.ok && theHost.status, 404);
			assert.deepEqual(done, { ok: true, step: 'companions' });
			assert.equal((await listParty(t.db, other.id)).length, 2);
		});

		it('skipping the companions goes to the pass', async () => {
			const invitation = await guest({ name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 2 });

			const outcome = await handleGuestForm(t.db, invitation, await withSession(invitation.id), form({ intent: 'skip_companions' }), null);

			assert.deepEqual(outcome, { ok: true, step: null });
		});
	});

	describe('redirect query', () => {
		it('writes the step as a query string, and nothing for the pass', () => {
			assert.equal(stepQuery('intro'), '?step=intro');
			assert.equal(stepQuery('companions'), '?step=companions');
			assert.equal(stepQuery('declined'), '?step=declined');
			assert.equal(stepQuery(null), '');
		});
	});
});
