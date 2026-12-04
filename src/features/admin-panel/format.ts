import type { InvitationStatus } from '../invitations/invitation-repository.ts';

export const STATUS_LABELS: Record<InvitationStatus, string> = {
	pending: 'Pending',
	attending: 'Attending',
	declined: 'Declined',
	standby: 'Standby',
};

const dateTime = new Intl.DateTimeFormat('en-US', {
	timeZone: 'America/Mexico_City',
	dateStyle: 'medium',
	timeStyle: 'short',
});

/** Mexico City time for an ISO timestamp stored by D1, or a dash when empty. */
export function formatDateTime(iso: string | null): string {
	return iso ? dateTime.format(new Date(iso)) : '—';
}
