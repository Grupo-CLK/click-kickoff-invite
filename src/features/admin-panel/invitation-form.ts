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
	status: 'Status updated.',
	max_companions: 'Maximum companions updated.',
	seat: 'Party seated.',
	unseat: 'Party removed from its table.',
	reset_opens: 'Envelope opens reset.',
};

const MISSING = 'Invitation not found.';

/** One outcome per seating refusal; a new refusal reason fails type checking until it is mapped here. */
const SEAT_FAILURES: Record<'not_found' | 'declined' | 'over_capacity', FormOutcome<never>> = {
	not_found: notFound('Invitation or table not found.'),
	declined: conflict('A declined invitation cannot be seated.'),
	over_capacity: conflict('That table does not have enough free seats for the whole party.'),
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
			if (!isInvitationStatus(status)) return invalid('Choose a valid status.');
			return (await setInvitationStatus(db, invitationId, status, actor)) ? { ok: true, done: 'status' } : notFound(MISSING);
		}
		case 'max_companions': {
			const max = wholeNumberField(form, 'max_companions', 0);
			if (max === null) return invalid('Maximum companions must be a whole number, 0 or more.');
			const result = await setMaxCompanions(db, invitationId, max, actor);
			if (result.ok) return { ok: true, done: 'max_companions' };
			return result.reason === 'not_found'
				? notFound(MISSING)
				: conflict('The guest already added more companions than that.');
		}
		case 'seat': {
			const tableId = wholeNumberField(form, 'table_id', 1);
			if (tableId === null) return invalid('Choose a table.');
			const result = await assignInvitationToTable(db, invitationId, tableId, actor);
			return result.ok ? { ok: true, done: 'seat' } : SEAT_FAILURES[result.reason];
		}
		case 'unseat': {
			if (await unassignInvitation(db, invitationId, actor)) return { ok: true, done: 'unseat' };
			const exists = await db.prepare('SELECT 1 AS found FROM invitations WHERE id = ?').bind(invitationId).first();
			return exists ? conflict('The party is not seated at any table.') : notFound(MISSING);
		}
		case 'reset_opens':
			return (await resetEnvelopeOpens(db, invitationId, actor)) ? { ok: true, done: 'reset_opens' } : notFound(MISSING);
		default:
			return invalid('Unknown action.');
	}
}
