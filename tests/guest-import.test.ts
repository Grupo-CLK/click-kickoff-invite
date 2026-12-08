import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { importGuests } from '../src/features/guest-import/import-guests.ts';
import { parseGuestCsv } from '../src/features/guest-import/parse-guest-csv.ts';
import { auditActions, clearTables, createTestDb, seedInvitation, type TestDb } from './support/test-db.ts';

describe('parseGuestCsv', () => {
	it('reads name and email columns, trimming values and lowercasing emails', () => {
		const result = parseGuestCsv('name,email\n  Ana   López ,  ANA@Example.com \nBeto,beto@example.com\n');

		assert.deepEqual(result.errors, []);
		assert.deepEqual(result.rows, [
			{ line: 2, name: 'Ana López', email: 'ana@example.com' },
			{ line: 3, name: 'Beto', email: 'beto@example.com' },
		]);
	});

	it('accepts Spanish headers, semicolons, a BOM and CRLF line endings, as Excel exports them', () => {
		const result = parseGuestCsv('﻿Nombre;Correo electrónico\r\nJosé Muñoz;jose@example.com\r\n');

		assert.deepEqual(result.errors, []);
		assert.deepEqual(result.rows, [{ line: 2, name: 'José Muñoz', email: 'jose@example.com' }]);
	});

	it('handles quoted fields with delimiters and escaped quotes, and ignores extra columns', () => {
		const result = parseGuestCsv('Correo,Nombre,Area\nana@example.com,"López, Ana ""Anita""",Ventas\n');

		assert.deepEqual(result.rows, [{ line: 2, name: 'López, Ana "Anita"', email: 'ana@example.com' }]);
	});

	it('reports invalid, incomplete and repeated rows by line and skips blank lines', () => {
		const csv = ['name,email', 'Ana,ana@example.com', '', 'Beto,not-an-email', ',carla@example.com', 'Ana B,ANA@example.com'].join('\n');

		const result = parseGuestCsv(csv);

		assert.deepEqual(result.rows, [{ line: 2, name: 'Ana', email: 'ana@example.com' }]);
		assert.deepEqual(result.errors, [
			{ line: 4, message: 'Correo no válido: not-an-email' },
			{ line: 5, message: 'Falta el nombre' },
			{ line: 6, message: 'Correo repetido ana@example.com (la primera vez está en la línea 2)' },
		]);
	});

	it('rejects a file without name and email columns', () => {
		const result = parseGuestCsv('first,last\nAna,López\n');

		assert.deepEqual(result.rows, []);
		assert.deepEqual(result.errors, [{ line: 1, message: 'La primera fila debe tener una columna de nombre y una de correo electrónico' }]);
	});

	it('rejects an unterminated quoted field', () => {
		const result = parseGuestCsv('name,email\n"Ana,ana@example.com\n');

		assert.deepEqual(result.rows, []);
		assert.deepEqual(result.errors, [{ line: 2, message: 'Comilla sin cerrar' }]);
	});
});

describe('importGuests', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	const admin = 'admin@example.com';

	it('creates a pending invitation with its host attendee and unique secrets for each new guest', async () => {
		const report = await importGuests(t.db, [
			{ line: 2, name: 'Ana', email: 'ana@example.com' },
			{ line: 3, name: 'Beto', email: 'beto@example.com' },
		], admin);

		assert.deepEqual(report.created.map((r) => r.email), ['ana@example.com', 'beto@example.com']);
		assert.deepEqual(report.skippedExisting, []);
		const { results } = await t.db.prepare(
			`SELECT i.guest_name, i.status, i.token, a.role, a.full_name, a.email, a.qr_code
			 FROM invitations i JOIN attendees a ON a.invitation_id = i.id ORDER BY i.id`,
		).all<Record<string, string>>();
		assert.deepEqual(results.map((r) => [r.guest_name, r.status, r.role, r.full_name, r.email]), [
			['Ana', 'pending', 'host', 'Ana', 'ana@example.com'],
			['Beto', 'pending', 'host', 'Beto', 'beto@example.com'],
		]);
		const secrets = results.flatMap((r) => [r.token, r.qr_code]);
		assert.equal(new Set(secrets).size, 4);
		assert.ok(secrets.every((s) => /^[A-Za-z0-9_-]{22}$/.test(s ?? '')));
		assert.deepEqual(await auditActions(t.db), ['invitation.imported', 'invitation.imported']);
	});

	it('skips guests whose email already exists, without overwriting them', async () => {
		await seedInvitation(t.db, { name: 'Ana Original', email: 'ana@example.com' });

		const report = await importGuests(t.db, [
			{ line: 2, name: 'Ana Changed', email: 'ANA@example.com' },
			{ line: 3, name: 'Beto', email: 'beto@example.com' },
		], admin);

		assert.deepEqual(report.created.map((r) => r.email), ['beto@example.com']);
		assert.deepEqual(report.skippedExisting.map((r) => r.line), [2]);
		const ana = await t.db.prepare(`SELECT guest_name FROM invitations WHERE email = 'ana@example.com'`).first<{ guest_name: string }>();
		assert.equal(ana?.guest_name, 'Ana Original');
		const hosts = await t.db.prepare('SELECT COUNT(*) AS n FROM attendees').first<{ n: number }>();
		assert.equal(hosts?.n, 2);
	});

	it('creates nothing when the same list is imported again', async () => {
		const rows = [{ line: 2, name: 'Ana', email: 'ana@example.com' }];
		await importGuests(t.db, rows, admin);

		const again = await importGuests(t.db, rows, admin);

		assert.deepEqual(again.created, []);
		assert.equal(again.skippedExisting.length, 1);
		assert.deepEqual(await auditActions(t.db), ['invitation.imported']);
	});
});
