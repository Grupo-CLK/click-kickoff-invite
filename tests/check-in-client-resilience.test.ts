import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { FAILURES, isScanResponse, postAction, STALLED_AFTER, unconfirmedCard } from '../src/features/check-in/client/api.ts';
import { startCamera } from '../src/features/check-in/client/camera.ts';
import { withFallback } from '../src/features/check-in/client/decoder.ts';
import { createFeedback } from '../src/features/check-in/client/feedback.ts';
import { createVoice, pickVoice } from '../src/features/check-in/client/voice.ts';

const globals = globalThis as Record<string, unknown>;
const saved = new Map<string, PropertyDescriptor | undefined>();

function stub(name: string, value: unknown): void {
	if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
	Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

afterEach(() => {
	for (const [name, descriptor] of saved) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else delete globals[name];
	}
	saved.clear();
	mock.timers.reset();
});

const VALID_RESPONSE = {
	outcome: 'admitted', tone: 'ok', title: 'Bienvenido', detail: null, notes: [], speech: 'Hola', canUndo: true,
	person: { attendeeId: 1, invitationId: 1, fullName: 'Ana Ruiz', roleLine: 'Invitada', tableLine: 'Mesa 4', arrivalLine: null },
	party: [], canRegisterParty: false,
};

describe('scanner reply validation', () => {
	it('accepts a complete reply and rejects other shapes', () => {
		assert.equal(isScanResponse(VALID_RESPONSE), true);
		assert.equal(isScanResponse({ ...VALID_RESPONSE, person: null }), true);
		assert.equal(isScanResponse({}), false);
		assert.equal(isScanResponse(null), false);
		assert.equal(isScanResponse({ ...VALID_RESPONSE, notes: undefined }), false);
		assert.equal(isScanResponse({ ...VALID_RESPONSE, party: 'x' }), false);
		assert.equal(isScanResponse({ ...VALID_RESPONSE, tone: 'purple' }), false);
		assert.equal(isScanResponse({ ...VALID_RESPONSE, title: 3 }), false);
	});

	it('turns a 200 reply of another shape into the unconfirmed card', async () => {
		stub('fetch', async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
		const result = await postAction(new FormData());
		assert.equal(result.failure, 'unconfirmed');
		assert.equal(result.response.title, 'No se pudo confirmar');
		assert.deepEqual(result.response.notes, []);
	});

	it('returns a valid reply untouched', async () => {
		stub('fetch', async () => new Response(JSON.stringify(VALID_RESPONSE), { status: 200 }));
		const result = await postAction(new FormData());
		assert.equal(result.failure, null);
		assert.deepEqual(result.response, VALID_RESPONSE);
	});

	it('keeps the mapping of 403, 400 and a rejected fetch', async () => {
		stub('fetch', async () => new Response('', { status: 403 }));
		assert.equal((await postAction(new FormData())).failure, 'session');
		stub('fetch', async () => new Response('', { status: 400 }));
		assert.equal((await postAction(new FormData())).failure, 'request');
		stub('fetch', async () => { throw new TypeError('offline'); });
		assert.equal((await postAction(new FormData())).failure, 'unconfirmed');
	});
});

describe('unconfirmed answers in a row', () => {
	it('asks for a rescan on a one-off failure and points to the printed list once the failures repeat', () => {
		for (let inARow = 1; inARow < STALLED_AFTER; inARow++) assert.equal(unconfirmedCard(inARow), FAILURES.unconfirmed, String(inARow));
		for (const inARow of [STALLED_AFTER, STALLED_AFTER + 4]) {
			const card = unconfirmedCard(inARow);
			assert.equal(card.title, 'Sin respuesta del servidor', String(inARow));
			assert.equal(card.tone, 'bad');
			assert.equal(card.speech, null);
			assert.equal(card.canUndo, false);
			assert.match(card.detail ?? '', /lista impresa/);
		}
	});
});

describe('camera start', () => {
	function fakeStream() {
		const track = { stopped: false, stop() { this.stopped = true; }, getCapabilities: () => ({}) };
		return { track, stream: { getVideoTracks: () => [track], getTracks: () => [track] } };
	}

	it('stops the stream when play() fails after the camera was granted', async () => {
		const { track, stream } = fakeStream();
		stub('navigator', { mediaDevices: { getUserMedia: async () => stream } });
		const video = { srcObject: null as unknown, play: async () => { throw new DOMException('autoplay', 'NotAllowedError'); } };
		const result = await startCamera(video as unknown as HTMLVideoElement);
		assert.deepEqual(result, { failure: 'busy' });
		assert.equal(track.stopped, true);
		assert.equal(video.srcObject, null);
	});

	it('still reports a refused permission as denied and opens a working camera', async () => {
		stub('navigator', { mediaDevices: { getUserMedia: async () => { throw new DOMException('no', 'NotAllowedError'); } } });
		const video = { srcObject: null as unknown, play: async () => {} };
		assert.deepEqual(await startCamera(video as unknown as HTMLVideoElement), { failure: 'denied' });

		const { track, stream } = fakeStream();
		stub('navigator', { mediaDevices: { getUserMedia: async () => stream } });
		const opened = await startCamera(video as unknown as HTMLVideoElement);
		assert.ok('camera' in opened);
		assert.equal(track.stopped, false);
		assert.equal(video.srcObject, stream);
	});
});

describe('decoder fallback', () => {
	const video = {} as HTMLVideoElement;

	it('switches to the fallback after consecutive failures of the first decoder', async () => {
		let loads = 0;
		const decode = withFallback(
			async () => { throw new Error('service unavailable'); },
			async () => { loads++; return async () => 'QR-TEXT'; },
			3,
		);
		assert.equal(await decode(video), null);
		assert.equal(await decode(video), null);
		assert.equal(await decode(video), 'QR-TEXT');
		assert.equal(await decode(video), 'QR-TEXT');
		assert.equal(loads, 1);
	});

	it('a successful read resets the failure count and the first decoder stays in use', async () => {
		let calls = 0;
		const decode = withFallback(
			async () => { calls++; if (calls % 3 !== 0) throw new Error('flaky'); return 'NATIVE'; },
			async () => async () => 'FALLBACK',
			3,
		);
		const reads = [];
		for (let i = 0; i < 6; i++) reads.push(await decode(video));
		assert.deepEqual(reads, [null, null, 'NATIVE', null, null, 'NATIVE']);
	});
});

describe('audio feedback', () => {
	function fakeAudio(state: string) {
		const created: { state: string; resumed: number } = { state, resumed: 0 };
		class FakeAudioContext {
			currentTime = 0;
			destination = {};
			get state() { return created.state; }
			async resume() { created.resumed++; created.state = 'running'; }
			createOscillator() { return { type: '', frequency: { value: 0 }, connect: (n: unknown) => n, start() {}, stop() {} }; }
			createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n: unknown) => n }; }
		}
		stub('AudioContext', FakeAudioContext);
		return created;
	}

	it('resumes an interrupted or suspended context before playing a tone', () => {
		for (const state of ['interrupted', 'suspended']) {
			const audio = fakeAudio('running');
			const feedback = createFeedback();
			feedback.unlock();
			audio.state = state;
			feedback.play('ok');
			assert.equal(audio.resumed, 1, state);
		}
	});

	it('does not resume a running context', () => {
		const audio = fakeAudio('running');
		const feedback = createFeedback();
		feedback.unlock();
		feedback.play('ok');
		assert.equal(audio.resumed, 0);
	});

	it('resume() brings the context back when the page becomes visible again', () => {
		const audio = fakeAudio('running');
		const feedback = createFeedback();
		feedback.unlock();
		audio.state = 'interrupted';
		feedback.resume();
		assert.equal(audio.resumed, 1);
	});
});

