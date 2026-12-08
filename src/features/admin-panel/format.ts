import type { InvitationStatus } from '../invitations/invitation-repository.ts';

export const STATUS_LABELS: Record<InvitationStatus, string> = {
	pending: 'Pendiente',
	attending: 'Asistirá',
	declined: 'No asistirá',
	standby: 'En espera',
};

const dateTime = new Intl.DateTimeFormat('es-MX', {
	timeZone: 'America/Mexico_City',
	dateStyle: 'medium',
	timeStyle: 'short',
});

/** Mexico City time for an ISO timestamp stored by D1, or a dash when empty. */
export function formatDateTime(iso: string | null): string {
	return iso ? dateTime.format(new Date(iso)) : '—';
}

/** "1 invitación" / "12 invitaciones". */
export function plural(count: number, one: string, many: string): string {
	return `${count} ${count === 1 ? one : many}`;
}
