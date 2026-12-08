import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ART_SCREENS, passNameLabel, passNameWidthEm, type Box } from '../src/features/guest/art-layout.ts';

function boxes(): [string, Box][] {
	const out: [string, Box][] = [];
	for (const [screen, art] of Object.entries(ART_SCREENS)) {
		for (const [slot, pair] of Object.entries(art.slots)) {
			for (const orientation of ['portrait', 'landscape'] as const) {
				const box = pair[orientation];
				if (box) out.push([`${screen}.${slot}.${orientation}`, box]);
			}
		}
	}
	return out;
}

describe('art layout', () => {
	it('keeps every overlay box inside the art, in percent of it', () => {
		assert.ok(boxes().length > 10);
		for (const [name, [left, top, width, height]] of boxes()) {
			assert.ok(left >= 0 && top >= 0 && width > 0 && height > 0, name);
			assert.ok(left + width <= 100 && top + height <= 100, name);
		}
	});

	it('gives each art one WebP per orientation, with the pixel size its boxes were measured on', () => {
		for (const [screen, art] of Object.entries(ART_SCREENS)) {
			for (const orientation of ['portrait', 'landscape'] as const) {
				const image = art[orientation];
				assert.match(image.src, new RegExp(`^/guest/art/${screen}-(vertical|horizontal)\\.webp$`));
				assert.ok(image.width > 0 && image.height > 0);
			}
		}
	});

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
});
