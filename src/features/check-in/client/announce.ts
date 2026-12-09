import type { ScanResponse } from '../check-in-types.ts';

export type Announcement = { channel: 'status' | 'alert'; text: string };

/**
 * The one line a screen reader hears for an answer: the title, then the name,
 * then the table line when there is one. A refusal (tone bad) goes to the alert
 * region so it interrupts; everything else waits its turn.
 */
export function announcementFor(response: ScanResponse): Announcement {
	const parts = [response.title, response.person?.fullName ?? null, response.person?.tableLine ?? null]
		.map((part) => (part ?? '').trim().replace(/\.+$/, ''))
		.filter((part) => part !== '');
	return { channel: response.tone === 'bad' ? 'alert' : 'status', text: parts.map((part) => `${part}.`).join(' ') };
}
