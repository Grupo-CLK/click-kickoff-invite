const MUTE_KEY = 'check-in:muted';
const WATCHDOG_MS = 12_000;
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

function pickVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
	const spanish = voices.filter((voice) => voice.lang.toLowerCase().startsWith('es'));
	const rank = (voice: SpeechSynthesisVoice) => {
		const index = LANGUAGE_ORDER.indexOf(voice.lang.toLowerCase().replace('_', '-'));
		return (index === -1 ? LANGUAGE_ORDER.length : index) * 2 + (voice.localService ? 0 : 1);
	};
	return [...spanish].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

export function createVoice(): Voice {
	const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
	let voice: SpeechSynthesisVoice | null = null;
	let muted = false;
	let watchdog: ReturnType<typeof setTimeout> | undefined;

	try {
		muted = localStorage.getItem(MUTE_KEY) === '1';
	} catch {
		// Storage can be blocked; the default is voice on.
	}

	function refresh(): void {
		voice = synth ? pickVoice(synth.getVoices()) : null;
	}
	refresh();
	synth?.addEventListener?.('voiceschanged', refresh);

	function cancel(): void {
		clearTimeout(watchdog);
		synth?.cancel();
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
			cancel();
			const utterance = new SpeechSynthesisUtterance(text);
			if (voice) utterance.voice = voice;
			utterance.lang = voice?.lang ?? 'es-MX';
			utterance.rate = 0.95;
			// Some browsers never fire `end`; a stuck queue would silence every later welcome.
			watchdog = setTimeout(() => synth.cancel(), WATCHDOG_MS);
			utterance.onend = () => clearTimeout(watchdog);
			synth.speak(utterance);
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
		chosen: () => (voice ? { name: voice.name, lang: voice.lang } : null),
		available: () => synth !== null,
	};
}
