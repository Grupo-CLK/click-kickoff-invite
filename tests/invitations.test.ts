import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
	getInvitationDetail,
	listInvitations,
	resetEnvelopeOpens,
	setInvitationStatus,
	setMaxCompanions,
} from '../src/features/invitations/invitation-repository.ts';
import { assignInvitationToTable, createSeatingTable } from '../src/features/seating/seating-repository.ts';
import { auditActions, clearTables, createTestDb, seedInvitation, type TestDb } from './support/test-db.ts';

const admin = 'admin@example.com';

describe('invitations', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	it('lists each invitation with its party size, opens and table', async () => {
		const table = await createSeatingTable(t.db, { name: 'Mesa 1', capacity: 8 }, admin);
		if (!table.ok) throw new Error('table');
		const ana = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 2, openCount: 1 });
		await seedInvitation(t.db, { name: 'Beto', email: 'beto@example.com' });
		await assignInvitationToTable(t.db, ana, table.id, admin);

		const list = await listInvitations(t.db);

		assert.deepEqual(
			list.map((i) => [i.guestName, i.partySize, i.openCount, i.seatingTableName]),
			[['Ana', 3, 1, 'Mesa 1'], ['Beto', 1, 0, null]],
		);
	});

	it('returns the detail with attendees, host first', async () => {
		const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 1 });

		const detail = await getInvitationDetail(t.db, id);

		assert.equal(detail?.guestName, 'Ana');
		assert.deepEqual(detail?.attendees.map((a) => a.role), ['host', 'companion']);
		assert.equal(await getInvitationDetail(t.db, id + 100), null);
	});

	it('changes the status, records the response time and audits it', async () => {
		const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

		assert.equal(await setInvitationStatus(t.db, id, 'standby', admin), true);

		const detail = await getInvitationDetail(t.db, id);
		assert.equal(detail?.status, 'standby');
		assert.ok(detail?.respondedAt);
		assert.deepEqual(await auditActions(t.db), ['invitation.status_changed']);
	});

	it('keeps the response time and writes no audit row when the current status is saved again', async () => {
		const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
		await setInvitationStatus(t.db, id, 'attending', admin);
		await t.db.prepare("UPDATE invitations SET responded_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").bind(id).run();

		assert.equal(await setInvitationStatus(t.db, id, 'attending', admin), true);

		const detail = await getInvitationDetail(t.db, id);
		assert.equal(detail?.respondedAt, '2020-01-01T00:00:00.000Z');
		assert.deepEqual(await auditActions(t.db), ['invitation.status_changed']);
	});

	it('frees the seats of an invitation that declines', async () => {
		const table = await createSeatingTable(t.db, { name: 'Mesa 1', capacity: 8 }, admin);
		if (!table.ok) throw new Error('table');
		const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending' });
		await assignInvitationToTable(t.db, id, table.id, admin);

		await setInvitationStatus(t.db, id, 'declined', admin);

		const detail = await getInvitationDetail(t.db, id);
		assert.equal(detail?.seatingTableId, null);
	});

	it('returns false and audits nothing for a missing invitation', async () => {
		assert.equal(await setInvitationStatus(t.db, 999, 'attending', admin), false);
		assert.equal(await resetEnvelopeOpens(t.db, 999, admin), false);
		assert.deepEqual(await auditActions(t.db), []);
	});

	it('resets the envelope opens and audits the previous count', async () => {
		const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', openCount: 3 });

		assert.equal(await resetEnvelopeOpens(t.db, id, admin), true);

		const detail = await getInvitationDetail(t.db, id);
		assert.equal(detail?.openCount, 0);
		const row = await t.db
			.prepare(`SELECT actor, details FROM audit_log WHERE action = 'invitation.opens_reset'`)
			.first<{ actor: string; details: string }>();
		assert.equal(row?.actor, admin);
		assert.deepEqual(JSON.parse(row?.details ?? '{}'), { previousOpenCount: 3 });
	});

	it('sets the maximum of companions but never below the companions already added', async () => {
		const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 2 });

		assert.deepEqual(await setMaxCompanions(t.db, id, 1, admin), { ok: false, reason: 'below_current_companions' });
		assert.deepEqual(await setMaxCompanions(t.db, id, 4, admin), { ok: true });
		assert.equal((await getInvitationDetail(t.db, id))?.maxCompanions, 4);
		assert.deepEqual(await setMaxCompanions(t.db, id + 100, 4, admin), { ok: false, reason: 'not_found' });
	});

	it('changes the status only from the expected one when asked to, leaving no audit row otherwise', async () => {
		const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'standby' });

		assert.equal(await setInvitationStatus(t.db, id, 'attending', 'guest', { onlyFrom: 'pending' }), false);
		assert.equal((await getInvitationDetail(t.db, id))?.status, 'standby');
		assert.deepEqual(await auditActions(t.db), []);

		assert.equal(await setInvitationStatus(t.db, id, 'attending', 'guest', { onlyFrom: 'standby' }), true);
		assert.equal((await getInvitationDetail(t.db, id))?.status, 'attending');
		assert.deepEqual(await auditActions(t.db), ['invitation.status_changed']);
	});
});
