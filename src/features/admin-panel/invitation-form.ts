import { checkIn, undoCheckIn } from '../check-in/check-in-repository.ts';
import {
	isInvitationStatus,
	resetEnvelopeOpens,
	setInvitationStatus,
	setMaxCompanions,
} from '../invitations/invitation-repository.ts';
import { assignInvitationToTable, unassignInvitation } from '../seating/seating-repository.ts';
import { conflict, invalid, notFound, textField, wholeNumberField, type FormOutcome } from './form-fields.ts';

export type InvitationIntent = 'status' | 'max_companions' | 'seat' | 'unseat' | 'reset_opens' | 'check_in' | 'undo_check_in';

export const INVITATION_NOTICES: Record<InvitationIntent, string> = {
	status: 'Se guardó el estado.',
	max_companions: 'Se guardó el máximo de acompañantes.',
	seat: 'El grupo quedó sentado en la mesa.',
	unseat: 'Se quitó al grupo de su mesa.',
	reset_opens: 'Las aperturas del sobre se reiniciaron.',
	check_in: 'Se registró la llegada.',
	undo_check_in: 'Se deshizo la llegada.',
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

const NO_PERSON = notFound('No se encontró a esa persona.');

/** One outcome per arrival refusal; a new refusal outcome fails type checking until it is mapped here. */
const CHECK_IN_FAILURES: Record<'already' | 'not_attending' | 'unknown' | 'malformed', FormOutcome<never>> = {
	already: conflict('Esa persona ya tiene su llegada registrada.'),
	not_attending: conflict('Solo se puede registrar la llegada de una invitación con «Asistirá».'),
	unknown: NO_PERSON,
	malformed: NO_PERSON,
};

/** One outcome per undo refusal; a new refusal outcome fails type checking until it is mapped here. */
const UNDO_CHECK_IN_FAILURES: Record<'not_checked_in' | 'unknown', FormOutcome<never>> = {
	not_checked_in: conflict('Esa persona no tiene llegada registrada.'),
	unknown: NO_PERSON,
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
		case 'check_in': {
			const attendeeId = wholeNumberField(form, 'attendee_id', 1);
			if (attendeeId === null) return invalid('Elige a una persona.');
			const result = await checkIn(db, { attendeeId, invitationId }, actor, 'admin');
			return result.outcome === 'admitted' ? { ok: true, done: 'check_in' } : CHECK_IN_FAILURES[result.outcome];
		}
		case 'undo_check_in': {
			const attendeeId = wholeNumberField(form, 'attendee_id', 1);
			if (attendeeId === null) return invalid('Elige a una persona.');
			const result = await undoCheckIn(db, attendeeId, invitationId, actor);
			return result.outcome === 'undone' ? { ok: true, done: 'undo_check_in' } : UNDO_CHECK_IN_FAILURES[result.outcome];
		}
		default:
			return invalid('Acción desconocida.');
	}
}
