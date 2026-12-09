import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { auditSubject, describeActor, describeAuditRecord } from '../src/features/admin-panel/audit-sentence.ts';
import { formatDateTime, formatTime, plural, STATUS_LABELS } from '../src/features/admin-panel/format.ts';
import { filterInvitations, parseListFilter, summarizeInvitations } from '../src/features/admin-panel/invitation-list.ts';
import type { AuditRecord } from '../src/features/audit/audit-log.ts';
import type { InvitationStatus, InvitationSummary } from '../src/features/invitations/invitation-repository.ts';

function invitation(id: number, guestName: string, email: string, status: InvitationStatus, partySize = 1): InvitationSummary {
	return {
		id, token: `token-${id}`, guestName, email, status, respondedAt: null, maxCompanions: 0,
		openCount: 0, partySize, seatingTableId: null, seatingTableName: null,
	};
}

function record(action: string, details: Record<string, unknown> | null = null, extra: Partial<AuditRecord> = {}): AuditRecord {
	return { id: 1, actor: 'angel', action, entity: 'invitation', entityId: 7, details, createdAt: '2026-12-08T16:30:00.000Z', ...extra };
}

describe('Spanish status labels and dates', () => {
	it('names every status in Spanish', () => {
		assert.deepEqual(STATUS_LABELS, { pending: 'Pendiente', attending: 'Asistirá', declined: 'No asistirá', standby: 'En espera' });
	});

	it('formats Mexico City time in Spanish and shows a dash when empty', () => {
		assert.match(formatDateTime('2026-12-08T16:30:00.000Z'), /^8 dic 2026,? 10:30/);
		assert.equal(formatDateTime(null), '—');
	});

	it('formats the Mexico City clock time without the date', () => {
		assert.match(formatTime('2026-12-08T16:30:00.000Z'), /^10:30/);
		assert.match(formatTime('2026-12-08T04:05:00.000Z'), /^10:05/);
	});

	it('chooses the singular or plural noun by count', () => {
		assert.equal(plural(1, 'invitación', 'invitaciones'), '1 invitación');
		assert.equal(plural(0, 'invitación', 'invitaciones'), '0 invitaciones');
		assert.equal(plural(12, 'invitación', 'invitaciones'), '12 invitaciones');
	});
});

describe('invitation list filter', () => {
	const list = [
		invitation(1, 'Ana López', 'ana@example.com', 'attending', 3),
		invitation(2, 'José Pérez', 'jose@empresa.mx', 'pending'),
		invitation(3, 'María Núñez', 'maria@example.com', 'declined'),
		invitation(4, 'Beto Ruiz', 'beto@example.com', 'standby'),
	];

	it('reads the status and search text from the query string, ignoring unknown statuses', () => {
		assert.deepEqual(parseListFilter(new URLSearchParams('status=attending&q=%20ana ')), { status: 'attending', query: 'ana' });
		assert.deepEqual(parseListFilter(new URLSearchParams('status=maybe')), { status: 'all', query: '' });
		assert.deepEqual(parseListFilter(new URLSearchParams('')), { status: 'all', query: '' });
	});

	it('filters by status', () => {
		assert.deepEqual(filterInvitations(list, { status: 'pending', query: '' }).map((i) => i.id), [2]);
		assert.deepEqual(filterInvitations(list, { status: 'all', query: '' }).map((i) => i.id), [1, 2, 3, 4]);
	});

	it('searches name or email ignoring case and accents', () => {
		assert.deepEqual(filterInvitations(list, { status: 'all', query: 'jose' }).map((i) => i.id), [2]);
		assert.deepEqual(filterInvitations(list, { status: 'all', query: 'MARIA NUNEZ' }).map((i) => i.id), [3]);
		assert.deepEqual(filterInvitations(list, { status: 'all', query: 'empresa.mx' }).map((i) => i.id), [2]);
	});

	it('combines status and search', () => {
		assert.deepEqual(filterInvitations(list, { status: 'declined', query: 'ana' }).map((i) => i.id), []);
		assert.deepEqual(filterInvitations(list, { status: 'attending', query: 'ana' }).map((i) => i.id), [1]);
	});

	it('summarizes invitations and counts the whole party of those attending', () => {
		assert.deepEqual(summarizeInvitations(list), { invitations: 4, peopleAttending: 3, declined: 1, pending: 1, standby: 1 });
	});
});

