import type { ScanResponse } from '../check-in-types.ts';

const TIMEOUT_MS = 8000;
const ENDPOINT = '/admin/check-in/action';

export type ActionFailure = 'unconfirmed' | 'session' | 'request';
export type ActionResult = { response: ScanResponse; failure: null } | { response: ScanResponse; failure: ActionFailure };

function failureCard(title: string, detail: string, tone: ScanResponse['tone']): ScanResponse {
	return { outcome: 'malformed', tone, title, detail, notes: [], speech: null, canUndo: false, person: null, party: [], canRegisterParty: false };
}

const FAILURES: Record<ActionFailure, ScanResponse> = {
	unconfirmed: failureCard(
		'No se pudo confirmar',
		'Vuelve a escanear el código. Si dice «Ya registrado hace unos segundos», déjala pasar.',
		'warn',
	),
	session: failureCard('Tu sesión terminó', 'Abre el inicio de sesión en otra pestaña, entra y vuelve a escanear.', 'bad'),
	request: failureCard('Solicitud incompleta', 'Recarga la página e inténtalo de nuevo.', 'bad'),
};

/** One POST with a timeout. After a timeout the write may have happened, so the copy never says it did not. */
export async function postAction(form: FormData): Promise<ActionResult> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		const reply = await fetch(ENDPOINT, { method: 'POST', body: form, credentials: 'same-origin', signal: controller.signal });
		if (reply.status === 403) return { response: FAILURES.session, failure: 'session' };
		if (reply.status === 400) return { response: FAILURES.request, failure: 'request' };
		if (!reply.ok) return { response: FAILURES.unconfirmed, failure: 'unconfirmed' };
		return { response: (await reply.json()) as ScanResponse, failure: null };
	} catch {
		return { response: FAILURES.unconfirmed, failure: 'unconfirmed' };
	} finally {
		clearTimeout(timer);
	}
}
