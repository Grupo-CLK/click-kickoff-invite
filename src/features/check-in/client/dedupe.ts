// Pure and DOM-free, so Node can test it.

export type Dedupe = {
	/** True when the text should be sent; false while the same text is still in view. */
	accept(text: string): boolean;
	/** Lets the text through again at once. */
	forget(text: string): void;
	/**
	 * Lets the text through again once it has not been read for `awayMs`. Use it
	 * after a failure or an undo: a pass still held in view stays blocked, and a
	 * pass pulled away and shown again counts as a new scan.
	 */
	forgetWhenAway(text: string, awayMs: number): void;
	size(): number;
};

/**
 * Suppresses repeat reads of one code. Every re-read inside the window restarts
 * the timer, so a pass held in front of the camera never posts twice.
 */
export function createDedupe(windowMs: number, now: () => number = Date.now): Dedupe {
	const lastSeen = new Map<string, number>();
	const awayAfter = new Map<string, number>();

	function prune(time: number): void {
		for (const [text, seenAt] of lastSeen) {
			if (time - seenAt >= windowMs) {
				lastSeen.delete(text);
				awayAfter.delete(text);
			}
		}
	}

	return {
		accept(text) {
			const time = now();
			prune(time);
			const away = awayAfter.get(text);
			const previous = lastSeen.get(text);
			if (away !== undefined && previous !== undefined && time - previous >= away) {
				lastSeen.delete(text);
				awayAfter.delete(text);
			}
			const recent = lastSeen.has(text);
			lastSeen.set(text, time);
			return !recent;
		},
		forget(text) {
			lastSeen.delete(text);
			awayAfter.delete(text);
		},
		forgetWhenAway(text, awayMs) {
			lastSeen.set(text, now());
			awayAfter.set(text, awayMs);
		},
		size() {
			return lastSeen.size;
		},
	};
}
