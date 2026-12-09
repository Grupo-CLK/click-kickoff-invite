import { postAction } from './api.ts';
import { startCamera, stopCamera, type Camera, type CameraFailure } from './camera.ts';
import { createDecoder, type Decoder } from './decoder.ts';
import { createDedupe } from './dedupe.ts';
import { createFeedback } from './feedback.ts';
import { createResultView, type CardAction } from './result-view.ts';
import { createVoice } from './voice.ts';
import type { ScanResponse } from '../check-in-types.ts';

const SCAN_INTERVAL_MS = 120;
const DEDUPE_WINDOW_MS = 5000;
const CHECKING_DELAY_MS = 300;
const MAX_CODE_LENGTH = 64;
const TEST_SPEECH = 'Te damos la bienvenida al Kick Off 2027, María Fernanda López. Tu mesa es la Mesa 4.';
const NO_SPANISH_VOICE = 'Este teléfono no tiene voz en español. Se usará la voz predeterminada.';

type PageState = 'idle' | 'requesting' | 'scanning' | CameraFailure | 'broken';

// The wake lock API is not in every lib.dom version.
type WakeLockSentinelLike = { release(): Promise<void> };
type WakeLockHost = { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } };

function byId<T extends HTMLElement>(id: string): T {
	const element = document.getElementById(id);
	if (!element) throw new Error(`Missing #${id}`);
	return element as T;
}

const root = document.querySelector<HTMLElement>('.scanner')!;
const video = byId<HTMLVideoElement>('scanner-video');
const muteButton = byId<HTMLButtonElement>('scanner-mute');
const testButton = byId<HTMLButtonElement>('scanner-test-voice');
const torchButton = byId<HTMLButtonElement>('scanner-torch');
const voiceInfo = byId('scanner-voice-info');
const panels = [...root.querySelectorAll<HTMLElement>('[data-for]')];

const voice = createVoice();
const feedback = createFeedback();
const view = createResultView();
const dedupe = createDedupe(DEDUPE_WINDOW_MS);

let state: PageState = 'idle';
let camera: Camera | null = null;
let decoder: Decoder | null = null;
let sending = false;
let decoding = false;
let torchOn = false;
let wakeLock: WakeLockSentinelLike | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function setState(next: PageState): void {
	state = next;
	root.dataset.state = next;
	for (const panel of panels) panel.hidden = panel.dataset.for !== next;
}

function renderMute(): void {
	const muted = voice.isMuted();
	muteButton.textContent = muted ? 'Sonido: desactivado' : 'Sonido: activado';
	muteButton.setAttribute('aria-pressed', String(muted));
}

async function requestWakeLock(): Promise<void> {
	try {
		wakeLock = (await (navigator as WakeLockHost).wakeLock?.request('screen')) ?? null;
	} catch {
		// A refused wake lock only lets the screen dim.
	}
}

/** Sends one request; reads that arrive meanwhile are dropped before the duplicate filter. */
async function send(form: FormData, code: string | null): Promise<void> {
	sending = true;
	const checking = setTimeout(() => view.showChecking(), CHECKING_DELAY_MS);
	try {
		const { response, failure } = await postAction(form);
		clearTimeout(checking);
		if (failure !== null && code !== null) dedupe.forget(code);
		showResponse(response, { loginLink: failure === 'session' });
	} finally {
		clearTimeout(checking);
		sending = false;
	}
}

function showResponse(response: ScanResponse, options: { loginLink: boolean }): void {
	view.render(response, options);
	if (response.speech) voice.speak(response.speech);
	else voice.cancel();
	feedback.play(response.tone);
}

function scanForm(code: string): FormData {
	const form = new FormData();
	form.set('intent', 'check_in');
	// A longer text is no pass; cutting it keeps the server's 64-character limit from turning it into an error card.
	form.set('code', code.slice(0, MAX_CODE_LENGTH));
	return form;
}

function actionForm(action: CardAction): FormData {
	const form = new FormData();
	form.set('intent', action.kind === 'undo' ? 'undo' : 'check_in');
	form.set('attendee_id', String(action.attendeeId));
	form.set('invitation_id', String(action.invitationId));
	return form;
}

view.onAction((action) => {
	if (sending) return;
	// An undone pass stays in the filter: the pass is usually still in view, and forgetting it would register it again at once.
	void send(actionForm(action), null);
});

async function tick(): Promise<void> {
	timer = undefined;
	if (state === 'scanning' && decoder && !document.hidden && !sending && video.readyState >= 2) {
		decoding = true;
		try {
			const text = (await decoder(video))?.trim();
			if (text && !sending && dedupe.accept(text)) await send(scanForm(text), text);
		} finally {
			decoding = false;
		}
	}
	if (state === 'scanning') timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
}

async function start(): Promise<void> {
	setState('requesting');
	const opened = await startCamera(video);
	if ('failure' in opened) {
		setState(opened.failure);
		return;
	}
	camera = opened.camera;
	torchButton.hidden = !camera.hasTorch;
	try {
		decoder ??= await createDecoder();
	} catch {
		stopCamera(camera, video);
		camera = null;
		setState('broken');
		return;
	}
	setState('scanning');
	void requestWakeLock();
	if (!timer && !decoding) timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
}

byId('scanner-start').addEventListener('click', () => {
	// Speech and audio must be unlocked inside the tap, before the first await.
	voice.unlock();
	feedback.unlock();
	void start();
});

for (const retry of root.querySelectorAll('[data-retry]')) {
	retry.addEventListener('click', () => {
		voice.unlock();
		feedback.unlock();
		view.focusHeading();
		void start();
	});
}

muteButton.addEventListener('click', () => {
	voice.setMuted(!voice.isMuted());
	renderMute();
});

testButton.addEventListener('click', () => {
	voice.unlock();
	feedback.unlock();
	const chosen = voice.chosen();
	voiceInfo.textContent = !voice.available() || !chosen ? NO_SPANISH_VOICE : `Voz: ${chosen.name} (${chosen.lang})`;
	voice.speak(TEST_SPEECH);
	feedback.play('ok');
});

torchButton.addEventListener('click', () => {
	torchOn = !torchOn;
	torchButton.setAttribute('aria-pressed', String(torchOn));
	void camera?.setTorch(torchOn);
});

document.addEventListener('visibilitychange', () => {
	if (!document.hidden && state === 'scanning') void requestWakeLock();
});

renderMute();
setState('idle');