type FakeVoice = { name: string; lang: string; localService: boolean };
const voice = (name: string, lang: string, localService: boolean) => ({ name, lang, localService }) as FakeVoice as unknown as SpeechSynthesisVoice;

describe('voice choice', () => {
	const voices = [voice('Net MX', 'es-MX', false), voice('Local US', 'es-US', true), voice('Local ES', 'es-ES', true), voice('English', 'en-US', true)];

	it('prefers the language order online, as before', () => {
		assert.equal(pickVoice(voices)?.name, 'Net MX');
		assert.equal(pickVoice([voice('Local MX', 'es-MX', true), voice('Net MX', 'es-MX', false)])?.name, 'Local MX');
	});

	it('prefers an on-device voice when the phone is offline', () => {
		assert.equal(pickVoice(voices, false)?.name, 'Local US');
	});

	it('returns null without a Spanish voice', () => {
		assert.equal(pickVoice([voice('English', 'en-US', true)]), null);
	});
});

describe('voice speaking', () => {
	class FakeUtterance {
		text: string;
		voice: unknown = null;
		lang = '';
		rate = 1;
		volume = 1;
		onend: (() => void) | null = null;
		onerror: ((event: { error: string }) => void) | null = null;
		constructor(text: string) { this.text = text; }
	}

	function fakeSynth(initial: SpeechSynthesisVoice[] = []) {
		const synth = {
			voices: initial,
			speaking: false,
			pending: false,
			spoken: [] as FakeUtterance[],
			cancels: 0,
			getVoices() { return this.voices; },
			speak(utterance: FakeUtterance) { this.spoken.push(utterance); this.speaking = true; },
			cancel() { this.cancels++; },
			addEventListener() {},
		};
		stub('speechSynthesis', synth);
		stub('SpeechSynthesisUtterance', FakeUtterance);
		return synth;
	}

	it('speaks at once when nothing is speaking', () => {
		const synth = fakeSynth();
		createVoice().speak('Hola');
		assert.deepEqual(synth.spoken.map((u) => u.text), ['Hola']);
	});

	it('waits a moment after cancelling a sentence that is still speaking', () => {
		mock.timers.enable({ apis: ['setTimeout'] });
		const synth = fakeSynth();
		const v = createVoice();
		v.speak('Primera');
		v.speak('Segunda');
		assert.equal(synth.cancels >= 2, true);
		assert.deepEqual(synth.spoken.map((u) => u.text), ['Primera'], 'the second waits');
		mock.timers.tick(100);
		assert.deepEqual(synth.spoken.map((u) => u.text), ['Primera', 'Segunda']);
	});

	it('cancel() drops a sentence that is still waiting', () => {
		mock.timers.enable({ apis: ['setTimeout'] });
		const synth = fakeSynth();
		const v = createVoice();
		v.speak('Primera');
		v.speak('Segunda');
		v.cancel();
		mock.timers.tick(200);
		assert.deepEqual(synth.spoken.map((u) => u.text), ['Primera']);
	});

	it('an old sentence ending does not disarm the watchdog of the new one', () => {
		mock.timers.enable({ apis: ['setTimeout'] });
		const synth = fakeSynth();
		const v = createVoice();
		v.speak('Primera');
		v.speak('Segunda');
		mock.timers.tick(100);
		synth.spoken[0].onend?.();
		const before = synth.cancels;
		mock.timers.tick(12_000);
		assert.equal(synth.cancels, before + 1, 'the watchdog of the second sentence still fired');
	});

	it('retries once with an on-device voice when the voice fails, but not after a cancel', () => {
		mock.timers.enable({ apis: ['setTimeout'] });
		const synth = fakeSynth([voice('Net MX', 'es-MX', false), voice('Local US', 'es-US', true)]);
		createVoice().speak('Hola');
		assert.equal((synth.spoken[0].voice as FakeVoice).name, 'Net MX');
		synth.spoken[0].onerror?.({ error: 'canceled' });
		assert.equal(synth.spoken.length, 1);
		synth.spoken[0].onerror?.({ error: 'network' });
		assert.equal(synth.spoken.length, 2);
		assert.equal((synth.spoken[1].voice as FakeVoice).name, 'Local US');
		synth.spoken[1].onerror?.({ error: 'network' });
		assert.equal(synth.spoken.length, 2, 'only one retry');
	});

	it('reads the voice list again when asked, so late-loading voices are found', () => {
		const synth = fakeSynth();
		const v = createVoice();
		assert.equal(v.chosen(), null);
		synth.voices = [voice('Local MX', 'es-MX', true)];
		assert.deepEqual(v.chosen(), { name: 'Local MX', lang: 'es-MX' });
	});
});
