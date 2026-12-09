// Reads a QR code from a video frame. Browsers with a native detector use it;
// every other device (all iPhones, desktop Firefox) downloads jsQR on demand.

const MAX_DECODE_WIDTH = 640;

type NativeDetector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type NativeDetectorClass = {
	new (options: { formats: string[] }): NativeDetector;
	getSupportedFormats(): Promise<string[]>;
};

export type Decoder = (video: HTMLVideoElement) => Promise<string | null>;

export async function createDecoder(): Promise<Decoder> {
	const Native = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
	if (Native && (await Native.getSupportedFormats()).includes('qr_code')) {
		const detector = new Native({ formats: ['qr_code'] });
		return async (video) => {
			try {
				return (await detector.detect(video))[0]?.rawValue ?? null;
			} catch {
				return null;
			}
		};
	}

	// A dynamic import keeps jsQR in its own chunk, fetched only on this path.
	const { default: jsQR } = await import('jsqr');
	const canvas = document.createElement('canvas');
	const context = canvas.getContext('2d', { willReadFrequently: true });
	if (!context) throw new Error('No canvas context');
	return async (video) => {
		if (!video.videoWidth) return null;
		const scale = Math.min(1, MAX_DECODE_WIDTH / video.videoWidth);
		canvas.width = Math.round(video.videoWidth * scale);
		canvas.height = Math.round(video.videoHeight * scale);
		context.drawImage(video, 0, 0, canvas.width, canvas.height);
		const image = context.getImageData(0, 0, canvas.width, canvas.height);
		// The pass is a black QR on white, so the inverted attempt is wasted work.
		return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
	};
}
