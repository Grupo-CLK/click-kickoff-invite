import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { rangedAssetResponse } from '../../features/media/ranged-asset.ts';
import { TEASER } from '../../features/media/teaser.ts';

export const prerender = false;

/** The teaser video, joined from its static parts with Range support (Safari needs it to play). */
const serve: APIRoute = ({ request }) =>
	rangedAssetResponse(request, TEASER, (path) => env.ASSETS.fetch(new URL(path, request.url)));

export const GET = serve;
export const HEAD = serve;
