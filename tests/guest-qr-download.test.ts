import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { qrDownloadResponse } from '../src/features/guest/qr-download.ts';
import { findInvitationByToken, listParty } from '../src/features/guest/guest-repository.ts';
import { clearTables, createTestDb, invitationToken, seedInvitation, type TestDb } from './support/test-db.ts';

describe('QR download', () => {
	let t: TestDb;
	before(async () => { t = await createTestDb(); });
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });
	let seeds = 0;

	async function seeded(status: 'pending' | 'attending' | 'declined' | 'standby', companions = 0) {
		const id = await seedInvitation(t.db, { name: 'Carlos Mercado', email: `carlos${seeds++}@example.com`, status, companions });
		const token = await invitationToken(t.db, id);
		const invitation = await findInvitationByToken(t.db, token);
		if (!invitation) throw new Error('invitation');
		return { token, party: await listParty(t.db, invitation.id) };
	}

	it('sends the host QR as an SVG attachment for an attending invitation', async () => {
		const { token } = await seeded('attending');

		const response = await qrDownloadResponse(t.db, token, null);

		assert.equal(response.status, 200);
		assert.equal(response.headers.get('Content-Type'), 'image/svg+xml; charset=utf-8');
		assert.match(response.headers.get('Content-Disposition') ?? '', /^attachment; filename="[A-Za-z0-9._-]+\.svg"$/);
		const body = await response.text();
		assert.match(body, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="\d+" viewBox=/);
	});

	it('sends a companion QR when asked by that companion id of the same invitation', async () => {
		const { token, party } = await seeded('attending', 1);
		const companion = party[1];
		assert.ok(companion);

		const response = await qrDownloadResponse(t.db, token, String(companion.id));
		const host = await qrDownloadResponse(t.db, token, null);

		assert.equal(response.status, 200);
		assert.notEqual(await response.text(), await host.text());
	});

	it('answers 404 for a foreign attendee, a malformed id, a missing token and a bad token', async () => {
		const { token } = await seeded('attending');
		const other = await seeded('attending');
		const foreign = other.party[0];
		assert.ok(foreign);

		for (const [tok, pass] of [[token, String(foreign.id)], [token, 'abc'], [token, '0'], [token, '1.5'], [undefined, null], ['short', null], ['A'.repeat(22), null]] as const) {
			const response = await qrDownloadResponse(t.db, tok, pass);
			assert.equal(response.status, 404, `${tok} ${pass}`);
			assert.equal(response.headers.get('Content-Disposition'), null);
		}
	});

	it('answers 404 unless the invitation is attending', async () => {
		for (const status of ['pending', 'declined', 'standby'] as const) {
			const { token } = await seeded(status);
			assert.equal((await qrDownloadResponse(t.db, token, null)).status, 404, status);
		}
	});

	it('names the file after the person without accents or symbols', async () => {
		const id = await seedInvitation(t.db, { name: 'José Ángel Ñandú-Ibáñez', email: 'jose@example.com', status: 'attending' });
		const token = await invitationToken(t.db, id);

		const response = await qrDownloadResponse(t.db, token, null);

		assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="codigo-qr-jose-angel-nandu-ibanez.svg"');
	});
});
