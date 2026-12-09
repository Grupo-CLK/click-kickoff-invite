import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { handleCheckInForm } from '../../../features/admin-panel/check-in-form.ts';
import { readForm, requireAdminUser } from '../../../features/admin-panel/form-fields.ts';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
	const form = await readForm(request);
	if (form === null) return Response.json({ error: 'Solicitud incompleta.' }, { status: 400 });
	const { body, status } = await handleCheckInForm(env.DB, form, requireAdminUser(locals));
	return Response.json(body, { status });
};
