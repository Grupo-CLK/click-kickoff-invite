import type { AdminAccounts } from '../admin-auth/admin-accounts.ts';
import { FAILED_SIGN_IN_WINDOW_MINUTES, signIn } from '../admin-auth/admin-sessions.ts';
import { textField } from './form-fields.ts';

export type LoginOutcome =
	| { ok: true; token: string }
	| { ok: false; status: 400 | 401 | 429 | 503; message: string };

/**
 * The posted form, or an empty one when the body is not a form. The sign-in
 * page is public, so a malformed request gets the 400 of an empty form, not a 500.
 */
export async function readLoginForm(request: Request): Promise<FormData> {
	try {
		return await request.formData();
	} catch {
		return new FormData();
	}
}

export async function handleLoginForm(
	db: D1Database,
	accounts: AdminAccounts,
	form: FormData,
	clientAddress: string,
): Promise<LoginOutcome> {
	if (accounts.size === 0) return { ok: false, status: 503, message: 'Todavía no hay cuentas de administrador configuradas.' };
	const username = textField(form, 'username');
	const password = textField(form, 'password');
	if (username === '' || password === '') return { ok: false, status: 400, message: 'Escribe tu usuario y tu contraseña.' };

	const result = await signIn(db, accounts, { username, password, clientAddress });
	if (result.ok) return result;
	return result.reason === 'too_many_attempts'
		? { ok: false, status: 429, message: `Demasiados intentos fallidos. Espera ${FAILED_SIGN_IN_WINDOW_MINUTES} minutos e inténtalo de nuevo.` }
		: { ok: false, status: 401, message: 'Usuario o contraseña incorrectos.' };
}
