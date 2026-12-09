export type CameraFailure = 'denied' | 'no_camera' | 'busy' | 'insecure';

// The torch constraint and capability are not in lib.dom yet.
type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };
type TorchConstraint = MediaTrackConstraintSet & { torch: boolean };

export type Camera = { stream: MediaStream; hasTorch: boolean; setTorch(on: boolean): Promise<void> };

export function classifyCameraError(error: unknown): CameraFailure {
	const name = error instanceof DOMException ? error.name : '';
	if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
	if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no_camera';
	if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
	return 'busy';
}

/** Opens the rear camera. Never `exact`, so a laptop with one camera still works. */
export async function startCamera(video: HTMLVideoElement): Promise<{ camera: Camera } | { failure: CameraFailure }> {
	if (!navigator.mediaDevices?.getUserMedia) return { failure: 'insecure' };
	let stream: MediaStream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({
			video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
			audio: false,
		});
		video.srcObject = stream;
		await video.play();
	} catch (error) {
		return { failure: classifyCameraError(error) };
	}
	const track = stream.getVideoTracks()[0];
	const capabilities = (track?.getCapabilities?.() ?? {}) as TorchCapabilities;
	return {
		camera: {
			stream,
			hasTorch: capabilities.torch === true,
			async setTorch(on) {
				try {
					await track.applyConstraints({ advanced: [{ torch: on } as TorchConstraint] });
				} catch {
					// The torch is optional; a refusal changes nothing else.
				}
			},
		},
	};
}

export function stopCamera(camera: Camera, video: HTMLVideoElement): void {
	for (const track of camera.stream.getTracks()) track.stop();
	video.srcObject = null;
}
