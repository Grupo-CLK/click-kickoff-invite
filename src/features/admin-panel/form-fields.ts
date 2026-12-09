export type FormOutcome<Done extends string> =
	| { ok: true; done: Done }
	| { ok: false; status: 400 | 404 | 409; message: string };

export function textField(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value.trim() : '';
}

/** A whole number written only with digits, at least `min`; otherwise null. */
export function wholeNumberField(form: FormData, name: string, min: number): number | null {
	const value = textField(form, name);
	if (!/^\d{1,6}$/.test(value)) return null;
	const number = Number(value);
	return number >= min ? number : null;
}

export function invalid(message: string): FormOutcome<never> {
	return { ok: false, status: 400, message };
}

export function conflict(message: string): FormOutcome<never> {
	return { ok: false, status: 409, message };
}

export function notFound(message: string): FormOutcome<never> {
	return { ok: false, status: 404, message };
}

/** The signed-in admin's username set by the middleware; refuses to act without it. */
export function requireAdminUser(locals: { adminUser?: string }): string {
	if (!locals.adminUser) throw new Error('Admin identity missing: the admin middleware did not run');
	return locals.adminUser;
}

/** The notice for a `?done=` value, only when it is one of the notices' own keys. */
export function noticeFor(notices: Record<string, string>, done: string | null | undefined): string | null {
	return done && Object.hasOwn(notices, done) ? notices[done] : null;
}

/** The request body as a form, or null when it is not one (wrong content type or a broken body). */
export async function readForm(request: Request): Promise<FormData | null> {
	try {
		return await request.formData();
	} catch {
		return null;
	}
}
