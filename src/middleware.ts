import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { authorizeAdminRequest, isAdminRequest } from './features/admin-auth/admin-guard.ts';
import { ensureSchema } from './features/schema/apply-migrations.ts';
import { MIGRATIONS } from './features/schema/bundled-migrations.ts';

const ADMIN_RESPONSE_HEADERS: Record<string, string> = {
	'Cache-Control': 'no-store',
	'Referrer-Policy': 'no-referrer',
	'X-Content-Type-Options': 'nosniff',
	'X-Frame-Options': 'DENY',
	'X-Robots-Tag': 'noindex, nofollow',
};

export const onRequest = defineMiddleware(async (context, next) => {
	if (!isAdminRequest(context.url.pathname, context.routePattern)) return next();

	// A prerendered admin page would be served as a static asset, never
	// reaching this guard: fail the build instead.
	if (context.isPrerendered) {
		throw new Error(`Admin route ${context.routePattern} must set \`export const prerender = false\``);
	}

	// Creates the tables on the first admin request after a deploy, so no
	// remote `wrangler d1 migrations apply` step is needed.
	await ensureSchema(env.DB, MIGRATIONS);

	const identity = await authorizeAdminRequest(
		context.request,
		{ teamDomain: env.CF_ACCESS_TEAM_DOMAIN ?? '', audience: env.CF_ACCESS_AUD ?? '' },
		{ allowDevIdentity: import.meta.env.DEV },
	);
	if (!identity) {
		return new Response('Forbidden', {
			status: 403,
			headers: { ...ADMIN_RESPONSE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
		});
	}

	context.locals.adminEmail = identity.email;
	const response = await next();
	for (const [name, value] of Object.entries(ADMIN_RESPONSE_HEADERS)) response.headers.set(name, value);
	return response;
});
