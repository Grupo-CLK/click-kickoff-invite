import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { noticeFor, readForm } from '../src/features/admin-panel/form-fields.ts';
import { handleImportForm, MAX_IMPORT_ROWS } from '../src/features/admin-panel/import-form.ts';
import { handleInvitationForm, INVITATION_NOTICES } from '../src/features/admin-panel/invitation-form.ts';
import { handleTablesForm } from '../src/features/admin-panel/tables-form.ts';
import { createSeatingTable } from '../src/features/seating/seating-repository.ts';
import { clearTables, createTestDb, seedInvitation, type TestDb } from './support/test-db.ts';

const admin = 'admin@example.com';

function form(fields: Record<string, string | Blob>): FormData {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) data.append(name, value);
	return data;
}

describe('admin forms', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	async function invitationRow(id: number) {
		return t.db.prepare('SELECT status, max_companions, open_count, seating_table_id FROM invitations WHERE id = ?')
			.bind(id)
			.first<{ status: string; max_companions: number; open_count: number; seating_table_id: number | null }>();
	}

	async function table(name: string, capacity: number): Promise<number> {
		const created = await createSeatingTable(t.db, { name, capacity }, admin);
		if (!created.ok) throw new Error('table');
		return created.id;
	}

	describe('invitation form', () => {
		it('changes the status and rejects an unknown status', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

			assert.deepEqual(await handleInvitationForm(t.db, id, form({ intent: 'status', status: 'attending' }), admin), { ok: true, done: 'status' });
			assert.equal((await invitationRow(id))?.status, 'attending');
			const invalid = await handleInvitationForm(t.db, id, form({ intent: 'status', status: 'maybe' }), admin);
			assert.equal(invalid.ok, false);
			assert.equal(!invalid.ok && invalid.status, 400);
			assert.equal((await invitationRow(id))?.status, 'attending');
		});

		it('sets the maximum of companions from a whole, non-negative number only', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 1 });

			for (const value of ['-1', '1.5', 'abc', '']) {
				const outcome = await handleInvitationForm(t.db, id, form({ intent: 'max_companions', max_companions: value }), admin);
				assert.equal(!outcome.ok && outcome.status, 400, value);
			}
			const below = await handleInvitationForm(t.db, id, form({ intent: 'max_companions', max_companions: '0' }), admin);
			assert.equal(!below.ok && below.status, 409);
			assert.deepEqual(await handleInvitationForm(t.db, id, form({ intent: 'max_companions', max_companions: '3' }), admin), { ok: true, done: 'max_companions' });
			assert.equal((await invitationRow(id))?.max_companions, 3);
		});

		it('seats and unseats the party, refusing a table without enough free seats', async () => {
			const small = await table('Mesa chica', 1);
			const big = await table('Mesa grande', 6);
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 1 });

			const refused = await handleInvitationForm(t.db, id, form({ intent: 'seat', table_id: String(small) }), admin);
			assert.equal(!refused.ok && refused.status, 409);
			assert.deepEqual(await handleInvitationForm(t.db, id, form({ intent: 'seat', table_id: String(big) }), admin), { ok: true, done: 'seat' });
			assert.equal((await invitationRow(id))?.seating_table_id, big);
			assert.deepEqual(await handleInvitationForm(t.db, id, form({ intent: 'unseat' }), admin), { ok: true, done: 'unseat' });
			assert.equal((await invitationRow(id))?.seating_table_id, null);
		});

		it('does not report a removal when the party was not seated or does not exist', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

			const notSeated = await handleInvitationForm(t.db, id, form({ intent: 'unseat' }), admin);
			assert.equal(!notSeated.ok && notSeated.status, 409);
			const missing = await handleInvitationForm(t.db, id + 100, form({ intent: 'unseat' }), admin);
			assert.equal(!missing.ok && missing.status, 404);
		});

		it('resets the envelope opens', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', openCount: 3 });

			assert.deepEqual(await handleInvitationForm(t.db, id, form({ intent: 'reset_opens' }), admin), { ok: true, done: 'reset_opens' });
			assert.equal((await invitationRow(id))?.open_count, 0);
		});

		it('registers and undoes an arrival from the invitation page, mapping each repository result', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', status: 'attending' });
			const { results } = await t.db.prepare('SELECT id FROM attendees WHERE invitation_id = ?').bind(id).all<{ id: number }>();
			const attendeeId = String(results[0].id);
			const arrival = async () => (await t.db.prepare('SELECT checked_in_at FROM attendees WHERE id = ?').bind(results[0].id).first<{ checked_in_at: string | null }>())?.checked_in_at;

			const nothing = await handleInvitationForm(t.db, id, form({ intent: 'undo_check_in', attendee_id: attendeeId }), admin);
			assert.deepEqual([!nothing.ok && nothing.status, !nothing.ok && nothing.message], [409, 'Esa persona no tiene llegada registrada.']);

			assert.deepEqual(await handleInvitationForm(t.db, id, form({ intent: 'check_in', attendee_id: attendeeId }), admin), { ok: true, done: 'check_in' });
			assert.notEqual(await arrival(), null);
			const again = await handleInvitationForm(t.db, id, form({ intent: 'check_in', attendee_id: attendeeId }), admin);
			assert.deepEqual([!again.ok && again.status, !again.ok && again.message], [409, 'Esa persona ya tiene su llegada registrada.']);

			assert.deepEqual(await handleInvitationForm(t.db, id, form({ intent: 'undo_check_in', attendee_id: attendeeId }), admin), { ok: true, done: 'undo_check_in' });
			assert.equal(await arrival(), null);
			const rows = await t.db.prepare('SELECT actor, action, details FROM audit_log ORDER BY id').all<{ actor: string; action: string; details: string }>();
			assert.deepEqual(rows.results.map((row) => [row.actor, row.action]), [[admin, 'attendee.checked_in'], [admin, 'attendee.check_in_undone']]);
			assert.equal(JSON.parse(rows.results[0].details).source, 'admin');
			assert.equal(noticeFor(INVITATION_NOTICES, 'check_in'), 'Se registró la llegada.');
			assert.equal(noticeFor(INVITATION_NOTICES, 'undo_check_in'), 'Se deshizo la llegada.');
		});

		it('refuses an arrival for an invitation that is not attending, a stranger id and a missing id', async () => {
			const pending = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });
			const attending = await seedInvitation(t.db, { name: 'Beto', email: 'beto@example.com', status: 'attending' });
			const ana = (await t.db.prepare('SELECT id FROM attendees WHERE invitation_id = ?').bind(pending).first<{ id: number }>())!.id;
			const beto = (await t.db.prepare('SELECT id FROM attendees WHERE invitation_id = ?').bind(attending).first<{ id: number }>())!.id;

			const notAttending = await handleInvitationForm(t.db, pending, form({ intent: 'check_in', attendee_id: String(ana) }), admin);
			assert.deepEqual([!notAttending.ok && notAttending.status, !notAttending.ok && notAttending.message], [409, 'Solo se puede registrar la llegada de una invitación con «Asistirá».']);
			const foreign = await handleInvitationForm(t.db, pending, form({ intent: 'check_in', attendee_id: String(beto) }), admin);
			assert.deepEqual([!foreign.ok && foreign.status, !foreign.ok && foreign.message], [404, 'No se encontró a esa persona.']);
			const foreignUndo = await handleInvitationForm(t.db, pending, form({ intent: 'undo_check_in', attendee_id: String(beto) }), admin);
			assert.equal(!foreignUndo.ok && foreignUndo.status, 404);
			for (const attendee_id of ['', 'x', '0']) {
				const missing = await handleInvitationForm(t.db, attending, form({ intent: 'check_in', attendee_id }), admin);
				assert.equal(!missing.ok && missing.status, 400, attendee_id);
			}
			assert.equal((await t.db.prepare('SELECT COUNT(*) AS n FROM attendees WHERE checked_in_at IS NOT NULL').first<{ n: number }>())?.n, 0);
			assert.deepEqual((await t.db.prepare('SELECT action FROM audit_log').all()).results, []);
		});

		it('keeps the notices of the earlier intents', () => {
			assert.equal(noticeFor(INVITATION_NOTICES, 'status'), 'Se guardó el estado.');
			assert.equal(noticeFor(INVITATION_NOTICES, 'reset_opens'), 'Las aperturas del sobre se reiniciaron.');
		});

		it('answers 404 for a missing invitation and 400 for an unknown action', async () => {
			const id = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

			const missing = await handleInvitationForm(t.db, id + 100, form({ intent: 'reset_opens' }), admin);
			assert.equal(!missing.ok && missing.status, 404);
			const unknown = await handleInvitationForm(t.db, id, form({ intent: 'delete_everything' }), admin);
			assert.equal(!unknown.ok && unknown.status, 400);
		});
	});

	describe('tables form', () => {
		it('creates a table and validates its name and capacity', async () => {
			assert.deepEqual(await handleTablesForm(t.db, form({ intent: 'create', name: ' Mesa 1 ', capacity: '10' }), admin), { ok: true, done: 'create' });
			for (const [name, capacity] of [['', '10'], ['Mesa 2', '0'], ['Mesa 2', 'diez']] as const) {
				const outcome = await handleTablesForm(t.db, form({ intent: 'create', name, capacity }), admin);
				assert.equal(!outcome.ok && outcome.status, 400, `${name}/${capacity}`);
			}
			const duplicate = await handleTablesForm(t.db, form({ intent: 'create', name: 'mesa 1', capacity: '4' }), admin);
			assert.equal(!duplicate.ok && duplicate.status, 409);
		});

		it('refuses to shrink below the people seated or delete a table with parties', async () => {
			const id = await table('Mesa 1', 6);
			const party = await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com', companions: 2 });
			await handleInvitationForm(t.db, party, form({ intent: 'seat', table_id: String(id) }), admin);

			const shrink = await handleTablesForm(t.db, form({ intent: 'capacity', table_id: String(id), capacity: '2' }), admin);
			assert.equal(!shrink.ok && shrink.status, 409);
			const remove = await handleTablesForm(t.db, form({ intent: 'delete', table_id: String(id) }), admin);
			assert.equal(!remove.ok && remove.status, 409);
			await handleInvitationForm(t.db, party, form({ intent: 'unseat' }), admin);
			assert.deepEqual(await handleTablesForm(t.db, form({ intent: 'delete', table_id: String(id) }), admin), { ok: true, done: 'delete' });
		});
	});

	describe('import form', () => {
		const csvFile = (content: string | Uint8Array<ArrayBuffer>, name = 'guests.csv') => new File([content], name, { type: 'text/csv' });

		it('imports a valid UTF-8 list and reports created and skipped guests', async () => {
			await seedInvitation(t.db, { name: 'Ana', email: 'ana@example.com' });

			const outcome = await handleImportForm(t.db, form({ file: csvFile('nombre,correo\nAna,ana@example.com\nJosé,jose@example.com\n') }), admin);

			assert.equal(outcome.kind, 'imported');
			if (outcome.kind !== 'imported') return;
			assert.deepEqual(outcome.created.map((r) => r.name), ['José']);
			assert.deepEqual(outcome.skippedExisting.map((r) => r.email), ['ana@example.com']);
		});

		it('imports nothing when any row is invalid', async () => {
			const outcome = await handleImportForm(t.db, form({ file: csvFile('name,email\nAna,ana@example.com\nBeto,beto\n') }), admin);

			assert.equal(outcome.kind, 'invalid');
			assert.deepEqual(outcome.kind === 'invalid' && outcome.errors, [{ line: 3, message: 'Correo no válido: beto' }]);
			const count = await t.db.prepare('SELECT COUNT(*) AS n FROM invitations').first<{ n: number }>();
			assert.equal(count?.n, 0);
		});

		it('asks for UTF-8 when the file uses another encoding', async () => {
			const latin1 = Uint8Array.from([...'name,email\nJos', 0xe9, ...',jose@example.com\n'].map((c) => (typeof c === 'number' ? c : c.charCodeAt(0))));

			const outcome = await handleImportForm(t.db, form({ file: csvFile(latin1) }), admin);

			assert.equal(outcome.kind, 'invalid');
			assert.match(outcome.kind === 'invalid' ? outcome.message : '', /UTF-8/);
		});

		it('rejects a list longer than the import limit, importing nothing', async () => {
			const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `Guest ${i},guest${i}@example.com`);

			const outcome = await handleImportForm(t.db, form({ file: csvFile(['name,email', ...rows].join('\n')) }), admin);

			assert.equal(outcome.kind, 'invalid');
			assert.match(outcome.kind === 'invalid' ? outcome.message : '', /divídelo/);
			const count = await t.db.prepare('SELECT COUNT(*) AS n FROM invitations').first<{ n: number }>();
			assert.equal(count?.n, 0);
		});

		it('reports a failed database write as an import that saved nothing', async () => {
			const statement = { bind: () => statement };
			const failingDb = {
				prepare: () => statement,
				batch: async () => { throw new Error('D1_ERROR: simulated failure'); },
			} as unknown as D1Database;

			const outcome = await handleImportForm(failingDb, form({ file: csvFile('name,email\nAna,ana@example.com\n') }), admin);

			assert.equal(outcome.kind, 'invalid');
			assert.match(outcome.kind === 'invalid' ? outcome.message : '', /no se guardó nada/);
		});

		it('rejects a missing, empty or too large file', async () => {
			const cases: Record<string, string | Blob>[] = [{}, { file: csvFile('') }, { file: 'not a file' }, { file: csvFile('x'.repeat(1_000_001)) }];
			for (const fields of cases) {
				const outcome = await handleImportForm(t.db, form(fields), admin);
				assert.equal(outcome.kind, 'invalid');
			}
		});
	});

	describe('noticeFor', () => {
		const notices = { saved: 'Guardado.' };

		it('returns the message of an own key', () => {
			assert.equal(noticeFor(notices, 'saved'), 'Guardado.');
		});

		it('returns null for a missing, empty or unknown value', () => {
			for (const done of [undefined, null, '', 'other']) assert.equal(noticeFor(notices, done), null);
		});

		it('ignores keys inherited from Object.prototype', () => {
			for (const done of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.equal(noticeFor(notices, done), null);
		});
	});

	describe('readForm', () => {
		it('returns the form of a urlencoded body', async () => {
			const request = new Request('https://example.com/admin/tables', {
				method: 'POST',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				body: 'intent=create&name=Mesa',
			});

			const data = await readForm(request);

			assert.equal(data?.get('name'), 'Mesa');
		});

		it('returns null when the body is not a form', async () => {
			const plain = new Request('https://example.com/admin/tables', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'hello' });
			const truncated = new Request('https://example.com/admin/tables', {
				method: 'POST',
				headers: { 'Content-Type': 'multipart/form-data; boundary=xyz' },
				body: '--xyz\r\nContent-Disposition: form-data; name="a"\r\n\r\nva',
			});

			assert.equal(await readForm(plain), null);
			assert.equal(await readForm(truncated), null);
		});
	});
});
