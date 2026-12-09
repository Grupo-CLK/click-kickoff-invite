import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { handleCheckInForm } from '../src/features/admin-panel/check-in-form.ts';
import type { ScanResponse } from '../src/features/check-in/check-in-types.ts';
import { generateSecretToken } from '../src/features/secrets/secret-token.ts';
import { auditActions, clearTables, createTestDb, seedInvitation, type TestDb } from './support/test-db.ts';

const admin = 'admin@example.com';

function form(fields: Record<string, string>): FormData {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) data.append(name, value);
	return data;
}

describe('check-in form', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	let guests = 0;
	async function guest(status: 'attending' | 'pending' = 'attending', companions = 0) {
		const id = await seedInvitation(t.db, { name: 'Ana', email: `ana${++guests}@example.com`, companions, status });
		const { results } = await t.db
			.prepare('SELECT id, qr_code FROM attendees WHERE invitation_id = ? ORDER BY role = ?, id')
			.bind(id, 'companion')
			.all<{ id: number; qr_code: string }>();
		return { invitationId: id, hostId: results[0].id, code: results[0].qr_code };
	}

	async function ok(fields: Record<string, string>): Promise<ScanResponse> {
		const answer = await handleCheckInForm(t.db, form(fields), admin);
		assert.equal(answer.status, 200);
		return answer.body as ScanResponse;
	}

	it('answers 200 for a code or an id pair and 400 for every incomplete or conflicting request', async () => {
		const g = await guest();
		const pair = { attendee_id: String(g.hostId), invitation_id: String(g.invitationId) };
		const cases: [string, Record<string, string>, number][] = [
			['code only', { intent: 'check_in', code: g.code }, 200],
			['id pair only', { intent: 'check_in', ...pair }, 200],
			['both', { intent: 'check_in', code: g.code, ...pair }, 400],
			['neither', { intent: 'check_in' }, 400],
			['attendee without invitation', { intent: 'check_in', attendee_id: String(g.hostId) }, 400],
			['unknown intent', { intent: 'erase', code: g.code }, 400],
			['code over 64 characters', { intent: 'check_in', code: 'A'.repeat(65) }, 400],
			['undo without the pair', { intent: 'undo', code: g.code }, 400],
			['zero id', { intent: 'check_in', attendee_id: '0', invitation_id: String(g.invitationId) }, 400],
		];
		for (const [label, fields, status] of cases) {
			const answer = await handleCheckInForm(t.db, form(fields), admin);
			assert.equal(answer.status, status, label);
			if (status === 400) assert.deepEqual(answer.body, { error: 'Solicitud incompleta.' }, label);
		}
	});

	it('admits a scan, with the welcome and nothing but the person in the answer', async () => {
		const g = await guest('attending', 1);

		const response = await ok({ intent: 'check_in', code: g.code });

		assert.equal(response.outcome, 'admitted');
		assert.equal(response.title, 'Invitación válida · falta mesa');
		assert.equal(response.canUndo, true);
		assert.equal(response.party.length, 2);
		assert.equal(JSON.stringify(response).includes(g.code), false);
		assert.deepEqual(await auditActions(t.db), ['attendee.checked_in']);
	});

	it('answers a second scan as already registered, a pending guest as unconfirmed, and a stranger as unknown', async () => {
		const g = await guest();
		await ok({ intent: 'check_in', code: g.code });
		const again = await ok({ intent: 'check_in', code: g.code });
		assert.deepEqual([again.outcome, again.title, again.canUndo], ['already', 'Ya registrado', false]);

		const waiting = await guest('pending');
		assert.equal((await ok({ intent: 'check_in', code: waiting.code })).title, 'Invitación sin confirmar');

		const stranger = generateSecretToken();
		const unknown = await ok({ intent: 'check_in', code: stranger });
		assert.equal(unknown.title, 'Código no válido');
		assert.equal(JSON.stringify(unknown).includes(stranger), false);
		const garbage = await ok({ intent: 'check_in', code: 'https://example.com' });
		assert.equal(garbage.title, 'Esto no es un pase');
		assert.deepEqual(await auditActions(t.db), ['attendee.checked_in']);
	});

	it('registers a companion from the group list by id pair', async () => {
		const g = await guest('attending', 1);
		const { results } = await t.db.prepare("SELECT id FROM attendees WHERE invitation_id = ? AND role = 'companion'").bind(g.invitationId).all<{ id: number }>();

		const response = await ok({ intent: 'check_in', attendee_id: String(results[0].id), invitation_id: String(g.invitationId) });

		assert.equal(response.outcome, 'admitted');
		assert.equal(response.person?.roleLine, 'Acompañante de Ana');
	});

	it('undoes an arrival, and answers a repeated undo as nothing registered', async () => {
		const g = await guest();
		await ok({ intent: 'check_in', code: g.code });
		const pair = { intent: 'undo', attendee_id: String(g.hostId), invitation_id: String(g.invitationId) };

		const undone = await ok(pair);
		assert.deepEqual([undone.outcome, undone.title], ['undone', 'Llegada deshecha']);
		const repeated = await ok(pair);
		assert.deepEqual([repeated.outcome, repeated.title], ['not_checked_in', 'Sin llegada registrada']);
		assert.deepEqual(await auditActions(t.db), ['attendee.checked_in', 'attendee.check_in_undone']);
	});
});
