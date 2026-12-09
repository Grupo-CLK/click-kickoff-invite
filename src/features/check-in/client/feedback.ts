import type { ScanTone } from '../check-in-types.ts';

type Beep = { hz: number; ms: number; type?: OscillatorType; after?: number };

const TONES: Record<ScanTone, Beep[]> = {
	ok: [{ hz: 880, ms: 120, after: 0 }, { hz: 1175, ms: 160 }],
	warn: [{ hz: 440, ms: 120, after: 80 }, { hz: 440, ms: 120 }],
	bad: [{ hz: 220, ms: 350, type: 'sawtooth' }],
	neutral: [{ hz: 660, ms: 100 }],
};
const VIBRATION: Record<ScanTone, number | number[]> = { ok: 80, warn: [60, 60, 60], bad: 300, neutral: 40 };
const ATTACK_SECONDS = 0.01;

export type Feedback = {
	/** Creates or resumes the audio context; call it inside the start tap. */
	unlock(): void;
	/** Resumes a context the system suspended or interrupted (a lock, a call); call it when the page is visible again. */
	resume(): void;
	play(tone: ScanTone): void;
};

export function createFeedback(): Feedback {
	let context: AudioContext | null = null;

	function beep(ctx: AudioContext, start: number, { hz, ms, type = 'sine' }: Beep): number {
		const oscillator = ctx.createOscillator();
		const gain = ctx.createGain();
		const seconds = ms / 1000;
		oscillator.type = type;
		oscillator.frequency.value = hz;
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.exponentialRampToValueAtTime(0.4, start + ATTACK_SECONDS);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
		oscillator.connect(gain).connect(ctx.destination);
		oscillator.start(start);
		oscillator.stop(start + seconds + 0.02);
		return start + seconds;
	}

	// Safari reports 'interrupted' after a lock or a call, which is not 'suspended'.
	function resume(): void {
		try {
			if (context && (context.state as string) !== 'running') void context.resume().catch(() => {});
		} catch {
			// The tones stay silent; the card is the primary signal.
		}
	}

	return {
		unlock() {
			try {
				context ??= new AudioContext();
				resume();
			} catch {
				context = null;
			}
		},
		resume,
		play(tone) {
			try {
				if (context) {
					resume();
					let at = context.currentTime;
					for (const part of TONES[tone]) at = beep(context, at, part) + (part.after ?? 0) / 1000;
				}
				// The return value is ignored: iPhones have no vibration.
				if ('vibrate' in navigator) navigator.vibrate(VIBRATION[tone]);
			} catch {
				// Sound is a bonus; the card is the primary signal.
			}
		},
	};
}
