import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scanResponseFor, undoResponseFor } from '../src/features/admin-panel/check-in-copy.ts';
import { formatDateTime, formatTime } from '../src/features/admin-panel/format.ts';
import type { CheckInResult, DoorPartyMember, DoorPerson } from '../src/features/check-in/check-in-types.ts';
import { spokenName, spokenText, tablePhrase } from '../src/features/check-in/spoken-text.ts';
import { announcementFor } from '../src/features/check-in/client/announce.ts';

function person(over: Partial<DoorPerson> = {}): DoorPerson {
	return {
		attendeeId: 1, invitationId: 7, role: 'host', fullName: 'Ana López', invitationStatus: 'attending',
		tableName: 'Mesa 4', checkedInAt: '2026-12-08T16:30:00.000Z', secondsAgo: 0, ...over,
	};
}

const alone: DoorPartyMember[] = [{ attendeeId: 1, role: 'host', fullName: 'Ana López', arrived: true }];
const group: DoorPartyMember[] = [
	{ attendeeId: 1, role: 'host', fullName: 'Ana López', arrived: true },
	{ attendeeId: 2, role: 'companion', fullName: 'Luis Soto', arrived: false },
];

describe('spoken text', () => {
	it('keeps letters, marks, digits, spaces and a few punctuation marks only', () => {
		assert.equal(spokenText('  Ana   <b>López</b> 😀 O\'Brien-Ruiz. 2  '), "Ana bLópezb O'Brien-Ruiz. 2");
		assert.equal(spokenText('José'), 'José');
	});

	it('leaves a normally written name alone', () => {
		assert.equal(spokenName('Luis Soto'), 'Luis Soto');
		assert.equal(spokenName('Ana'), 'Ana');
	});

	it('rewrites all-caps and all-lowercase names, keeping particles lowercase', () => {
		assert.equal(spokenName('MARÍA FERNANDA LÓPEZ'), 'María Fernanda López');
		assert.equal(spokenName('juan de la cruz'), 'Juan de la Cruz');
		assert.equal(spokenName('DE LA ROSA'), 'De la Rosa');
	});

	it('expands the abbreviation Ma. at the start', () => {
		assert.equal(spokenName('Ma. Elena Ruiz'), 'María Elena Ruiz');
		assert.equal(spokenName('MA ELENA RUIZ'), 'María Elena Ruiz');
	});

	it('keeps only the first two words of a name longer than four words', () => {
		assert.equal(spokenName('Ana Maria Luisa Fernanda Lopez Ruiz'), 'Ana Maria');
		assert.equal(spokenName('Ana Maria Luisa Fernanda'), 'Ana Maria Luisa Fernanda');
	});

	it('never ends a long name on a particle and keeps a compound given name whole', () => {
		assert.equal(spokenName('María del Carmen Rodríguez Hernández García'), 'María del Carmen');
		assert.equal(spokenName('Ma. de los Ángeles Pérez López'), 'María de los Ángeles');
		assert.equal(spokenName('MA. DE LOS ÁNGELES PÉREZ LÓPEZ'), 'María de los Ángeles');
		assert.equal(spokenName('Santa María de Guadalupe Hernández Pérez Torres'), 'Santa María');
		assert.equal(spokenName('Ana de la Luisa Fernanda Lopez Ruiz'), 'Ana de la Luisa');
	});

	it('strips markup and emoji from a name', () => {
		assert.equal(spokenName('Ana <script> López 😀'), 'Ana script López');
	});

	it('phrases the table, the table without the word Mesa, and the missing table', () => {
		assert.equal(tablePhrase('Mesa 4'), 'Tu mesa es la Mesa 4.');
		assert.equal(tablePhrase('mesa VIP'), 'Tu mesa es la mesa VIP.');
		assert.equal(tablePhrase('Terraza'), 'Tu mesa es Terraza.');
		assert.equal(tablePhrase('VIP-3'), 'Tu mesa es VIP-3.');
		assert.equal(tablePhrase('4'), 'Tu mesa es 4.');
		assert.equal(tablePhrase(null), 'Pasa con el personal de registro para que te asignen tu mesa.');
	});
});

