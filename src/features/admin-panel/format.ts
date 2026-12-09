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

const time = new Intl.DateTimeFormat('es-MX', {
	timeZone: 'America/Mexico_City',
	hour: 'numeric',
	minute: '2-digit',
});

/** Mexico City clock time for an ISO timestamp stored by D1. */
export function formatTime(iso: string): string {
	return time.format(new Date(iso));
}

/** "1 invitación" / "12 invitaciones". */
export function plural(count: number, one: string, many: string): string {
	return `${count} ${count === 1 ? one : many}`;
}
