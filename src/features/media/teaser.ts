import type { PartedAsset } from './ranged-asset.ts';

/**
 * The kickoff teaser the guest sees after opening the envelope: Click's
 * "TEASER 2027 MASTER v005", re-encoded for the web (1280×720 H.264 + AAC,
 * index at the start) and stored in parts by `scripts/video-parts.mjs`,
 * which prints `size`, `partSize` and `parts`.
 *
 * To replace the video: run `node scripts/video-parts.mjs <video.mp4>`, then
 * copy `size`, `partSize` and `parts` into `TEASER` below. The route answers
 * with `Cache-Control: public, max-age=3600` under a fixed URL, so a replaced
 * cut can serve stale ranges for up to an hour.
 */
export const TEASER = {
	/** Served by src/pages/media/kickoff-teaser.mp4.ts with Range support. */
	url: '/media/kickoff-teaser.mp4',
	poster: '/guest/video/kickoff-teaser-poster.webp',
	width: 1280,
	height: 720,
	contentType: 'video/mp4',
	size: 32623859,
	partSize: 4194304,
	parts: 8,
	partPath: (index: number) => `/guest/video/kickoff-teaser.${String(index).padStart(2, '0')}.bin`,
} as const satisfies PartedAsset & { url: string; poster: string; width: number; height: number };

/** The video the guest flow shows between the welcome screen and the convocatoria; `null` skips that step. */
export const GUEST_VIDEO: typeof TEASER | null = TEASER;
