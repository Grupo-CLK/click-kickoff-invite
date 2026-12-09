import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { encode } from 'uqr';
import { generateSecretToken } from '../src/features/secrets/secret-token.ts';
import { QR_QUIET_ZONE_MODULES, passQrSvg } from '../src/features/guest/pass-qr.ts';

describe('pass QR code', () => {
	it('draws the attendee code as a black-on-white SVG with a full quiet zone, scaled by its container', () => {
		const code = generateSecretToken();
		const svg = passQrSvg(code);

		const modules = encode(code, { ecc: 'M', border: 0 }).size;
		const side = modules + 2 * QR_QUIET_ZONE_MODULES;
		assert.equal(QR_QUIET_ZONE_MODULES, 4);
		assert.match(svg, new RegExp(`^<svg [^>]*viewBox="0 0 ${side} ${side}"`));
		assert.doesNotMatch(svg.slice(0, svg.indexOf('>')), /\swidth=|\sheight=/);
		assert.match(svg, /<rect fill="white"/);
		assert.match(svg, /<path fill="black"/);
	});

	it('gives each attendee code its own image, the same one every time', () => {
		const first = generateSecretToken();
		const second = generateSecretToken();

		assert.equal(passQrSvg(first), passQrSvg(first));
		assert.notEqual(passQrSvg(first), passQrSvg(second));
	});
});
