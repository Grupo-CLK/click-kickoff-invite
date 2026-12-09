import type { ScanResponse } from '../check-in-types.ts';

const TIMEOUT_MS = 8000;
const ENDPOINT = '/admin/check-in/action';

export type ActionFailure = 'unconfirmed' | 'session' | 'request';
export type ActionResult = { response: ScanResponse; failure: null } | { response: ScanResponse; failure: ActionFailure };

function failureCard(title: string, detail: string, tone: ScanResponse['tone']): ScanResponse {
	return { outcome: 'malformed', tone, title, detail, notes: [], speech: null, canUndo: false, person: null, party: [], canRegisterParty: false };
}

export const FAILURES: Record<ActionFailure, ScanResponse> = {
	unconfirmed: failureCard(
		'No se pudo confirmar',
		'Vuelve a escanear el código. Si dice «Ya registrado hace unos segundos», déjala pasar.',
		'warn',
	),
	session: failureCard('Tu sesión terminó', 'Abre el inicio de sesión en otra pestaña, entra y vuelve a escanear.', 'bad'),
	request: failureCard('Solicitud incompleta', 'Recarga la página e inténtalo de nuevo.', 'bad'),
};

/** Unconfirmed answers in a row after which the card stops asking for a rescan and sends staff to the printed list. */
export const STALLED_AFTER = 3;

const STALLED = failureCard(
	'Sin respuesta del servidor',
	'Van varios intentos sin respuesta. Revisa la conexión del teléfono; mientras vuelve, usa la lista impresa.',
	'bad',
);

/** The card for an unconfirmed answer: a one-off asks for a rescan, a run of them points to the fallback. */
export function unconfirmedCard(inARow: number): ScanResponse {
	return inARow >= STALLED_AFTER ? STALLED : FAILURES.unconfirmed;
}

const TONES = ['ok', 'warn', 'bad', 'neutral'];

/** True when a parsed JSON value has every field the result card reads. */
export function isScanResponse(value: unknown): value is ScanResponse {
	if (typeof value !== 'object' || value === null) return false;
	const reply = value as Record<string, unknown>;
	return (
		typeof reply.outcome === 'string' &&
		typeof reply.tone === 'string' &&
		TONES.includes(reply.tone) &&
		typeof reply.title === 'string' &&
		(reply.detail === null || typeof reply.detail === 'string') &&
		Array.isArray(reply.notes) &&
		Array.isArray(reply.party) &&
		typeof reply.canUndo === 'boolean' &&
		typeof reply.canRegisterParty === 'boolean' &&
		(reply.person === null || (typeof reply.person === 'object' && reply.person !== undefined))
	);
}

/** One POST with a timeout. After a timeout the write may have happened, so the copy never says it did not. */
export async function postAction(form: FormData): Promise<ActionResult> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		const reply = await fetch(ENDPOINT, { method: 'POST', body: form, credentials: 'same-origin', signal: controller.signal });
		if (reply.status === 403) return { response: FAILURES.session, failure: 'session' };
		if (reply.status === 400) return { response: FAILURES.request, failure: 'request' };
		if (!reply.ok) return { response: FAILURES.unconfirmed, failure: 'unconfirmed' };
		const body: unknown = await reply.json();
		if (!isScanResponse(body)) return { response: FAILURES.unconfirmed, failure: 'unconfirmed' };
		return { response: body, failure: null };
	} catch {
		return { response: FAILURES.unconfirmed, failure: 'unconfirmed' };
	} finally {
		clearTimeout(timer);
	}
}
