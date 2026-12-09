import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { asSentences, passNameLabel, passNameWidthEm } from '../src/features/guest/pass-name.ts';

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
});
