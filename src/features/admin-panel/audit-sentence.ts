import { type AuditRecord, GUEST_ACTOR } from '../audit/audit-log.ts';
import { isInvitationStatus } from '../invitations/invitation-repository.ts';
import { STATUS_LABELS } from './format.ts';

export type AuditLookups = {
	tableNames?: ReadonlyMap<number, string>;
	guestNames?: ReadonlyMap<number, string>;
};

type Details = Record<string, unknown>;

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const statusLabel = (value: unknown): string | null => (isInvitationStatus(value) ? STATUS_LABELS[value] : null);

function seated(details: Details, lookups: AuditLookups): string {
	const id = count(details.seatingTableId);
	const name = id === null ? undefined : lookups.tableNames?.get(id);
	return name ? `Sentó al grupo en la mesa «${name}»` : 'Sentó al grupo en una mesa';
}

function statusChanged(details: Details): string {
	const from = statusLabel(details.from);
	const to = statusLabel(details.to);
	return from && to ? `Cambió el estado de ${from} a ${to}` : 'Cambió el estado';
}

function tableCreated(details: Details): string {
	const name = text(details.name);
	const capacity = count(details.capacity);
	if (!name) return 'Creó una mesa';
	return capacity === null ? `Creó la mesa «${name}»` : `Creó la mesa «${name}» con ${capacity} lugares`;
}

/** One entry per audit action code; the code itself stays in the database. */
const SENTENCES: Record<string, (details: Details, lookups: AuditLookups) => string> = {
	'invitation.imported': () => 'Importó la invitación',
	'invitation.status_changed': statusChanged,
	'invitation.max_companions_changed': (details) => {
		const max = count(details.maxCompanions);
		return max === null ? 'Cambió el máximo de acompañantes' : `Cambió el máximo de acompañantes a ${max}`;
	},
	'invitation.opens_reset': (details) => {
		const previous = count(details.previousOpenCount);
		return previous === null ? 'Reinició las aperturas del sobre' : `Reinició las aperturas del sobre (llevaba ${previous})`;
	},
	'invitation.seated': seated,
	'invitation.unseated': () => 'Quitó al grupo de su mesa',
	'invitation.envelope_opened': () => 'Abrió el sobre',
	'seating_table.created': tableCreated,
	'seating_table.capacity_changed': (details) => {
		const capacity = count(details.capacity);
		return capacity === null ? 'Cambió la capacidad de la mesa' : `Cambió la capacidad de la mesa a ${capacity} lugares`;
	},
	'seating_table.deleted': () => 'Eliminó la mesa',
	'attendee.added': (details) => {
		const name = text(details.fullName);
		return name ? `Agregó un acompañante: ${name}` : 'Agregó un acompañante';
	},
	'attendee.removed': () => 'Quitó a un acompañante',
	'attendee.checked_in': (details) => {
		const name = text(details.fullName);
		return name ? `Registró la llegada de ${name}` : 'Registró una llegada';
	},
	'attendee.check_in_undone': (details) => {
		const name = text(details.fullName);
		return name ? `Deshizo la llegada de ${name}` : 'Deshizo una llegada';
	},
	'admin.signed_in': () => 'Inició sesión',
	'admin.signed_out': () => 'Cerró sesión',
};

/** A readable Spanish sentence for an audit entry; an unknown action code is shown as it is. */
export function describeAuditRecord(record: AuditRecord, lookups: AuditLookups = {}): string {
	const describe = Object.hasOwn(SENTENCES, record.action) ? SENTENCES[record.action] : undefined;
	return describe ? describe(record.details ?? {}, lookups) : record.action;
}

/** Who did it: the guest acts through their personal link under a fixed actor name. */
export function describeActor(actor: string): string {
	return actor === GUEST_ACTOR ? 'El invitado' : actor;
}

/** The record an entry is about, with a link to its page when it has one. */
export function auditSubject(record: AuditRecord, lookups: AuditLookups = {}): { label: string; href: string | null } {
	const guest = (id: number) => ({ label: lookups.guestNames?.get(id) ?? `Invitación ${id}`, href: `/admin/invitations/${id}` });
	if (record.entity === 'invitation' && record.entityId !== null) return guest(record.entityId);
	if (record.entity === 'attendee') {
		const invitationId = count(record.details?.invitationId);
		if (invitationId !== null) return guest(invitationId);
	}
	if (record.entity === 'seating_table') {
		const name = record.entityId === null ? undefined : lookups.tableNames?.get(record.entityId);
		return { label: name ?? 'Una mesa', href: '/admin/tables' };
	}
	return { label: '—', href: null };
}
