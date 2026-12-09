import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { SESSION_COOKIE, signOut } from '../../features/admin-auth/admin-sessions.ts';
import { SESSION_COOKIE_BASE } from '../../features/http/session-cookie.ts';
import { requireAdminUser } from '../../features/admin-panel/form-fields.ts';

export const prerender = false;

export const POST: APIRoute = async ({ cookies, locals, redirect }) => {
	await signOut(env.DB, cookies.get(SESSION_COOKIE)?.value, requireAdminUser(locals));
	cookies.delete(SESSION_COOKIE, SESSION_COOKIE_BASE);
	return redirect('/admin/login?signed_out=1', 303);
};
