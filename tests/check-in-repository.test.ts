import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { admitPerson, checkIn, undoCheckIn } from '../src/features/check-in/check-in-repository.ts';
import { removeCompanion } from '../src/features/guest/guest-repository.ts';
import { assignInvitationToTable, createSeatingTable } from '../src/features/seating/seating-repository.ts';
import { generateSecretToken } from '../src/features/secrets/secret-token.ts';
import { auditActions, clearTables, createTestDb, seedInvitation, type TestDb } from './support/test-db.ts';

const admin = 'admin@example.com';

describe('check-in repository', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	async function attendee(invitationId: number, role: 'host' | 'companion', index = 0) {
		const { results } = await t.db
			.prepare('SELECT id, qr_code, checked_in_at FROM attendees WHERE invitation_id = ? AND role = ? ORDER BY id')
			.bind(invitationId, role)
			.all<{ id: number; qr_code: string; checked_in_at: string | null }>();
		return { id: results[index].id, code: results[index].qr_code };
	}

	async function arrivedAt(attendeeId: number): Promise<string | null> {
		const row = await t.db.prepare('SELECT checked_in_at FROM attendees WHERE id = ?').bind(attendeeId).first<{ checked_in_at: string | null }>();
		return row?.checked_in_at ?? null;
	}

	async function attending(name: string, companions = 0): Promise<number> {
		return seedInvitation(t.db, { name, email: `${name.toLowerCase()}@example.com`, companions, status: 'attending' });
	}

	async function seatAt(invitationId: number, name = 'Mesa 4'): Promise<void> {
		const created = await createSeatingTable(t.db, { name, capacity: 10 }, admin);
		assert.equal(created.ok, true);
		if (created.ok) await assignInvitationToTable(t.db, invitationId, created.id, admin);
	}

	async function auditRows() {
		const { results } = await t.db
			.prepare("SELECT actor, action, entity, entity_id, details FROM audit_log WHERE entity = 'attendee' ORDER BY id")
			.all<{ actor: string; action: string; entity: string; entity_id: number; details: string }>();
		return results;
	}

	it('admits a first scan of an attending host, with the table and the party, and audits it once', async () => {
		const id = await attending('Ana', 1);
		await seatAt(id);
		const host = await attendee(id, 'host');

		const result = await checkIn(t.db, { code: host.code }, admin, 'scanner');

		assert.equal(result.outcome, 'admitted');
		assert.equal(result.outcome === 'admitted' && result.person.fullName, 'Ana');
		assert.equal(result.outcome === 'admitted' && result.person.role, 'host');
		assert.equal(result.outcome === 'admitted' && result.person.tableName, 'Mesa 4');
		assert.equal(result.outcome === 'admitted' && result.person.invitationId, id);
		assert.match((result.outcome === 'admitted' && result.person.checkedInAt) || '', /^\d{4}-\d{2}-\d{2}T/);
		assert.deepEqual(
			result.outcome === 'admitted' && result.party.map((member) => [member.role, member.arrived]),
			[['host', true], ['companion', false]],
		);
		assert.equal(await arrivedAt(host.id), result.outcome === 'admitted' ? result.person.checkedInAt : 'x');
		const rows = await auditRows();
		assert.equal(rows.length, 1);
		assert.deepEqual(
			{ actor: rows[0].actor, action: rows[0].action, entity: rows[0].entity, entity_id: rows[0].entity_id },
			{ actor: admin, action: 'attendee.checked_in', entity: 'attendee', entity_id: host.id },
		);
		assert.deepEqual(JSON.parse(rows[0].details), { invitationId: id, fullName: 'Ana', source: 'scanner' });
	});

	it('answers already for a second scan, keeps the time and adds no audit row', async () => {
		const id = await attending('Ana');
		const host = await attendee(id, 'host');
		await checkIn(t.db, { code: host.code }, admin, 'scanner');
		const first = await arrivedAt(host.id);

		const second = await checkIn(t.db, { code: host.code }, admin, 'scanner');

		assert.equal(second.outcome, 'already');
		assert.equal(second.outcome === 'already' && second.person.checkedInAt, first);
		const seconds = second.outcome === 'already' ? second.person.secondsAgo : null;
		assert.ok(seconds !== null && seconds >= 0 && seconds < 5, `secondsAgo ${seconds}`);
		assert.equal(await arrivedAt(host.id), first);
		assert.deepEqual(await auditActions(t.db), ['attendee.checked_in']);
	});

	it('lets exactly one of two simultaneous scans in and writes exactly one audit row', async () => {
		const id = await attending('Ana');
		const host = await attendee(id, 'host');

		const results = await Promise.all([
			checkIn(t.db, { code: host.code }, 'door-1', 'scanner'),
			checkIn(t.db, { code: host.code }, 'door-2', 'scanner'),
		]);

		assert.deepEqual(results.map((result) => result.outcome).sort(), ['admitted', 'already']);
		assert.deepEqual(await auditActions(t.db), ['attendee.checked_in']);
	});

	it('admits a companion before the host and reports who has arrived', async () => {
		const id = await attending('Ana', 2);
		const companion = await attendee(id, 'companion', 1);

		const result = await checkIn(t.db, { code: companion.code }, admin, 'scanner');

		assert.equal(result.outcome, 'admitted');
		assert.equal(result.outcome === 'admitted' && result.person.role, 'companion');
		assert.deepEqual(
			result.outcome === 'admitted' && result.party.map((member) => [member.role, member.arrived]),
			[['host', false], ['companion', false], ['companion', true]],
		);
	});

	it('admits a person whose invitation has no table, with a null table name', async () => {
		const id = await attending('Ana');
		const host = await attendee(id, 'host');

		const result = await checkIn(t.db, { code: host.code }, admin, 'scanner');

		assert.equal(result.outcome, 'admitted');
		assert.equal(result.outcome === 'admitted' && result.person.tableName, null);
	});

	it('refuses pending, standby and declined invitations without writing anything', async () => {
		for (const status of ['pending', 'standby', 'declined'] as const) {
			const id = await seedInvitation(t.db, { name: status, email: `${status}@example.com`, status });
			const host = await attendee(id, 'host');

			const result = await checkIn(t.db, { code: host.code }, admin, 'scanner');

			assert.equal(result.outcome, 'not_attending', status);
			assert.equal(result.outcome === 'not_attending' && result.person.invitationStatus, status);
			assert.equal(await arrivedAt(host.id), null, status);
		}
		assert.deepEqual(await auditActions(t.db), []);
	});

	it('refuses when the invitation stops attending after the read, not as already and not checked in', async () => {
		const id = await attending('Ana');
		const host = await attendee(id, 'host');
		// The write path is driven directly with the state a pre-read would have seen.
		await t.db.prepare("UPDATE invitations SET status = 'declined' WHERE id = ?").bind(id).run();

		const result = await admitPerson(t.db, { attendeeId: host.id, invitationId: id, fullName: 'Ana' }, admin, 'scanner');

		assert.equal(result.outcome, 'not_attending');
		assert.equal(await arrivedAt(host.id), null);
		assert.deepEqual(await auditActions(t.db), []);
	});

	it('shows someone who arrived and was later set to declined as not attending', async () => {
		const id = await attending('Ana');
		const host = await attendee(id, 'host');
		await checkIn(t.db, { code: host.code }, admin, 'scanner');
		await t.db.prepare("UPDATE invitations SET status = 'declined' WHERE id = ?").bind(id).run();

		const result = await checkIn(t.db, { code: host.code }, admin, 'scanner');

		assert.equal(result.outcome, 'not_attending');
		assert.deepEqual(await auditActions(t.db), ['attendee.checked_in']);
	});

	it('answers unknown for an unissued code and malformed, without a read, for anything else', async () => {
		const unknown = await checkIn(t.db, { code: generateSecretToken() }, admin, 'scanner');
		assert.deepEqual(unknown, { outcome: 'unknown' });

		const bad = ['short', 'A'.repeat(21), 'A'.repeat(23), 'https://example.com/i/abc', `${'A'.repeat(21)}'`, ''];
		for (const code of bad) {
			assert.deepEqual(await checkIn(t.db, { code }, admin, 'scanner'), { outcome: 'malformed' }, code);
		}
		assert.deepEqual(await auditActions(t.db), []);
	});

	it('trims the scanned code before checking it', async () => {
		const id = await attending('Ana');
		const host = await attendee(id, 'host');

		const result = await checkIn(t.db, { code: `  ${host.code}\n` }, admin, 'scanner');

		assert.equal(result.outcome, 'admitted');
	});

	it('reads the code of a removed companion as unknown', async () => {
		const id = await attending('Ana', 1);
		const companion = await attendee(id, 'companion');
		assert.deepEqual(await removeCompanion(t.db, id, companion.id), { ok: true });

		assert.deepEqual(await checkIn(t.db, { code: companion.code }, admin, 'scanner'), { outcome: 'unknown' });
	});

	it('works by id only with the right invitation id, and stores the source in the audit details', async () => {
		const id = await attending('Ana');
		const other = await attending('Beto');
		const host = await attendee(id, 'host');

		const wrong = await checkIn(t.db, { attendeeId: host.id, invitationId: other }, admin, 'admin');
		assert.deepEqual(wrong, { outcome: 'unknown' });
		assert.equal(await arrivedAt(host.id), null);
		assert.deepEqual(await auditActions(t.db), []);

		const right = await checkIn(t.db, { attendeeId: host.id, invitationId: id }, admin, 'admin');
		assert.equal(right.outcome, 'admitted');
		const rows = await auditRows();
		assert.equal(rows.length, 1);
		assert.equal(JSON.parse(rows[0].details).source, 'admin');
	});

	it('undoes an arrival, audits the previous time, and lets the code in again', async () => {
		const id = await attending('Ana');
		const host = await attendee(id, 'host');
		await checkIn(t.db, { code: host.code }, admin, 'scanner');
		const arrived = await arrivedAt(host.id);

		const undone = await undoCheckIn(t.db, host.id, id, 'boss');

		assert.equal(undone.outcome, 'undone');
		assert.equal(undone.outcome === 'undone' && undone.person.checkedInAt, null);
		assert.equal(await arrivedAt(host.id), null);
		const rows = await auditRows();
		assert.deepEqual(rows.map((row) => row.action), ['attendee.checked_in', 'attendee.check_in_undone']);
		assert.equal(rows[1].actor, 'boss');
		assert.equal(rows[1].entity_id, host.id);
		assert.deepEqual(JSON.parse(rows[1].details), { invitationId: id, fullName: 'Ana', previousCheckedInAt: arrived });

		const again = await undoCheckIn(t.db, host.id, id, 'boss');
		assert.equal(again.outcome, 'not_checked_in');
		assert.equal(again.outcome === 'not_checked_in' && again.person.fullName, 'Ana');
		assert.equal((await auditRows()).length, 2);

		assert.equal((await checkIn(t.db, { code: host.code }, admin, 'scanner')).outcome, 'admitted');
	});

	it('does not undo a person through the wrong invitation id', async () => {
		const id = await attending('Ana');
		const other = await attending('Beto');
		const host = await attendee(id, 'host');
		await checkIn(t.db, { code: host.code }, admin, 'scanner');
		const arrived = await arrivedAt(host.id);

		assert.deepEqual(await undoCheckIn(t.db, host.id, other, admin), { outcome: 'unknown' });
		assert.deepEqual(await undoCheckIn(t.db, host.id + 999, id, admin), { outcome: 'unknown' });

		assert.equal(await arrivedAt(host.id), arrived);
		assert.deepEqual(await auditActions(t.db), ['attendee.checked_in']);
	});

	it('never writes the scanned code to the audit log', async () => {
		const id = await attending('Ana');
		const host = await attendee(id, 'host');
		await checkIn(t.db, { code: host.code }, admin, 'scanner');
		await undoCheckIn(t.db, host.id, id, admin);

		const serialized = JSON.stringify(await auditRows());
		assert.equal(serialized.includes(host.code), false);
	});
});
