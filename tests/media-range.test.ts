import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { parseRange, partSlices, rangedAssetResponse, type PartedAsset } from '../src/features/media/ranged-asset.ts';
import { TEASER } from '../src/features/media/teaser.ts';

// A 25-byte asset in parts of 10 bytes: 0..9, 10..19, 20..24.
const SAMPLE = Uint8Array.from({ length: 25 }, (_, index) => index);
const ASSET: PartedAsset = {
	contentType: 'video/mp4',
	size: 25,
	partSize: 10,
	parts: 3,
	partPath: (index) => `/parts/${index}`,
};

let fetched: string[] = [];
async function fetchPart(path: string): Promise<Response> {
	fetched.push(path);
	const index = Number(path.split('/').pop());
	return new Response(SAMPLE.slice(index * 10, index * 10 + 10));
}

async function get(range?: string, method = 'GET') {
	fetched = [];
	const request = new Request('https://example.com/media/sample.mp4', { method, headers: range ? { Range: range } : {} });
	const response = await rangedAssetResponse(request, ASSET, fetchPart);
	return { response, bytes: [...new Uint8Array(await response.arrayBuffer())] };
}

describe('byte ranges', () => {
	it('reads a first-last range, an open-ended one and a suffix, clamped to the file', () => {
		assert.deepEqual(parseRange('bytes=0-1', 25), { start: 0, end: 1 });
		assert.deepEqual(parseRange('bytes=10-', 25), { start: 10, end: 24 });
		assert.deepEqual(parseRange('bytes=-5', 25), { start: 20, end: 24 });
		assert.deepEqual(parseRange('bytes=20-999', 25), { start: 20, end: 24 });
		assert.deepEqual(parseRange('bytes=-999', 25), { start: 0, end: 24 });
	});

	it('answers a range that starts past the end as unsatisfiable', () => {
		assert.equal(parseRange('bytes=25-', 25), 'unsatisfiable');
		assert.equal(parseRange('bytes=30-40', 25), 'unsatisfiable');
		assert.equal(parseRange('bytes=-0', 25), 'unsatisfiable');
	});

	it('ignores a missing, malformed, reversed or multiple range, which then gets the whole file', () => {
		for (const header of [null, '', 'bytes=', 'bytes=a-b', 'bytes=5-2', 'items=0-1', 'bytes=0-1,5-6', 'bytes=-']) {
			assert.equal(parseRange(header, 25), null, String(header));
		}
	});

	it('maps a range to the slice of each part it touches', () => {
		assert.deepEqual(partSlices(0, 24, 10), [
			{ index: 0, from: 0, to: 10 },
			{ index: 1, from: 0, to: 10 },
			{ index: 2, from: 0, to: 5 },
		]);
		assert.deepEqual(partSlices(8, 12, 10), [
			{ index: 0, from: 8, to: 10 },
			{ index: 1, from: 0, to: 3 },
		]);
		assert.deepEqual(partSlices(10, 19, 10), [{ index: 1, from: 0, to: 10 }]);
	});
});

describe('ranged asset response', () => {
	it('sends the whole file with its length and says it accepts ranges when none is asked', async () => {
		const { response, bytes } = await get();

		assert.equal(response.status, 200);
		assert.deepEqual(bytes, [...SAMPLE]);
		assert.equal(response.headers.get('Content-Type'), 'video/mp4');
		assert.equal(response.headers.get('Content-Length'), '25');
		assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
		assert.equal(response.headers.get('Content-Range'), null);
		assert.deepEqual(fetched, ['/parts/0', '/parts/1', '/parts/2']);
	});

	it('sends exactly the bytes of a range inside one part, fetching only that part', async () => {
		const { response, bytes } = await get('bytes=12-15');

		assert.equal(response.status, 206);
		assert.deepEqual(bytes, [12, 13, 14, 15]);
		assert.equal(response.headers.get('Content-Range'), 'bytes 12-15/25');
		assert.equal(response.headers.get('Content-Length'), '4');
		assert.deepEqual(fetched, ['/parts/1']);
	});

	it('joins the parts a range crosses, in order', async () => {
		const { response, bytes } = await get('bytes=8-21');

		assert.equal(response.status, 206);
		assert.deepEqual(bytes, [...SAMPLE.slice(8, 22)]);
		assert.equal(response.headers.get('Content-Range'), 'bytes 8-21/25');
		assert.equal(response.headers.get('Content-Length'), '14');
		assert.deepEqual(fetched, ['/parts/0', '/parts/1', '/parts/2']);
	});

	it('answers the two-byte probe Safari sends before playing a video', async () => {
		const { response, bytes } = await get('bytes=0-1');

		assert.equal(response.status, 206);
		assert.deepEqual(bytes, [0, 1]);
		assert.equal(response.headers.get('Content-Range'), 'bytes 0-1/25');
	});

	it('serves an open-ended range and a suffix range', async () => {
		assert.deepEqual((await get('bytes=20-')).bytes, [20, 21, 22, 23, 24]);
		const suffix = await get('bytes=-3');
		assert.deepEqual(suffix.bytes, [22, 23, 24]);
		assert.equal(suffix.response.headers.get('Content-Range'), 'bytes 22-24/25');
	});

	it('refuses a range past the end with 416 and the file size', async () => {
		const { response, bytes } = await get('bytes=40-50');

		assert.equal(response.status, 416);
		assert.equal(response.headers.get('Content-Range'), 'bytes */25');
		assert.deepEqual(bytes, []);
		assert.deepEqual(fetched, []);
	});

	it('answers HEAD with the headers and no body, without fetching any part', async () => {
		const { response, bytes } = await get(undefined, 'HEAD');

		assert.equal(response.status, 200);
		assert.equal(response.headers.get('Content-Length'), '25');
		assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
		assert.deepEqual(bytes, []);
		assert.deepEqual(fetched, []);
	});

	it('refuses other methods with 405', async () => {
		const { response } = await get(undefined, 'POST');

		assert.equal(response.status, 405);
		assert.equal(response.headers.get('Allow'), 'GET, HEAD');
	});

	it('fails with 502 when a part is missing, instead of sending a short file as complete', async () => {
		const request = new Request('https://example.com/media/sample.mp4', { headers: { Range: 'bytes=0-3' } });

		const response = await rangedAssetResponse(request, ASSET, async () => new Response('missing', { status: 404 }));

		assert.equal(response.status, 502);
	});
});

describe('teaser video', () => {
	it('describes the parts that are on disk: every part full except the last, adding up to the file', async () => {
		let total = 0;
		for (let index = 0; index < TEASER.parts; index++) {
			const { size } = await stat(new URL(`../public${TEASER.partPath(index)}`, import.meta.url));
			if (index < TEASER.parts - 1) assert.equal(size, TEASER.partSize, `part ${index}`);
			total += size;
		}
		assert.equal(total, TEASER.size);
		await assert.rejects(stat(new URL(`../public${TEASER.partPath(TEASER.parts)}`, import.meta.url)));
	});

	it('is an MP4 with its index at the start, so it can play while it downloads', async () => {
		const first = await readFile(new URL(`../public${TEASER.partPath(0)}`, import.meta.url));
		const head = first.subarray(0, 4096).toString('latin1');

		assert.equal(first.subarray(4, 8).toString('latin1'), 'ftyp');
		assert.ok(head.includes('moov'), 'moov atom is not at the start (encode with -movflags +faststart)');
	});

	it('has its poster next to it', async () => {
		assert.ok((await stat(new URL(`../public${TEASER.poster}`, import.meta.url))).size > 0);
	});
});
