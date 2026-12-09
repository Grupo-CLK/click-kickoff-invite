import {
	isInvitationStatus,
	resetEnvelopeOpens,
	setInvitationStatus,
	setMaxCompanions,
} from '../invitations/invitation-repository.ts';
import { assignInvitationToTable, unassignInvitation } from '../seating/seating-repository.ts';
import { conflict, invalid, notFound, textField, wholeNumberField, type FormOutcome } from './form-fields.ts';

export type InvitationIntent = 'status' | 'max_companions' | 'seat' | 'unseat' | 'reset_opens';

export const INVITATION_NOTICES: Record<InvitationIntent, string> = {
	status: 'Se guardó el estado.',
	max_companions: 'Se guardó el máximo de acompañantes.',
	seat: 'El grupo quedó sentado en la mesa.',
	unseat: 'Se quitó al grupo de su mesa.',
	reset_opens: 'Las aperturas del sobre se reiniciaron.',
};

const MISSING = 'No se encontró la invitación.';

/** One outcome per seating refusal; a new refusal reason fails type checking until it is mapped here. */
const SEAT_FAILURES: Record<'not_found' | 'declined' | 'over_capacity', FormOutcome<never>> = {
	not_found: notFound('No se encontró la invitación o la mesa.'),
	declined: conflict('Una invitación con «No asistirá» no puede sentarse en una mesa.'),
	over_capacity: conflict('Esa mesa no tiene lugares libres para todo el grupo.'),
};

/** One outcome per unseating refusal; a new refusal reason fails type checking until it is mapped here. */
const UNSEAT_FAILURES: Record<'not_found' | 'not_seated', FormOutcome<never>> = {
	not_found: notFound(MISSING),
	not_seated: conflict('El grupo no está sentado en ninguna mesa.'),
};

export async function handleInvitationForm(
	db: D1Database,
	invitationId: number,
	form: FormData,
	actor: string,
): Promise<FormOutcome<InvitationIntent>> {
	switch (textField(form, 'intent')) {
		case 'status': {
			const status = textField(form, 'status');
			if (!isInvitationStatus(status)) return invalid('Elige un estado válido.');
			return (await setInvitationStatus(db, invitationId, status, actor)) ? { ok: true, done: 'status' } : notFound(MISSING);
		}
		case 'max_companions': {
			const max = wholeNumberField(form, 'max_companions', 0);
			if (max === null) return invalid('El máximo de acompañantes debe ser un número entero de 0 o más.');
			const result = await setMaxCompanions(db, invitationId, max, actor);
			if (result.ok) return { ok: true, done: 'max_companions' };
			return result.reason === 'not_found'
				? notFound(MISSING)
				: conflict('El invitado ya agregó más acompañantes que ese máximo.');
		}
		case 'seat': {
			const tableId = wholeNumberField(form, 'table_id', 1);
			if (tableId === null) return invalid('Elige una mesa.');
			const result = await assignInvitationToTable(db, invitationId, tableId, actor);
			return result.ok ? { ok: true, done: 'seat' } : SEAT_FAILURES[result.reason];
		}
		case 'unseat': {
			const result = await unassignInvitation(db, invitationId, actor);
			return result.ok ? { ok: true, done: 'unseat' } : UNSEAT_FAILURES[result.reason];
		}
		case 'reset_opens':
			return (await resetEnvelopeOpens(db, invitationId, actor)) ? { ok: true, done: 'reset_opens' } : notFound(MISSING);
		default:
			return invalid('Acción desconocida.');
	}
}
