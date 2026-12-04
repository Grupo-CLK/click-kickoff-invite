import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

// Rendered on demand: it needs the request-time D1 binding.
export const prerender = false;

export const GET: APIRoute = async () => {
	try {
		const result = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
		return Response.json({ status: 'ok', db: result?.ok === 1 });
	} catch {
		return Response.json({ status: 'error', db: false }, { status: 503 });
	}
};
