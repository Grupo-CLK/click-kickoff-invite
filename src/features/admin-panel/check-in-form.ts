import { checkIn, undoCheckIn } from '../check-in/check-in-repository.ts';
import type { ScanResponse } from '../check-in/check-in-types.ts';
import { scanResponseFor, undoResponseFor } from './check-in-copy.ts';
import { textField, wholeNumberField } from './form-fields.ts';

const MAX_CODE_LENGTH = 64;

export type CheckInAnswer = { status: 200; body: ScanResponse } | { status: 400; body: { error: string } };

const INCOMPLETE: CheckInAnswer = { status: 400, body: { error: 'Solicitud incompleta.' } };

/**
 * One scan or one undo from the door screen. A refusal that is a normal door
 * outcome (not attending, already arrived, unknown code) is still a 200 with
 * its card; only a malformed request is a 400.
 */
export async function handleCheckInForm(db: D1Database, form: FormData, actor: string): Promise<CheckInAnswer> {
	const intent = textField(form, 'intent');
	const code = textField(form, 'code');
	const hasPair = textField(form, 'attendee_id') !== '' || textField(form, 'invitation_id') !== '';
	const attendeeId = wholeNumberField(form, 'attendee_id', 1);
	const invitationId = wholeNumberField(form, 'invitation_id', 1);
	if (hasPair && (attendeeId === null || invitationId === null)) return INCOMPLETE;

	if (intent === 'check_in') {
		if (code !== '' && hasPair) return INCOMPLETE;
		if (code.length > MAX_CODE_LENGTH) return INCOMPLETE;
		if (code !== '') return { status: 200, body: scanResponseFor(await checkIn(db, { code }, actor, 'scanner')) };
		if (attendeeId !== null && invitationId !== null) {
			return { status: 200, body: scanResponseFor(await checkIn(db, { attendeeId, invitationId }, actor, 'scanner')) };
		}
		return INCOMPLETE;
	}
	if (intent === 'undo' && attendeeId !== null && invitationId !== null) {
		return { status: 200, body: undoResponseFor(await undoCheckIn(db, attendeeId, invitationId, actor)) };
	}
	return INCOMPLETE;
}
