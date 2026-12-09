import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
	assignInvitationToTable,
	createSeatingTable,
	deleteSeatingTable,
	listSeatingTables,
	unassignInvitation,
	updateSeatingTableCapacity,
} from '../src/features/seating/seating-repository.ts';
import { auditActions, clearTables, createTestDb, seedInvitation, type TestDb } from './support/test-db.ts';

const admin = 'admin@example.com';

describe('seating', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	async function tableId(name: string, capacity: number): Promise<number> {
		const created = await createSeatingTable(t.db, { name, capacity }, admin);
		assert.equal(created.ok, true);
		if (!created.ok) throw new Error('unreachable');
		return created.id;
	}

	async function seatOf(invitationId: number): Promise<number | null> {
		const row = await t.db
			.prepare('SELECT seating_table_id FROM invitations WHERE id = ?')
			.bind(invitationId)
			.first<{ seating_table_id: number | null }>();
		return row?.seating_table_id ?? null;
	}

	it('creates a table, rejects a duplicate name and audits only the creation', async () => {
		await tableId('Mesa 1', 10);
		const duplicate = await createSeatingTable(t.db, { name: 'mesa 1', capacity: 8 }, admin);
		assert.deepEqual(duplicate, { ok: false, reason: 'duplicate_name' });
		assert.deepEqual(await auditActions(t.db), ['seating_table.created']);
	});

	it('seats the whole party (host plus companions) and reports occupancy', async () => {
		const table = await tableId('Mesa 1', 4);
		const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 2 });

		assert.deepEqual(await assignInvitationToTable(t.db, party, table, admin), { ok: true });

		assert.equal(await seatOf(party), table);
		const [listed] = await listSeatingTables(t.db);
		assert.equal(listed?.seatsTaken, 3);
		assert.equal(listed?.parties, 1);
		assert.deepEqual(await auditActions(t.db), ['seating_table.created', 'invitation.seated']);
	});

	it('rejects a party that does not fit and leaves it unseated', async () => {
		const table = await tableId('Mesa 1', 4);
		const first = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 1 });
		const second = await seedInvitation(t.db, { name: 'Beto', email: 'beto@example.com', companions: 2 });
		await assignInvitationToTable(t.db, first, table, admin);

		const result = await assignInvitationToTable(t.db, second, table, admin);

		assert.deepEqual(result, { ok: false, reason: 'over_capacity' });
		assert.equal(await seatOf(second), null);
		assert.deepEqual(await auditActions(t.db), ['seating_table.created', 'invitation.seated']);
	});

	it('does not count a party twice when it is assigned again to its own table', async () => {
		const table = await tableId('Mesa 1', 3);
		const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 2 });
		await assignInvitationToTable(t.db, party, table, admin);

		assert.deepEqual(await assignInvitationToTable(t.db, party, table, admin), { ok: true });
	});

	it('never overbooks when two parties are seated at the same time', async () => {
		const table = await tableId('Mesa 1', 4);
		const first = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 2 });
		const second = await seedInvitation(t.db, { name: 'Beto', email: 'beto@example.com', companions: 2 });

		const results = await Promise.all([
			assignInvitationToTable(t.db, first, table, admin),
			assignInvitationToTable(t.db, second, table, admin),
		]);

		assert.equal(results.filter((r) => r.ok).length, 1);
		const [listed] = await listSeatingTables(t.db);
		assert.equal(listed?.seatsTaken, 3);
	});

	it('does not seat a declined invitation', async () => {
		const table = await tableId('Mesa 1', 4);
		const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'declined' });

		assert.deepEqual(await assignInvitationToTable(t.db, party, table, admin), { ok: false, reason: 'declined' });
	});

	it('reports a missing table or invitation', async () => {
		const table = await tableId('Mesa 1', 4);
		const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

		assert.deepEqual(await assignInvitationToTable(t.db, party, table + 100, admin), { ok: false, reason: 'not_found' });
		assert.deepEqual(await assignInvitationToTable(t.db, party + 100, table, admin), { ok: false, reason: 'not_found' });
	});

	it('unseats a party and audits it', async () => {
		const table = await tableId('Mesa 1', 4);
		const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
		await assignInvitationToTable(t.db, party, table, admin);

		assert.deepEqual(await unassignInvitation(t.db, party, admin), { ok: true });

		assert.equal(await seatOf(party), null);
		assert.deepEqual(await auditActions(t.db), ['seating_table.created', 'invitation.seated', 'invitation.unseated']);
	});

	it('tells an unknown invitation from one that is not seated', async () => {
		const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

		assert.deepEqual(await unassignInvitation(t.db, party + 100, admin), { ok: false, reason: 'not_found' });
		assert.deepEqual(await unassignInvitation(t.db, party, admin), { ok: false, reason: 'not_seated' });
		assert.deepEqual(await auditActions(t.db), []);
	});

	it('refuses to shrink a table below the people already seated', async () => {
		const table = await tableId('Mesa 1', 6);
		const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 2 });
		await assignInvitationToTable(t.db, party, table, admin);

		assert.deepEqual(await updateSeatingTableCapacity(t.db, table, 2, admin), { ok: false, reason: 'below_occupancy' });
		assert.deepEqual(await updateSeatingTableCapacity(t.db, table, 3, admin), { ok: true });
		const [listed] = await listSeatingTables(t.db);
		assert.equal(listed?.capacity, 3);
	});

	it('only deletes an empty table', async () => {
		const table = await tableId('Mesa 1', 6);
		const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
		await assignInvitationToTable(t.db, party, table, admin);

		assert.deepEqual(await deleteSeatingTable(t.db, table, admin), { ok: false, reason: 'not_empty' });
		await unassignInvitation(t.db, party, admin);
		assert.deepEqual(await deleteSeatingTable(t.db, table, admin), { ok: true });
		assert.deepEqual(await listSeatingTables(t.db), []);
	});
});
