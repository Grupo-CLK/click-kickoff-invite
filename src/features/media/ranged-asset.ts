/**
 * Serves a large file with HTTP Range support from static assets.
 *
 * Workers static assets cannot be larger than 25 MiB and answer a Range
 * request with the whole file, which Safari refuses when it plays video
 * (https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).
 * So the file is stored as parts under that size and a route of the Worker
 * joins the parts a request needs.
 */

export type PartedAsset = {
	contentType: string;
	/** Size of the whole file in bytes. */
	size: number;
	/** Size of every part except the last one. */
	partSize: number;
	parts: number;
	/** Path of the static asset that holds part `index`. */
	partPath: (index: number) => string;
};

export type ByteRange = { start: number; end: number };
export type PartSlice = { index: number; from: number; to: number };
/** Bytes of one slice: a part's own stream, or a copy of a range inside it. */
type PartBody = ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>;

/**
 * The single byte range a `Range` header asks for, clamped to the file.
 * `'unsatisfiable'` when it starts past the end; `null` when there is no
 * usable range (missing, malformed or several ranges), which gets the whole file.
 */
export function parseRange(header: string | null, size: number): ByteRange | 'unsatisfiable' | null {
	const match = /^bytes=(\d*)-(\d*)$/.exec((header ?? '').trim());
	if (!match) return null;
	const [, first = '', last = ''] = match;
	if (first === '' && last === '') return null;
	if (first === '') {
		// Suffix: the last N bytes.
		const length = Number(last);
		if (length === 0) return 'unsatisfiable';
		return { start: Math.max(0, size - length), end: size - 1 };
	}
	const start = Number(first);
	const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
	if (last !== '' && Number(last) < start) return null;
	if (start >= size) return 'unsatisfiable';
	return { start, end };
}

/** The slice (`from` inclusive, `to` exclusive) of each part that the bytes `start..end` of the file fall in. */
export function partSlices(start: number, end: number, partSize: number): PartSlice[] {
	const slices: PartSlice[] = [];
	for (let index = Math.floor(start / partSize); index <= Math.floor(end / partSize); index++) {
		const offset = index * partSize;
		slices.push({ index, from: Math.max(start - offset, 0), to: Math.min(end - offset + 1, partSize) });
	}
	return slices;
}

/**
 * Answers GET and HEAD for a parted asset: 206 with exactly the bytes of a
 * `Range`, 200 with the whole file without one, 416 past the end. `fetchPart`
 * loads one part by its path (the `ASSETS` binding in the Worker).
 */
export async function rangedAssetResponse(
	request: Request,
	asset: PartedAsset,
	fetchPart: (path: string) => Promise<Response>,
): Promise<Response> {
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
	}
	const headers = new Headers({
		'Content-Type': asset.contentType,
		'Accept-Ranges': 'bytes',
		'Cache-Control': 'public, max-age=3600',
		'X-Content-Type-Options': 'nosniff',
	});

	const range = parseRange(request.headers.get('Range'), asset.size);
	if (range === 'unsatisfiable') {
		headers.set('Content-Range', `bytes */${asset.size}`);
		return new Response(null, { status: 416, headers });
	}
	const { start, end } = range ?? { start: 0, end: asset.size - 1 };
	const length = end - start + 1;
	headers.set('Content-Length', String(length));
	if (range) headers.set('Content-Range', `bytes ${start}-${end}/${asset.size}`);
	const status = range ? 206 : 200;
	if (request.method === 'HEAD') return new Response(null, { status, headers });

	const slices = partSlices(start, end, asset.partSize);
	// The first part is fetched before answering, so a missing file is an error status and not a cut-off body.
	const [firstSlice, ...restSlices] = slices;
	if (!firstSlice) return new Response(null, { status: 500 });
	let firstBody: PartBody;
	try {
		firstBody = await sliceBody(asset, firstSlice, fetchPart);
	} catch (error) {
		console.error('Ranged asset part failed', error instanceof Error ? error.message : error);
		return new Response('Bad gateway', { status: 502 });
	}
	if (restSlices.length === 0 && firstBody instanceof Uint8Array) return new Response(firstBody, { status, headers });

	const { readable, writable } = fixedLengthStream(length);
	void (async () => {
		try {
			await writeBody(firstBody, writable);
			for (const slice of restSlices) await writeBody(await sliceBody(asset, slice, fetchPart), writable);
			await writable.close();
		} catch (error) {
			// The client went away or a part failed: end the stream as broken, never as complete.
			await writable.abort(error).catch(() => {});
		}
	})();
	return new Response(readable, { status, headers });
}

/** The bytes of one slice: the part's own stream when the whole part is wanted, otherwise a copy of the range. */
async function sliceBody(
	asset: PartedAsset,
	slice: PartSlice,
	fetchPart: (path: string) => Promise<Response>,
): Promise<PartBody> {
	const response = await fetchPart(asset.partPath(slice.index));
	if (!response.ok || !response.body) throw new Error(`part ${slice.index} responded ${response.status}`);
	const isLast = slice.index === asset.parts - 1;
	const wholePart = slice.from === 0 && (slice.to === asset.partSize || (isLast && slice.to === asset.size - slice.index * asset.partSize));
	if (wholePart) return response.body;
	return new Uint8Array(await response.arrayBuffer()).subarray(slice.from, slice.to);
}

async function writeBody(body: PartBody, writable: WritableStream<Uint8Array>): Promise<void> {
	if (body instanceof Uint8Array) {
		const writer = writable.getWriter();
		try {
			await writer.write(body);
		} finally {
			writer.releaseLock();
		}
		return;
	}
	await body.pipeTo(writable, { preventClose: true });
}

/**
 * A pass-through stream for a body of known length. In the Workers runtime
 * `FixedLengthStream` lets the response keep its Content-Length while it
 * streams; elsewhere (tests) a plain TransformStream does.
 */
function fixedLengthStream(length: number): { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> } {
	const Fixed = (globalThis as { FixedLengthStream?: new (length: number) => TransformStream<Uint8Array, Uint8Array> }).FixedLengthStream;
	return Fixed ? new Fixed(length) : new TransformStream<Uint8Array, Uint8Array>();
}
