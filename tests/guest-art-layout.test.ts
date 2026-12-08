import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ART_SCREENS, asSentences, passNameLabel, passNameWidthEm, preloadAttrs, stageStyle, type Box } from '../src/features/guest/art-layout.ts';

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

	it('gives a stage the ratio of each art and the point its opening pushes in from, the wax seal on the envelope', () => {
		const style = stageStyle('expediente');
		assert.ok(style.startsWith('--ratio-portrait:0.672414;--ratio-landscape:1.575677;'), style);
		assert.ok(style.includes('--focus-px:50.5%;--focus-py:45.5%;--focus-lx:48.5%;--focus-ly:34%'), style);
		assert.ok(stageStyle('pase').includes('--focus-px:50%;--focus-py:50%;--focus-lx:50%;--focus-ly:50%'));
	});

	it('gives a stage the four edge strips of each art, the files the scene continues with past the art', () => {
		const style = stageStyle('pase');
		for (const edge of ['top', 'bottom', 'left', 'right']) {
			assert.ok(style.includes(`--edge-${edge}-p:url(/guest/art/edges/pase-vertical-${edge}.webp)`), edge);
			assert.ok(style.includes(`--edge-${edge}-l:url(/guest/art/edges/pase-horizontal-${edge}.webp)`), edge);
		}
		for (const art of Object.values(ART_SCREENS)) {
			for (const image of [art.portrait, art.landscape]) {
				for (const edge of ['top', 'bottom', 'left', 'right']) {
					const file = image.src.replace('/guest/art/', '/guest/art/edges/').replace('.webp', `-${edge}.webp`);
					assert.ok(existsSync(fileURLToPath(new URL(`../public${file}`, import.meta.url))), file);
				}
			}
		}
	});

	it('names both orientations of the art a screen fetches ahead of time', () => {
		assert.deepEqual(preloadAttrs('convocatoria'), {
			'data-preload': '/guest/art/convocatoria-vertical.webp',
			'data-preload-landscape': '/guest/art/convocatoria-horizontal.webp',
		});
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

	it('reads the pass details as sentences with one period each, whatever the parts end with', () => {
		assert.equal(asSentences(['14 ENE, 3:00 PM', 'Naucalpan de Juárez, Méx.', '', 'Presenta este código.']), '14 ENE, 3:00 PM. Naucalpan de Juárez, Méx. Presenta este código.');
	});
});
