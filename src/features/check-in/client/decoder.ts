// Reads a QR code from a video frame. Browsers with a native detector use it;
// every other device (all iPhones, desktop Firefox) downloads jsQR on demand.

const MAX_DECODE_WIDTH = 640;

type NativeDetector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type NativeDetectorClass = {
	new (options: { formats: string[] }): NativeDetector;
	getSupportedFormats(): Promise<string[]>;
};

export type Decoder = (video: HTMLVideoElement) => Promise<string | null>;

const MAX_NATIVE_FAILURES = 5;

/**
 * Uses `primary` until it has thrown `limit` times in a row, then switches to
 * the decoder `loadFallback` builds. If that decoder cannot be loaded, it goes
 * back to `primary` and counts again. A failed read is a null read.
 */
export function withFallback(primary: Decoder, loadFallback: () => Promise<Decoder>, limit: number): Decoder {
	let failures = 0;
	let fallback: Promise<Decoder> | null = null;
	return async (video) => {
		if (fallback === null) {
			try {
				const text = await primary(video);
				failures = 0;
				return text;
			} catch {
				failures++;
				if (failures < limit) return null;
				fallback = loadFallback();
			}
		}
		try {
			return await (await fallback)(video);
		} catch {
			fallback = null;
			failures = 0;
			return null;
		}
	};
}

async function createJsQrDecoder(): Promise<Decoder> {
	// A dynamic import keeps jsQR in its own chunk, fetched only on this path.
	const { default: jsQR } = await import('jsqr');
	const canvas = document.createElement('canvas');
	const context = canvas.getContext('2d', { willReadFrequently: true });
	if (!context) throw new Error('No canvas context');
	return async (video) => {
		if (!video.videoWidth) return null;
		try {
			const scale = Math.min(1, MAX_DECODE_WIDTH / video.videoWidth);
			canvas.width = Math.round(video.videoWidth * scale);
			canvas.height = Math.round(video.videoHeight * scale);
			context.drawImage(video, 0, 0, canvas.width, canvas.height);
			const image = context.getImageData(0, 0, canvas.width, canvas.height);
			// The pass is a black QR on white, so the inverted attempt is wasted work.
			return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
		} catch {
			// A frame that cannot be read is a frame without a code.
			return null;
		}
	};
}

export async function createDecoder(): Promise<Decoder> {
	const Native = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
	try {
		if (Native && (await Native.getSupportedFormats()).includes('qr_code')) {
			const detector = new Native({ formats: ['qr_code'] });
			return withFallback(async (video) => (await detector.detect(video))[0]?.rawValue ?? null, createJsQrDecoder, MAX_NATIVE_FAILURES);
		}
	} catch {
		// A native detector that cannot even list its formats is not usable; jsQR takes over.
	}
	return createJsQrDecoder();
}
