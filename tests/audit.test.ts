import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
	auditIfChangedStatement,
	auditIfInsertedStatement,
	auditStatement,
	listAuditRecords,
} from '../src/features/audit/audit-log.ts';
import { auditActions, clearTables, createTestDb, seedInvitation, type TestDb } from './support/test-db.ts';

describe('audit log', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	async function writeEntries(count: number): Promise<void> {
		await t.db.batch(
			Array.from({ length: count }, (_, i) =>
				auditStatement(t.db, { actor: 'admin', action: `test.action_${i + 1}`, entity: 'test', entityId: i + 1 })),
		);
	}

	describe('listAuditRecords', () => {
		it('returns the newest record first', async () => {
			await writeEntries(3);
			const records = await listAuditRecords(t.db);
			assert.deepEqual(records.map((r) => r.action), ['test.action_3', 'test.action_2', 'test.action_1']);
			assert.ok(records[0]!.id > records[1]!.id);
		});

		it('honors the limit and keeps the newest records', async () => {
			await writeEntries(5);
			const records = await listAuditRecords(t.db, 2);
			assert.deepEqual(records.map((r) => r.action), ['test.action_5', 'test.action_4']);
		});

		it('round-trips details JSON and returns missing details as null', async () => {
			const details = { from: 'pending', to: 'attending', nested: { seats: [1, 2] } };
			await t.db.batch([
				auditStatement(t.db, { actor: 'admin', action: 'test.with_details', entity: 'test', entityId: 7, details }),
				auditStatement(t.db, { actor: 'guest', action: 'test.no_details', entity: 'test', entityId: null }),
			]);
			const [withoutDetails, withDetails] = await listAuditRecords(t.db);
			assert.deepEqual(withDetails!.details, details);
			assert.equal(withDetails!.entityId, 7);
			assert.equal(withoutDetails!.details, null);
			assert.equal(withoutDetails!.entityId, null);
		});
	});

	describe('auditIfChangedStatement', () => {
		const entry = { actor: 'admin', action: 'test.changed', entity: 'invitation', entityId: 1 };

		it('writes no row after an UPDATE that changed nothing', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'pending' });
			await t.db.batch([
				t.db.prepare(`UPDATE invitations SET status = 'attending' WHERE id = ? AND status = 'declined'`).bind(id),
				auditIfChangedStatement(t.db, entry),
			]);
			assert.deepEqual(await auditActions(t.db), []);
		});

		it('writes one row after an UPDATE that changed a row', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'pending' });
			await t.db.batch([
				t.db.prepare(`UPDATE invitations SET status = 'attending' WHERE id = ? AND status = 'pending'`).bind(id),
				auditIfChangedStatement(t.db, entry),
			]);
			assert.deepEqual(await auditActions(t.db), ['test.changed']);
		});
	});

	describe('auditIfInsertedStatement', () => {
		const insertInvitation = (email: string) =>
			t.db
				.prepare(`INSERT OR IGNORE INTO invitations (token, guest_name, email) VALUES (?, 'Ana', ?)`)
				.bind(`token-${email}`, email);

		it('records the id of the row the INSERT created', async () => {
			await t.db.batch([
				insertInvitation('ana@example.com'),
				auditIfInsertedStatement(t.db, { actor: 'admin', action: 'test.inserted', entity: 'invitation' }),
			]);
			const created = await t.db
				.prepare('SELECT id FROM invitations WHERE email = ?')
				.bind('ana@example.com')
				.first<{ id: number }>();
			const [record] = await listAuditRecords(t.db);
			assert.equal(record!.action, 'test.inserted');
			assert.equal(record!.entityId, created!.id);
		});

		it('writes nothing when INSERT OR IGNORE inserted nothing', async () => {
			await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
			await t.db.batch([
				insertInvitation('ana@example.com'),
				auditIfInsertedStatement(t.db, { actor: 'admin', action: 'test.inserted', entity: 'invitation' }),
			]);
			assert.deepEqual(await auditActions(t.db), []);
		});
	});
});
