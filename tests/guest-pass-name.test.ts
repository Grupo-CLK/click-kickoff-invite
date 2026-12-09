import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { asSentences, partyTabLabels, passNameLabel, passNameWidthEm } from '../src/features/guest/pass-name.ts';

describe('pass name', () => {
	it('writes the pass name upper case on one line, collapsing the spaces', () => {
		assert.equal(passNameLabel('  Carlos   Mercado '), 'CARLOS MERCADO');
		assert.equal(passNameLabel('María\tJosé Ñandú'), 'MARÍA JOSÉ ÑANDÚ');
	});

	it('measures the name in Lato Black em so the font can shrink to the box', () => {
		const sample = passNameWidthEm('CARLOS MERCADO');
		assert.ok(sample > 8.5 && sample < 10, String(sample));
		assert.ok(passNameWidthEm('WWWWWWWWWWWWWW') > sample);
		assert.ok(passNameWidthEm('X'.repeat(80)) > 3 * sample);
		assert.equal(passNameWidthEm(''), 1);
	});

	it('reads the pass details as sentences with one period each, whatever the parts end with', () => {
		assert.equal(asSentences(['14 ENE, 3:00 PM', 'Naucalpan de Juárez, Méx.', '', 'Presenta este código.']), '14 ENE, 3:00 PM. Naucalpan de Juárez, Méx. Presenta este código.');
	});

	it('labels party tabs with the first name when no two members share it', () => {
		assert.deepEqual(partyTabLabels(['Carlos Mercado', 'Ana Ruiz']), ['Carlos', 'Ana']);
	});

	it('adds the initial of the next name when first names collide', () => {
		assert.deepEqual(partyTabLabels(['Carlos Mercado', 'Carlos Pérez']), ['Carlos M.', 'Carlos P.']);
		assert.deepEqual(partyTabLabels(['Carlos Mercado', 'Ana Ruiz', 'Carlos Pérez']), ['Carlos M.', 'Ana', 'Carlos P.']);
	});

	it('keeps a one-word name as it is', () => {
		assert.deepEqual(partyTabLabels(['Carlos', 'Ana Ruiz']), ['Carlos', 'Ana']);
		assert.deepEqual(partyTabLabels(['Carlos', 'Carlos Pérez']), ['Carlos', 'Carlos P.']);
	});

	it('falls back to the full name when first name and initial still collide', () => {
		assert.deepEqual(partyTabLabels(['Carlos Mercado', 'Carlos Moreno']), ['Carlos Mercado', 'Carlos Moreno']);
	});

	it('ignores empty parts and surrounding spaces', () => {
		assert.deepEqual(partyTabLabels(['  Carlos   Mercado ', 'Carlos  Pérez']), ['Carlos M.', 'Carlos P.']);
	});
});
