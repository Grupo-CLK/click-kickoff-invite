import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { qrDownloadResponse } from '../../../features/guest/qr-download.ts';

export const prerender = false;

/** `GET /i/<token>/qr?pass=<attendeeId>`: the QR of that person as an SVG file. */
export const GET: APIRoute = ({ params, url }) => qrDownloadResponse(env.DB, params.token, url.searchParams.get('pass'));
