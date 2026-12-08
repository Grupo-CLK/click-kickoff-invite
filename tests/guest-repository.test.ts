import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { MAX_ENVELOPE_OPENS } from '../src/features/invitations/invitation-repository.ts';
import {
	addCompanion,
	findInvitationByToken,
	hasValidViewSession,
	listParty,
	openEnvelope,
	removeCompanion,
	respondToInvitation,
	guestViewCookieName,
	parseAttendeeId,
} from '../src/features/guest/guest-repository.ts';
import { assignInvitationToTable, createSeatingTable } from '../src/features/seating/seating-repository.ts';
import { auditActions, clearTables, createTestDb, invitationToken, seedInvitation, type TestDb } from './support/test-db.ts';

describe('guest repository', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	async function row(id: number) {
		return t.db.prepare('SELECT status, open_count, seating_table_id FROM invitations WHERE id = ?')
			.bind(id)
			.first<{ status: string; open_count: number; seating_table_id: number | null }>();
	}

	async function count(sql: string, ...values: unknown[]): Promise<number> {
		return (await t.db.prepare(sql).bind(...values).first<number>('n')) ?? -1;
	}

	async function seatAt(id: number, capacity: number): Promise<number> {
		const table = await createSeatingTable(t.db, { name: `Table ${capacity}`, capacity }, 'admin');
		if (!table.ok) throw new Error('table');
		const seated = await assignInvitationToTable(t.db, id, table.id, 'admin');
		if (!seated.ok) throw new Error('seat');
		return table.id;
	}

	async function openedSession(id: number): Promise<string> {
		const opened = await openEnvelope(t.db, id, 'test agent');
		if (!opened.ok) throw new Error('open');
		return opened.sessionToken;
	}

	describe('finding an invitation by token', () => {
		it('finds the invitation of a token and nothing for an unknown or malformed one', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', maxCompanions: 2 });
			const token = await invitationToken(t.db, id);

			const found = await findInvitationByToken(t.db, token);
			assert.deepEqual(found && { id: found.id, guestName: found.guestName, status: found.status, openCount: found.openCount, maxCompanions: found.maxCompanions }, {
				id, guestName: 'Ana', status: 'pending', openCount: 0, maxCompanions: 2,
			});
			assert.equal(await findInvitationByToken(t.db, 'A'.repeat(22)), null);
			assert.equal(await findInvitationByToken(t.db, "' OR 1=1 --"), null);
			assert.equal(await findInvitationByToken(t.db, undefined), null);
		});
	});

	describe('opening the envelope', () => {
		it('spends one open, logs it with the user agent and starts a session, all audited as the guest', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

			const opened = await openEnvelope(t.db, id, 'Mozilla/5.0 test');

			assert.equal(opened.ok, true);
			assert.equal((await row(id))?.open_count, 1);
			const log = await t.db.prepare('SELECT user_agent FROM link_opens WHERE invitation_id = ?').bind(id).all<{ user_agent: string | null }>();
			assert.deepEqual(log.results, [{ user_agent: 'Mozilla/5.0 test' }]);
			assert.equal(await count('SELECT COUNT(*) AS n FROM guest_view_sessions WHERE invitation_id = ?', id), 1);
			assert.deepEqual(await auditActions(t.db), ['invitation.envelope_opened']);
			const actor = await t.db.prepare('SELECT actor, entity_id FROM audit_log').first<{ actor: string; entity_id: number }>();
			assert.deepEqual(actor, { actor: 'guest', entity_id: id });
		});

		it('truncates a long user agent and stores none as null', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

			await openEnvelope(t.db, id, 'x'.repeat(1000));
			await openEnvelope(t.db, id, null);

			const log = await t.db.prepare('SELECT user_agent FROM link_opens ORDER BY id').all<{ user_agent: string | null }>();
			assert.equal(log.results[0]?.user_agent?.length, 300);
			assert.equal(log.results[1]?.user_agent, null);
		});

		it('refuses the open after the limit and leaves no trace of the refusal', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
			for (let i = 0; i < MAX_ENVELOPE_OPENS; i++) assert.equal((await openEnvelope(t.db, id, null)).ok, true);

			const refused = await openEnvelope(t.db, id, null);

			assert.deepEqual(refused, { ok: false, reason: 'opens_used_up' });
			assert.equal((await row(id))?.open_count, MAX_ENVELOPE_OPENS);
			assert.equal(await count('SELECT COUNT(*) AS n FROM link_opens WHERE invitation_id = ?', id), MAX_ENVELOPE_OPENS);
			assert.equal(await count('SELECT COUNT(*) AS n FROM guest_view_sessions'), MAX_ENVELOPE_OPENS);
			assert.equal(await count('SELECT COUNT(*) AS n FROM audit_log'), MAX_ENVELOPE_OPENS);
		});

		it('lets exactly one of four concurrent opens through when one open is left', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', openCount: MAX_ENVELOPE_OPENS - 1 });

			const results = await Promise.all([1, 2, 3, 4].map(() => openEnvelope(t.db, id, 'race')));

			assert.equal(results.filter((result) => result.ok).length, 1);
			assert.equal((await row(id))?.open_count, MAX_ENVELOPE_OPENS);
			assert.equal(await count('SELECT COUNT(*) AS n FROM link_opens WHERE invitation_id = ?', id), 1);
			assert.equal(await count('SELECT COUNT(*) AS n FROM guest_view_sessions WHERE invitation_id = ?', id), 1);
			assert.equal(await count('SELECT COUNT(*) AS n FROM audit_log'), 1);
		});

		it('does not spend an open on an attending guest, who already has the pass', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending' });

			assert.deepEqual(await openEnvelope(t.db, id, null), { ok: false, reason: 'already_attending' });
			assert.equal((await row(id))?.open_count, 0);
			assert.equal(await count('SELECT COUNT(*) AS n FROM guest_view_sessions'), 0);
		});

		it('refuses an unknown invitation', async () => {
			assert.deepEqual(await openEnvelope(t.db, 999_999, null), { ok: false, reason: 'not_found' });
		});

		it('drops expired sessions of the invitation when a new one starts', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
			await t.db.prepare(
				`INSERT INTO guest_view_sessions (token_hash, invitation_id, expires_at) VALUES ('old', ?, '2020-01-01T00:00:00.000Z')`,
			).bind(id).run();

			await openEnvelope(t.db, id, null);

			assert.equal(await count(`SELECT COUNT(*) AS n FROM guest_view_sessions WHERE token_hash = 'old'`), 0);
		});
	});

	describe('view sessions', () => {
		it('validates the token of an open, only for its own invitation', async () => {
			const ana = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
			const luis = await seedInvitation(t.db, { name: 'Luis', email: 'luis@example.com' });
			const token = await openedSession(ana);

			assert.equal(await hasValidViewSession(t.db, ana, token), true);
			assert.equal(await hasValidViewSession(t.db, luis, token), false);
		});

		it('rejects a missing, malformed, unknown or expired token', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
			const token = await openedSession(id);

			assert.equal(await hasValidViewSession(t.db, id, undefined), false);
			assert.equal(await hasValidViewSession(t.db, id, 'short'), false);
			assert.equal(await hasValidViewSession(t.db, id, 'A'.repeat(22)), false);
			await t.db.prepare(`UPDATE guest_view_sessions SET expires_at = '2020-01-01T00:00:00.000Z'`).run();
			assert.equal(await hasValidViewSession(t.db, id, token), false);
		});

		it('stores only a hash of the token and lasts 24 hours', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
			const token = await openedSession(id);

			const stored = await t.db.prepare(
				`SELECT token_hash, (julianday(expires_at) - julianday(created_at)) * 24 AS hours FROM guest_view_sessions`,
			).first<{ token_hash: string; hours: number }>();
			assert.notEqual(stored?.token_hash, token);
			assert.match(stored?.token_hash ?? '', /^[A-Za-z0-9_-]{43}$/);
			assert.ok(Math.abs((stored?.hours ?? 0) - 24) < 0.01);
		});
	});

	describe('answering the invitation', () => {
		it('records yes and no as the guest, and a declined guest gives up the seats', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
			await seatAt(id, 4);

			assert.deepEqual(await respondToInvitation(t.db, id, 'attending'), { ok: true, changed: true });
			assert.equal((await row(id))?.status, 'attending');
			assert.deepEqual(await respondToInvitation(t.db, id, 'declined'), { ok: true, changed: true });
			assert.deepEqual(await row(id), { status: 'declined', open_count: 0, seating_table_id: null });
			const audit = await t.db.prepare(`SELECT actor, action FROM audit_log WHERE action = 'invitation.status_changed'`).all<{ actor: string }>();
			assert.deepEqual(audit.results.map((r) => r.actor), ['guest', 'guest']);
		});

		it('does nothing when the answer is the current status', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending' });

			assert.deepEqual(await respondToInvitation(t.db, id, 'attending'), { ok: true, changed: false });
			assert.deepEqual(await auditActions(t.db), []);
		});

		it('refuses to answer for a standby invitation, which only an admin changes', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'standby' });

			assert.deepEqual(await respondToInvitation(t.db, id, 'attending'), { ok: false, reason: 'standby' });
			assert.equal((await row(id))?.status, 'standby');
		});

		it('refuses an unknown invitation', async () => {
			assert.deepEqual(await respondToInvitation(t.db, 999_999, 'attending'), { ok: false, reason: 'not_found' });
		});
	});

	describe('companions', () => {
		it('adds a trimmed companion with a new QR secret, audited as the guest', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 2 });

			const added = await addCompanion(t.db, id, '  Luis Pérez  ');

			assert.equal(added.ok, true);
			const party = await listParty(t.db, id);
			assert.deepEqual(party.map((m) => [m.role, m.fullName]), [['host', 'Ana'], ['companion', 'Luis Pérez']]);
			assert.match(party[1]?.qrCode ?? '', /^[A-Za-z0-9_-]{22}$/);
			assert.notEqual(party[1]?.qrCode, party[0]?.qrCode);
			const audit = await t.db.prepare(`SELECT actor, action, entity, entity_id FROM audit_log`).all();
			assert.deepEqual(audit.results, [{ actor: 'guest', action: 'attendee.added', entity: 'attendee', entity_id: party[1]?.id }]);
		});

		it('refuses a name shorter than 2 or longer than 80 characters once trimmed', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 3 });

			for (const name of ['', ' a ', 'x'.repeat(81)]) {
				assert.deepEqual(await addCompanion(t.db, id, name), { ok: false, reason: 'invalid_name' }, name);
			}
			assert.equal((await addCompanion(t.db, id, 'Li')).ok, true);
			assert.equal((await addCompanion(t.db, id, 'x'.repeat(80))).ok, true);
			assert.equal((await listParty(t.db, id)).length, 3);
		});

		it('stops at the maximum of companions, even when added at the same time', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 2 });

			const results = await Promise.all(['Uno', 'Dos', 'Tres', 'Cuatro'].map((name) => addCompanion(t.db, id, name)));

			assert.equal(results.filter((r) => r.ok).length, 2);
			assert.deepEqual(results.find((r) => !r.ok), { ok: false, reason: 'max_reached' });
			assert.equal((await listParty(t.db, id)).length, 3);
		});

		it('adds no companion when the guest has no companions allowed or is not attending', async () => {
			const none = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending' });
			const pending = await seedInvitation(t.db, { name: 'Luis', email: 'luis@example.com', maxCompanions: 2 });

			assert.deepEqual(await addCompanion(t.db, none, 'Uno'), { ok: false, reason: 'max_reached' });
			assert.deepEqual(await addCompanion(t.db, pending, 'Uno'), { ok: false, reason: 'not_attending' });
			assert.deepEqual(await addCompanion(t.db, 999_999, 'Uno'), { ok: false, reason: 'not_found' });
		});

		it('never overbooks the table of a seated party, even when added at the same time', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 3, companions: 1 });
			const tableId = await seatAt(id, 3);

			const results = await Promise.all(['Uno', 'Dos'].map((name) => addCompanion(t.db, id, name)));

			assert.equal(results.filter((r) => r.ok).length, 1);
			assert.deepEqual(results.find((r) => !r.ok), { ok: false, reason: 'table_full' });
			assert.equal(await count(
				'SELECT COUNT(*) AS n FROM attendees a JOIN invitations i ON i.id = a.invitation_id WHERE i.seating_table_id = ?', tableId), 3);
		});

		it('counts the other parties at the table when checking its capacity', async () => {
			const ana = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending', maxCompanions: 2 });
			const luis = await seedInvitation(t.db, { name: 'Luis', email: 'luis@example.com', status: 'attending' });
			const table = await createSeatingTable(t.db, { name: 'T', capacity: 3 }, 'admin');
			if (!table.ok) throw new Error('table');
			await assignInvitationToTable(t.db, ana, table.id, 'admin');
			await assignInvitationToTable(t.db, luis, table.id, 'admin');

			assert.equal((await addCompanion(t.db, ana, 'Uno')).ok, true);
			assert.deepEqual(await addCompanion(t.db, ana, 'Dos'), { ok: false, reason: 'table_full' });
		});

		it('removes only a companion of the invitation, never the host or another party', async () => {
			const ana = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending', companions: 1 });
			const luis = await seedInvitation(t.db, { name: 'Luis', email: 'luis@example.com', status: 'attending', companions: 1 });
			const [host, companion] = await listParty(t.db, ana);
			const [, others] = await listParty(t.db, luis);

			assert.deepEqual(await removeCompanion(t.db, ana, host!.id), { ok: false, reason: 'not_found' });
			assert.deepEqual(await removeCompanion(t.db, ana, others!.id), { ok: false, reason: 'not_found' });
			assert.equal((await listParty(t.db, luis)).length, 2);
			assert.deepEqual(await removeCompanion(t.db, ana, companion!.id), { ok: true });
			assert.deepEqual((await listParty(t.db, ana)).map((m) => m.role), ['host']);
			const audit = await t.db.prepare(`SELECT actor, action, entity_id FROM audit_log`).all();
			assert.deepEqual(audit.results, [{ actor: 'guest', action: 'attendee.removed', entity_id: companion!.id }]);
		});
	});

	describe('the party', () => {
		it('lists the host first, then the companions in the order they were added', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending', companions: 2 });

			const party = await listParty(t.db, id);

			assert.deepEqual(party.map((m) => m.fullName), ['Ana', 'Ana companion 1', 'Ana companion 2']);
			assert.deepEqual(party.map((m) => m.role), ['host', 'companion', 'companion']);
		});
	});

	it('names the view-session cookie after its invitation, so two links opened in one browser keep separate sessions', () => {
		assert.equal(guestViewCookieName(7), '__Host-guest_view_7');
		assert.notEqual(guestViewCookieName(7), guestViewCookieName(8));
	});

	it('reads an attendee id only when it is a plain positive number', () => {
		assert.equal(parseAttendeeId('42'), 42);
		assert.equal(parseAttendeeId(' 42 '), 42);
		for (const bad of [null, undefined, '', '0', '007', '-1', '1e3', '4.5', 'abc', '1234567890']) {
			assert.equal(parseAttendeeId(bad), null, String(bad));
		}
	});
});
