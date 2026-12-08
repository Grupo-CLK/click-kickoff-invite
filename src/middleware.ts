import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { parseAdminAccounts } from './features/admin-auth/admin-accounts.ts';
import { gateAdminRequest, isAdminRequest, SIGN_IN_PATH } from './features/admin-auth/admin-guard.ts';
import { SESSION_COOKIE, sessionUser } from './features/admin-auth/admin-sessions.ts';
import { isGuestRequest } from './features/guest/guest-routes.ts';
import { ensureSchema } from './features/schema/apply-migrations.ts';
import { MIGRATIONS } from './features/schema/bundled-migrations.ts';

// Admin pages and guest links are private: never cached or indexed, and the
// guest token in the URL never leaves through the Referer header.
const PRIVATE_RESPONSE_HEADERS: Record<string, string> = {
	'Cache-Control': 'no-store',
	'Referrer-Policy': 'no-referrer',
	'X-Content-Type-Options': 'nosniff',
	'X-Frame-Options': 'DENY',
	'X-Robots-Tag': 'noindex, nofollow',
};

function withPrivateHeaders(response: Response): Response {
	for (const [name, value] of Object.entries(PRIVATE_RESPONSE_HEADERS)) response.headers.set(name, value);
	return response;
}

export const onRequest = defineMiddleware(async (context, next) => {
	if (!isAdminRequest(context.url.pathname, context.routePattern)) {
		if (!isGuestRequest(context.url.pathname, context.routePattern)) return next();
		// A prerendered guest page would be a static asset that skips the
		// schema check and the private headers: fail the build instead.
		if (context.isPrerendered) {
			throw new Error(`Guest route ${context.routePattern} must set \`export const prerender = false\``);
		}
		await ensureSchema(env.DB, MIGRATIONS);
		return withPrivateHeaders(await next());
	}

	// A prerendered admin page would be served as a static asset, never
	// reaching this guard: fail the build instead.
	if (context.isPrerendered) {
		throw new Error(`Admin route ${context.routePattern} must set \`export const prerender = false\``);
	}

	// Creates the tables on the first admin request after a deploy, so no
	// remote `wrangler d1 migrations apply` step is needed.
	await ensureSchema(env.DB, MIGRATIONS);

	const accounts = parseAdminAccounts(env.ADMINS);
	const gate = await gateAdminRequest({
		routePattern: context.routePattern,
		method: context.request.method,
		devBypass: import.meta.env.DEV && accounts.size === 0,
		resolveUser: () => sessionUser(env.DB, accounts, context.cookies.get(SESSION_COOKIE)?.value),
	});
	if (gate.kind === 'sign_in') {
		return withPrivateHeaders(new Response(null, { status: 303, headers: { Location: SIGN_IN_PATH } }));
	}
	if (gate.kind === 'forbidden') {
		return withPrivateHeaders(
			new Response('No tienes acceso. Inicia sesión y vuelve a intentarlo.', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
		);
	}

	if (gate.user) context.locals.adminUser = gate.user;
	return withPrivateHeaders(await next());
});
