import { COMPANION_NAME_MAX, COMPANION_NAME_MIN, type GuestInvitation, parseAttendeeId } from './guest-repository.ts';
import { addCompanion, endViewSession, hasValidViewSession, openEnvelope, removeCompanion, respondToInvitation } from './guest-repository.ts';
import type { GuestStep } from './guest-screens.ts';

export type GuestFormOutcome =
	| { ok: true; step: GuestStep | null; sessionToken?: string; clearSession?: true }
	| { ok: false; status: 400 | 403 | 404 | 409; message: string };

const GUEST_INTENTS = ['open', 'rsvp_yes', 'rsvp_no', 'add_companion', 'remove_companion', 'skip_companions', 'end_session'] as const;
type GuestIntent = (typeof GUEST_INTENTS)[number];

/**
 * The posted form, or null when the body is not a form. The link is public,
 * so a malformed request is answered with 400, not a 500.
 */
export async function readGuestForm(request: Request): Promise<FormData | null> {
	try {
		return await request.formData();
	} catch {
		return null;
	}
}

/** Query string of the redirect that shows `step`; the pass needs none. */
export function stepQuery(step: GuestStep | null): string {
	return step === null ? '' : `?step=${step}`;
}

function refuse(status: 400 | 403 | 404 | 409, message: string): GuestFormOutcome {
	return { ok: false, status, message };
}

function textField(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function intentOf(form: FormData): GuestIntent | null {
	const value = form.get('intent');
	return typeof value === 'string' && (GUEST_INTENTS as readonly string[]).includes(value) ? (value as GuestIntent) : null;
}

/**
 * Applies one guest action. Opening the envelope is the only action that works
 * without a view session (it starts one); answering and editing companions
 * need the session, and a request without a valid one is refused with 403.
 */
export async function handleGuestForm(
	db: D1Database,
	invitation: GuestInvitation,
	sessionToken: string | undefined,
	form: FormData | null,
	userAgent: string | null,
): Promise<GuestFormOutcome> {
	if (form === null) return refuse(400, 'No pudimos leer tu solicitud. Intenta de nuevo.');
	const intent = intentOf(form);
	if (intent === null) return refuse(400, 'No reconocemos esa acción.');

	// Leaving needs no session: it ends the one presented and always clears the cookie.
	if (intent === 'end_session') {
		await endViewSession(db, invitation.id, sessionToken);
		return { ok: true, step: null, clearSession: true };
	}

	const hasSession = await hasValidViewSession(db, invitation.id, sessionToken);

	if (intent === 'open') {
		// The pass needs no open and a live session already counted its open.
		if (invitation.status === 'attending' || hasSession) return { ok: true, step: null };
		const opened = await openEnvelope(db, invitation.id, userAgent);
		if (opened.ok) return { ok: true, step: 'intro', sessionToken: opened.sessionToken };
		if (opened.reason === 'already_attending') return { ok: true, step: null };
		if (opened.reason === 'not_found') return refuse(404, 'No encontramos tu invitación.');
		return refuse(409, 'Ya usaste todas las aperturas de tu invitación.');
	}

	if (!hasSession) return refuse(403, 'Abre tu expediente primero para continuar.');

	if (intent === 'rsvp_yes' || intent === 'rsvp_no') {
		const answered = await respondToInvitation(db, invitation.id, intent === 'rsvp_yes' ? 'attending' : 'declined');
		if (!answered.ok) {
			return answered.reason === 'standby'
				? refuse(409, 'Tu lugar está en espera. Te avisaremos por correo.')
				: refuse(404, 'No encontramos tu invitación.');
		}
		if (intent === 'rsvp_no') return { ok: true, step: 'declined' };
		return { ok: true, step: invitation.maxCompanions > 0 ? 'companions' : null };
	}

	if (intent === 'skip_companions') return { ok: true, step: null };

	if (intent === 'add_companion') {
		const added = await addCompanion(db, invitation.id, textField(form, 'full_name'));
		if (added.ok) return { ok: true, step: 'companions' };
		switch (added.reason) {
			case 'invalid_name':
				return refuse(400, `Escribe el nombre completo de tu acompañante (de ${COMPANION_NAME_MIN} a ${COMPANION_NAME_MAX} caracteres).`);
			case 'max_reached':
				return refuse(409, 'Ya agregaste el máximo de acompañantes de tu invitación.');
			case 'table_full':
				return refuse(409, 'Tu mesa no tiene lugar para otro acompañante. Escríbele al equipo de Click.');
			case 'not_attending':
				return refuse(409, 'Confirma tu asistencia para agregar acompañantes.');
			default:
				return refuse(404, 'No encontramos tu invitación.');
		}
	}

	// remove_companion
	const attendeeId = parseAttendeeId(textField(form, 'attendee_id'));
	if (attendeeId === null) return refuse(400, 'Elige al acompañante que quieres quitar.');
	const removed = await removeCompanion(db, invitation.id, attendeeId);
	return removed.ok ? { ok: true, step: 'companions' } : refuse(404, 'Ese acompañante no está en tu invitación.');
}
