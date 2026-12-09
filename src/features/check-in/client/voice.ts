const MUTE_KEY = 'check-in:muted';
const WATCHDOG_MS = 12_000;
// Utterances queued right after cancel() can lose events on Safari and Chrome.
const AFTER_CANCEL_MS = 80;
const SILENT_ERRORS = ['canceled', 'interrupted'];
const LANGUAGE_ORDER = ['es-mx', 'es-us'];

export type Voice = {
	/** Must run inside a tap: iPhones allow speech only after a gesture. */
	unlock(): void;
	speak(text: string): void;
	cancel(): void;
	isMuted(): boolean;
	setMuted(muted: boolean): void;
	/** The voice that would be used, or null when the phone has no Spanish voice. */
	chosen(): { name: string; lang: string } | null;
	available(): boolean;
};

/**
 * The Spanish voice to use. Online: es-MX, then es-US, then any es-*, an
 * on-device voice first within each. Offline: any on-device voice first, because
 * a network voice cannot speak without a connection.
 */
export function pickVoice(voices: SpeechSynthesisVoice[], online = true): SpeechSynthesisVoice | null {
	const spanish = voices.filter((voice) => voice.lang.toLowerCase().startsWith('es'));
	const rank = (voice: SpeechSynthesisVoice) => {
		const index = LANGUAGE_ORDER.indexOf(voice.lang.toLowerCase().replace('_', '-'));
		const language = index === -1 ? LANGUAGE_ORDER.length : index;
		const local = voice.localService ? 0 : 1;
		return online ? language * 2 + local : local * (LANGUAGE_ORDER.length + 1) + language;
	};
	return [...spanish].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

export function createVoice(): Voice {
	const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
	let voice: SpeechSynthesisVoice | null = null;
	let muted = false;
	let watchdog: ReturnType<typeof setTimeout> | undefined;
	let waiting: ReturnType<typeof setTimeout> | undefined;

	try {
		muted = localStorage.getItem(MUTE_KEY) === '1';
	} catch {
		// Storage can be blocked; the default is voice on.
	}

	function refresh(): void {
		voice = synth ? pickVoice(synth.getVoices(), navigator.onLine !== false) : null;
	}
	refresh();
	synth?.addEventListener?.('voiceschanged', refresh);

	function cancel(): void {
		clearTimeout(waiting);
		clearTimeout(watchdog);
		synth?.cancel();
	}

	function say(text: string, chosenVoice: SpeechSynthesisVoice | null, mayRetry: boolean): void {
		if (!synth) return;
		const utterance = new SpeechSynthesisUtterance(text);
		if (chosenVoice) utterance.voice = chosenVoice;
		utterance.lang = chosenVoice?.lang ?? 'es-MX';
		utterance.rate = 0.95;
		// Some browsers never fire `end`; a stuck queue would silence every later welcome.
		const own = setTimeout(() => synth.cancel(), WATCHDOG_MS);
		watchdog = own;
		utterance.onend = () => clearTimeout(own);
		utterance.onerror = (event) => {
			clearTimeout(own);
			if (!mayRetry || SILENT_ERRORS.includes(event.error)) return;
			// A voice that failed (often a network voice) gets one more try with an on-device voice.
			say(text, pickVoice(synth.getVoices(), false), false);
		};
		synth.speak(utterance);
	}

	return {
		unlock() {
			if (!synth) return;
			const silent = new SpeechSynthesisUtterance(' ');
			silent.volume = 0;
			synth.speak(silent);
		},
		speak(text) {
			if (!synth || muted) return;
			refresh();
			const busy = synth.speaking || synth.pending;
			cancel();
			if (busy) waiting = setTimeout(() => say(text, voice, true), AFTER_CANCEL_MS);
			else say(text, voice, true);
		},
		cancel,
		isMuted: () => muted,
		setMuted(value) {
			muted = value;
			if (value) cancel();
			try {
				localStorage.setItem(MUTE_KEY, value ? '1' : '0');
			} catch {
				// The choice still holds for this page.
			}
		},
		chosen() {
			refresh();
			return voice ? { name: voice.name, lang: voice.lang } : null;
		},
		available: () => synth !== null,
	};
}
