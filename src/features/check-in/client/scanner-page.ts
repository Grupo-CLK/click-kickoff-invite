import { FAILURES, postAction, unconfirmedCard } from './api.ts';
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
// After a failed request or an undo, the same pass is ignored until it has been out of view this long.
const AWAY_MS = 1500;
const MAX_CODE_LENGTH = 64;
const TEST_SPEECH = 'Te damos la bienvenida al Kick Off 2027, María Fernanda López. Tu mesa es la Mesa 4.';
const VOICE_OFF = 'Activa la voz para probarla.';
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
// The pass behind the card on screen, so an undo can let that same pass in again.
let shown: { code: string; attendeeId: number } | null = null;
/** Unconfirmed answers since the server last answered. */
let unconfirmedInARow = 0;
let resumeOnShow = false;

function setState(next: PageState): void {
	state = next;
	root.dataset.state = next;
	for (const panel of panels) panel.hidden = panel.dataset.for !== next;
}

function renderMute(): void {
	const muted = voice.isMuted();
	muteButton.textContent = muted ? 'Voz: desactivada' : 'Voz: activada';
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
		// Reads dropped while this request was in flight never reached the filter; the pass may still be in view.
		if (code !== null) dedupe.touch(code);
		// A pass still in front of the camera must not be sent again in a loop; a rescan works once it was pulled away.
		if (failure !== null && code !== null) dedupe.forgetWhenAway(code, AWAY_MS);
		if (failure === null && code !== null && response.person) shown = { code, attendeeId: response.person.attendeeId };
		if (failure === null && response.outcome === 'undone' && shown && response.person?.attendeeId === shown.attendeeId) {
			dedupe.forgetWhenAway(shown.code, AWAY_MS);
		}
		unconfirmedInARow = failure === 'unconfirmed' ? unconfirmedInARow + 1 : 0;
		showResponse(failure === 'unconfirmed' ? unconfirmedCard(unconfirmedInARow) : response, { loginLink: failure === 'session' });
	} finally {
		clearTimeout(checking);
		sending = false;
	}
}

function showResponse(response: ScanResponse, options: { loginLink: boolean }): void {
	view.render(response, options);
	// An answer with nothing to say never cuts a welcome that is still being spoken.
	if (response.speech) voice.speak(response.speech);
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
	void send(actionForm(action), null);
});

/** Shows the "could not confirm" card without ever throwing. */
function showUnconfirmed(): void {
	try {
		showResponse(FAILURES.unconfirmed, { loginLink: false });
	} catch {
		// Nothing more can be shown; the loop must still go on.
	}
}

async function tick(): Promise<void> {
	timer = undefined;
	let text: string | undefined;
	try {
		if (state === 'scanning' && decoder && !document.hidden && !sending && video.readyState >= 2) {
			decoding = true;
			text = (await decoder(video))?.trim();
			if (text && !sending && dedupe.accept(text)) await send(scanForm(text), text);
		}
	} catch {
		// Whatever failed, the scanner keeps scanning and the staff are told to scan again.
		if (text) dedupe.forgetWhenAway(text, AWAY_MS);
		showUnconfirmed();
	} finally {
		decoding = false;
		if (state === 'scanning') timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
	}
}

async function start(): Promise<void> {
	setState('requesting');
	const opened = await startCamera(video);
	if ('failure' in opened) {
		setState(opened.failure);
		return;
	}
	camera = opened.camera;
	camera.onEnded(() => {
		// The track died (another app took the camera, or the phone slept): ask for a new one with the Retry button.
		if (state !== 'scanning' || camera !== opened.camera) return;
		clearTimeout(timer);
		timer = undefined;
		stopCamera(opened.camera, video);
		camera = null;
		setState('busy');
	});
	// A new camera starts with the torch off.
	torchOn = false;
	torchButton.setAttribute('aria-pressed', 'false');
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
	if (voice.isMuted()) {
		voiceInfo.textContent = VOICE_OFF;
		return;
	}
	voiceInfo.textContent = !voice.available() || !chosen ? NO_SPANISH_VOICE : `Voz: ${chosen.name} (${chosen.lang})`;
	voice.speak(TEST_SPEECH);
	feedback.play('ok');
});

torchButton.addEventListener('click', () => {
	torchOn = !torchOn;
	torchButton.setAttribute('aria-pressed', String(torchOn));
	void camera?.setTorch(torchOn);
});

/** After a lock or an app switch: a dead or paused camera is restarted, and the tones are woken up. */
async function recover(): Promise<void> {
	if (state !== 'scanning' || !camera) return;
	void requestWakeLock();
	feedback.resume();
	if (camera.isLive() && !video.paused) return;
	if (camera.isLive()) {
		try {
			await video.play();
			return;
		} catch {
			// Fall through to a fresh camera.
		}
	}
	clearTimeout(timer);
	timer = undefined;
	stopCamera(camera, video);
	camera = null;
	await start();
}

document.addEventListener('visibilitychange', () => {
	if (!document.hidden) void recover();
});

window.addEventListener('pagehide', () => {
	resumeOnShow = state === 'scanning';
	clearTimeout(timer);
	timer = undefined;
	if (camera) stopCamera(camera, video);
	camera = null;
	if (resumeOnShow) setState('idle');
});

window.addEventListener('pageshow', () => {
	// Back/forward cache restore: the page comes back with its camera stopped.
	if (resumeOnShow && state === 'idle') void start();
	resumeOnShow = false;
});

// Last resort: an error nobody caught must not leave a live-looking scanner that says nothing.
window.addEventListener('unhandledrejection', () => showUnconfirmed());

renderMute();
setState('idle');