describe('audit sentences', () => {
	it('describes the actions the panel records in plain Spanish', () => {
		assert.equal(describeAuditRecord(record('invitation.status_changed', { from: 'pending', to: 'attending' })), 'Cambió el estado de Pendiente a Asistirá');
		assert.equal(describeAuditRecord(record('invitation.imported', { email: 'ana@example.com' })), 'Importó la invitación');
		assert.equal(describeAuditRecord(record('invitation.seated', { seatingTableId: 2 })), 'Sentó al grupo en una mesa');
		assert.equal(describeAuditRecord(record('invitation.unseated')), 'Quitó al grupo de su mesa');
		assert.equal(describeAuditRecord(record('admin.signed_in', null, { entity: 'admin_session', entityId: null })), 'Inició sesión');
		assert.equal(describeAuditRecord(record('admin.signed_out', null, { entity: 'admin_session', entityId: null })), 'Cerró sesión');
		assert.equal(describeAuditRecord(record('invitation.opens_reset', { previousOpenCount: 2 })), 'Reinició las aperturas del sobre (llevaba 2)');
		assert.equal(describeAuditRecord(record('invitation.max_companions_changed', { maxCompanions: 3 })), 'Cambió el máximo de acompañantes a 3');
		assert.equal(describeAuditRecord(record('invitation.envelope_opened')), 'Abrió el sobre');
		assert.equal(describeAuditRecord(record('seating_table.created', { name: 'Mesa 1', capacity: 8 })), 'Creó la mesa «Mesa 1» con 8 lugares');
		assert.equal(describeAuditRecord(record('seating_table.capacity_changed', { capacity: 10 })), 'Cambió la capacidad de la mesa a 10 lugares');
		assert.equal(describeAuditRecord(record('seating_table.deleted')), 'Eliminó la mesa');
		assert.equal(describeAuditRecord(record('attendee.added', { fullName: 'Luis' })), 'Agregó un acompañante: Luis');
		assert.equal(describeAuditRecord(record('attendee.removed')), 'Quitó a un acompañante');
		assert.equal(describeAuditRecord(record('attendee.checked_in', { fullName: 'Ana López' })), 'Registró la llegada de Ana López');
		assert.equal(describeAuditRecord(record('attendee.checked_in')), 'Registró una llegada');
		assert.equal(describeAuditRecord(record('attendee.check_in_undone', { fullName: 'Ana López' })), 'Deshizo la llegada de Ana López');
		assert.equal(describeAuditRecord(record('attendee.check_in_undone')), 'Deshizo una llegada');
	});

	it('names the table when the caller knows it', () => {
		const sentence = describeAuditRecord(record('invitation.seated', { seatingTableId: 2 }), { tableNames: new Map([[2, 'Mesa 2']]) });
		assert.equal(sentence, 'Sentó al grupo en la mesa «Mesa 2»');
	});

	it('falls back to the raw code for an unknown action and survives odd details', () => {
		assert.equal(describeAuditRecord(record('guest.teleported')), 'guest.teleported');
		assert.equal(describeAuditRecord(record('invitation.status_changed', { from: 'x', to: 7 })), 'Cambió el estado');
		assert.equal(describeAuditRecord(record('seating_table.created', null)), 'Creó una mesa');
	});
});

describe('audit actor and subject', () => {
	it('shows the guest actor as the guest and other actors as they are', () => {
		assert.equal(describeActor('guest'), 'El invitado');
		assert.equal(describeActor('angel'), 'angel');
	});

	it('links an invitation entry to the guest and names tables and companions', () => {
		const lookups = { guestNames: new Map([[7, 'Ana López']]), tableNames: new Map([[3, 'Mesa 3']]) };
		assert.deepEqual(auditSubject(record('invitation.seated'), lookups), { label: 'Ana López', href: '/admin/invitations/7' });
		assert.deepEqual(auditSubject(record('invitation.seated', null, { entityId: 99 }), lookups), { label: 'Invitación 99', href: '/admin/invitations/99' });
		assert.deepEqual(auditSubject(record('attendee.added', { invitationId: 7 }, { entity: 'attendee', entityId: null }), lookups), { label: 'Ana López', href: '/admin/invitations/7' });
		assert.deepEqual(auditSubject(record('seating_table.deleted', null, { entity: 'seating_table', entityId: 3 }), lookups), { label: 'Mesa 3', href: '/admin/tables' });
		assert.deepEqual(auditSubject(record('seating_table.deleted', null, { entity: 'seating_table', entityId: 8 }), lookups), { label: 'Una mesa', href: '/admin/tables' });
		assert.deepEqual(auditSubject(record('admin.signed_in', null, { entity: 'admin_session', entityId: null })), { label: '—', href: null });
	});
});
