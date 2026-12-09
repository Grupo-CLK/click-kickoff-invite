// Pure and DOM-free, so Node can test it.

export type Dedupe = {
	/** True when the text should be sent; false while the same text is still in view. */
	accept(text: string): boolean;
	/** Lets the text through again at once (after a failure or an undo). */
	forget(text: string): void;
	size(): number;
};

/**
 * Suppresses repeat reads of one code. Every re-read inside the window restarts
 * the timer, so a pass held in front of the camera never posts twice.
 */
export function createDedupe(windowMs: number, now: () => number = Date.now): Dedupe {
	const lastSeen = new Map<string, number>();

	function prune(time: number): void {
		for (const [text, seenAt] of lastSeen) {
			if (time - seenAt >= windowMs) lastSeen.delete(text);
		}
	}

	return {
		accept(text) {
			const time = now();
			prune(time);
			const recent = lastSeen.has(text);
			lastSeen.set(text, time);
			return !recent;
		},
		forget(text) {
			lastSeen.delete(text);
		},
		size() {
			return lastSeen.size;
		},
	};
}
