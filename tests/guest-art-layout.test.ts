import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
	ART_SCREENS,
	asSentences,
	passNameLabel,
	passNameWidthEm,
	preloadAttrs,
	slotAttrs,
	stageStyle,
	type Box,
} from '../src/features/guest/art-layout.ts';

/** Pixel size written in a WebP file's header (lossy VP8, lossless VP8L or extended VP8X). */
function webpSize(file: string): { width: number; height: number } {
	const b = readFileSync(fileURLToPath(new URL(`../public${file}`, import.meta.url)));
	assert.equal(b.toString('latin1', 0, 4), 'RIFF');
	assert.equal(b.toString('latin1', 8, 12), 'WEBP');
	const chunk = b.toString('latin1', 12, 16);
	if (chunk === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
	if (chunk === 'VP8L') {
		const bits = b.readUInt32LE(21);
		return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
	}
	assert.equal(chunk, 'VP8 ');
	return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
}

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
	it('keeps every overlay box inside the design, in percent of it', () => {
		assert.ok(boxes().length > 10);
		for (const [name, [left, top, width, height]] of boxes()) {
			assert.ok(left >= 0 && top >= 0 && width > 0 && height > 0, name);
			assert.ok(left + width <= 100 && top + height <= 100, name);
		}
	});

	it('gives each art one WebP per orientation, of the pixel size it declares', () => {
		for (const [screen, art] of Object.entries(ART_SCREENS)) {
			for (const orientation of ['portrait', 'landscape'] as const) {
				const image = art[orientation];
				assert.match(image.src, new RegExp(`^/guest/art/${screen}-(vertical|horizontal)\\.webp$`));
				assert.deepEqual(webpSize(image.src), { width: image.width, height: image.height }, image.src);
			}
		}
	});

	it('serves the portrait art at phone size: the design untouched in the middle, the scene extended above and below it', () => {
		for (const art of Object.values(ART_SCREENS)) {
			assert.deepEqual([art.portrait.width, art.portrait.height], [1170, 2532], art.portrait.src);
			assert.deepEqual(art.portrait.design, { top: 396, height: 1740 }, art.portrait.src);
			assert.deepEqual(art.landscape.design, { top: 0, height: art.landscape.height }, art.landscape.src);
		}
	});

	it('places a portrait overlay by the design inside the taller art, and a landscape one as measured', () => {
		// The open button is measured at [16.92, 71.72, 70.43, 11.15] of the 1740-px design, which starts 396 px down a 2532-px art.
		const open = slotAttrs('expediente', 'open', 'hit');
		assert.equal(open.class, 'slot hit');
		assert.equal(open.style, '--pl:16.92%;--pt:64.926%;--pw:70.43%;--ph:7.662%;--ll:31.91%;--lt:81.42%;--lw:36.34%;--lh:14.42%');
		assert.equal(open['data-only'], undefined);
		const send = slotAttrs('pase', 'send');
		assert.equal(send.style, '--ll:85%;--lt:78.81%;--lw:14.3%;--lh:3.82%');
		assert.equal(send['data-only'], 'landscape');
	});

	it('gives a stage the ratio of each art, of its design, and the point its opening pushes in from, the wax seal on the envelope', () => {
		const style = stageStyle('expediente');
		assert.ok(style.startsWith('--ratio-portrait:0.462085;--ratio-landscape:1.575677;--fit-portrait:0.672414;--fit-landscape:1.575677;'), style);
		// The seal is measured at 45.5% of the design height: 396 + 0.455 × 1740 = 1187.7 px of 2532.
		assert.ok(style.includes('--focus-px:50.5%;--focus-py:46.908%;--focus-lx:48.5%;--focus-ly:34%'), style);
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