describe('door answers', () => {
	it('welcomes an attending host with the table and arrival time', () => {
		const response = scanResponseFor({ outcome: 'admitted', person: person(), party: alone });
		assert.equal(response.outcome, 'admitted');
		assert.equal(response.tone, 'ok');
		assert.equal(response.title, 'Invitación válida');
		assert.equal(response.speech, 'Te damos la bienvenida al Kick Off 2027, Ana López. Tu mesa es la Mesa 4.');
		assert.equal(response.canUndo, true);
		assert.deepEqual(response.notes, []);
		assert.deepEqual(response.person, {
			attendeeId: 1, invitationId: 7, fullName: 'Ana López', roleLine: 'Invitado',
			tableLine: 'Mesa: Mesa 4', arrivalLine: `Llegada registrada · ${formatTime('2026-12-08T16:30:00.000Z')}`,
		});
		assert.deepEqual(response.party, []);
		assert.equal(response.canRegisterParty, false);
	});

	it('adds the group sentence and the group list only for a party of more than one', () => {
		const single = scanResponseFor({ outcome: 'admitted', person: person(), party: alone });
		const many = scanResponseFor({ outcome: 'admitted', person: person(), party: group });
		assert.equal(single.speech?.includes('Tu grupo'), false);
		assert.equal(many.speech, 'Te damos la bienvenida al Kick Off 2027, Ana López. Tu grupo es de 2 personas. Tu mesa es la Mesa 4.');
		assert.deepEqual(many.party, [
			{ attendeeId: 1, fullName: 'Ana López', role: 'host', arrived: true, current: true },
			{ attendeeId: 2, fullName: 'Luis Soto', role: 'companion', arrived: false, current: false },
		]);
		assert.equal(many.canRegisterParty, true);
	});

	it('asks for a table when there is none, with a warning tone', () => {
		const response = scanResponseFor({ outcome: 'admitted', person: person({ tableName: null }), party: alone });
		assert.equal(response.tone, 'warn');
		assert.equal(response.title, 'Invitación válida · falta mesa');
		assert.equal(response.detail, 'Pídele que pase al módulo de registro para que le asignen mesa.');
		assert.equal(response.speech, 'Te damos la bienvenida al Kick Off 2027, Ana López. Pasa con el personal de registro para que te asignen tu mesa.');
		assert.equal(response.person?.tableLine, null);
		assert.equal(response.canUndo, true);
	});

	it('says whose companion it is and notes a host who has not arrived', () => {
		const companion = person({ attendeeId: 2, role: 'companion', fullName: 'Luis Soto' });
		const hostLate = group.map((member) => ({ ...member, arrived: member.attendeeId === 2 }));
		const response = scanResponseFor({ outcome: 'admitted', person: companion, party: hostLate });
		assert.equal(response.tone, 'ok');
		assert.equal(response.person?.roleLine, 'Acompañante de Ana López');
		assert.deepEqual(response.notes, ['Su invitado principal, Ana López, todavía no llega.']);
		const hostHere = scanResponseFor({ outcome: 'admitted', person: companion, party: group.map((member) => ({ ...member, arrived: true })) });
		assert.deepEqual(hostHere.notes, []);
	});

	it('says already registered, with a time reading by age and advice that grows with it', () => {
		const at = (secondsAgo: number): CheckInResult => ({ outcome: 'already', person: person({ secondsAgo }), party: alone });
		const recent = scanResponseFor(at(5));
		assert.equal(recent.tone, 'warn');
		assert.equal(recent.title, 'Ya registrado');
		assert.equal(recent.speech, 'Esta invitación ya fue registrada.');
		assert.equal(recent.canUndo, false);
		assert.equal(recent.person?.arrivalLine, 'Llegada registrada hace unos segundos.');
		assert.equal(recent.person?.tableLine, 'Mesa: Mesa 4');
		assert.equal(recent.detail, 'Si acaba de escanear a esta misma persona, déjala pasar. Si no, revisa la invitación.');

		assert.equal(scanResponseFor(at(30)).person?.arrivalLine, 'Llegada registrada hace 30 s.');
		const minutes = scanResponseFor(at(150));
		assert.equal(minutes.person?.arrivalLine, 'Llegada registrada hace 2 min.');
		assert.equal(minutes.detail, 'Si es otra persona, pide su identificación y revisa la invitación.');

		const old = scanResponseFor(at(7200));
		assert.equal(old.person?.arrivalLine, `Llegada registrada el ${formatDateTime('2026-12-08T16:30:00.000Z')}.`);
		assert.equal(
			old.detail,
			'Si es otra persona, pide su identificación y revisa la invitación. Si fue una prueba, deshaz la llegada desde la invitación y vuelve a escanear.',
		);
	});

	it('refuses each status that is not attending, and never says "asistirá" aloud for a decline', () => {
		const refuse = (invitationStatus: DoorPerson['invitationStatus']) =>
			scanResponseFor({ outcome: 'not_attending', person: person({ invitationStatus, checkedInAt: null, secondsAgo: null }) });
		const pending = refuse('pending');
		assert.deepEqual([pending.tone, pending.title], ['warn', 'Invitación sin confirmar']);
		assert.equal(pending.detail, 'Ana López no ha confirmado su asistencia. Ábrela, cámbiala a «Asistirá» y vuelve a escanear.');
		const standby = refuse('standby');
		assert.deepEqual([standby.tone, standby.title], ['warn', 'En lista de espera']);
		assert.equal(standby.detail, 'Ana López está en lista de espera. Si hay lugar, cámbiala a «Asistirá» y vuelve a escanear.');
		const declined = refuse('declined');
		assert.deepEqual([declined.tone, declined.title], ['bad', 'No asistirá']);
		assert.equal(declined.detail, 'Ana López indicó que no asistiría. Revisa la invitación antes de dejarla pasar.');
		for (const response of [pending, standby, declined]) {
			assert.equal(response.speech, 'Pasa con el personal de registro, por favor.');
			assert.equal(response.canUndo, false);
			assert.equal(response.speech?.toLowerCase().includes('asistirá'), false);
		}
	});

	it('answers an unknown code and something that is not a pass', () => {
		const unknown = scanResponseFor({ outcome: 'unknown' });
		assert.deepEqual([unknown.tone, unknown.title, unknown.person], ['bad', 'Código no válido', null]);
		assert.equal(unknown.detail, 'Este código no pertenece a ninguna invitación vigente. Busca al invitado por nombre.');
		assert.equal(unknown.speech, 'Código no válido. Pasa con el personal de registro.');
		const malformed = scanResponseFor({ outcome: 'malformed' });
		assert.deepEqual([malformed.tone, malformed.title, malformed.speech], ['bad', 'Esto no es un pase', null]);
		assert.equal(malformed.detail, 'Se leyó otro código. Pide el QR del pase del invitado.');
	});

	it('answers an undo, a repeated undo and an unknown person', () => {
		const undone = undoResponseFor({ outcome: 'undone', person: person({ checkedInAt: null, secondsAgo: null }) });
		assert.deepEqual([undone.tone, undone.title, undone.speech, undone.canUndo], ['neutral', 'Llegada deshecha', null, false]);
		assert.equal(undone.person?.fullName, 'Ana López');
		const repeated = undoResponseFor({ outcome: 'not_checked_in', person: person({ checkedInAt: null, secondsAgo: null }) });
		assert.deepEqual([repeated.tone, repeated.title, repeated.speech], ['warn', 'Sin llegada registrada', null]);
		assert.equal(repeated.detail, 'Esa persona no tenía llegada registrada.');
		const unknown = undoResponseFor({ outcome: 'unknown' });
		assert.deepEqual([unknown.tone, unknown.title, unknown.person], ['bad', 'Persona no encontrada', null]);
	});

	it('shows a very long name whole on screen', () => {
		const name = 'Ana '.repeat(40).trim();
		const response = scanResponseFor({ outcome: 'admitted', person: person({ fullName: name }), party: alone });
		assert.equal(response.person?.fullName, name);
	});
});

describe('screen reader announcement', () => {
	const base = { notes: [], speech: null, canUndo: false, party: [], canRegisterParty: false };

	it('says the title, the name and the table line in one line', () => {
		const line = announcementFor({
			...base, outcome: 'admitted', tone: 'ok', title: 'Invitación válida', detail: null,
			person: { attendeeId: 1, invitationId: 1, fullName: 'Carlos Mercado', roleLine: 'Invitado', tableLine: 'Mesa: Mesa 4', arrivalLine: null },
		});
		assert.deepEqual(line, { channel: 'status', text: 'Invitación válida. Carlos Mercado. Mesa: Mesa 4.' });
	});

	it('uses the alert region for the bad tone and leaves out what is missing', () => {
		const line = announcementFor({ ...base, outcome: 'unknown', tone: 'bad', title: 'Código no válido', detail: null, person: null });
		assert.deepEqual(line, { channel: 'alert', text: 'Código no válido.' });
	});
});
