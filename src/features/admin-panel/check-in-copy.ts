import type {
	CheckInResult,
	DoorPartyMember,
	DoorPerson,
	ScanResponse,
	ScanTone,
	UndoResult,
} from '../check-in/check-in-types.ts';
import { spokenName, tablePhrase } from '../check-in/spoken-text.ts';
import { formatDateTime, formatTime } from './format.ts';

const MINUTE = 60;
const HOUR = 3600;
const RECENT_SECONDS = 120;
const JUST_NOW_SECONDS = 10;
const SEE_STAFF = 'Pasa con el personal de registro, por favor.';

type Card = Pick<ScanResponse, 'outcome' | 'tone' | 'title'> & Partial<Omit<ScanResponse, 'outcome' | 'tone' | 'title'>>;

function respond(card: Card): ScanResponse {
	return { detail: null, notes: [], speech: null, canUndo: false, person: null, party: [], canRegisterParty: false, ...card };
}

function roleLine(person: DoorPerson, party: DoorPartyMember[] | null): string {
	if (person.role === 'host') return 'Invitado';
	const host = party?.find((member) => member.role === 'host');
	return host ? `Acompañante de ${host.fullName}` : 'Acompañante';
}

function personCard(person: DoorPerson, party: DoorPartyMember[] | null, arrivalLine: string | null) {
	return {
		attendeeId: person.attendeeId,
		invitationId: person.invitationId,
		fullName: person.fullName,
		roleLine: roleLine(person, party),
		tableLine: person.tableName === null ? null : `Mesa: ${person.tableName}`,
		arrivalLine,
	};
}

/** The group list is shown only for a party of more than one person. */
function partyList(person: DoorPerson, party: DoorPartyMember[]): ScanResponse['party'] {
	if (party.length < 2) return [];
	return party.map((member) => ({
		attendeeId: member.attendeeId,
		fullName: member.fullName,
		role: member.role,
		arrived: member.arrived,
		current: member.attendeeId === person.attendeeId,
	}));
}

function welcome(person: DoorPerson, party: DoorPartyMember[]): string {
	const group = party.length > 1 ? ` Tu grupo es de ${party.length} personas.` : '';
	return `Te damos la bienvenida al Kick Off 2027, ${spokenName(person.fullName)}.${group} ${tablePhrase(person.tableName)}`;
}

/** How long ago the arrival was; anything older than an hour carries its date. */
function whenArrived(person: DoorPerson): string {
	const seconds = person.secondsAgo ?? 0;
	if (seconds < JUST_NOW_SECONDS) return 'hace unos segundos';
	if (seconds < MINUTE) return `hace ${seconds} s`;
	if (seconds < HOUR) return `hace ${Math.floor(seconds / MINUTE)} min`;
	return `el ${formatDateTime(person.checkedInAt)}`;
}

function alreadyAdvice(seconds: number): string {
	if (seconds < RECENT_SECONDS) return 'Si acaba de escanear a esta misma persona, déjala pasar. Si no, revisa la invitación.';
	const advice = 'Si es otra persona, pide su identificación y revisa la invitación.';
	return seconds < HOUR ? advice : `${advice} Si fue una prueba, deshaz la llegada desde la invitación y vuelve a escanear.`;
}

function refusal(person: DoorPerson): ScanResponse {
	const card = personCard(person, null, null);
	const speech = SEE_STAFF;
	switch (person.invitationStatus) {
		case 'declined':
			return respond({
				outcome: 'not_attending', tone: 'bad', title: 'No asistirá', speech, person: card,
				detail: `${person.fullName} indicó que no asistiría. Revisa la invitación antes de dejarla pasar.`,
			});
		case 'standby':
			return respond({
				outcome: 'not_attending', tone: 'warn', title: 'En lista de espera', speech, person: card,
				detail: `${person.fullName} está en lista de espera. Si hay lugar, cámbiala a «Asistirá» y vuelve a escanear.`,
			});
		default:
			return respond({
				outcome: 'not_attending', tone: 'warn', title: 'Invitación sin confirmar', speech, person: card,
				detail: `${person.fullName} no ha confirmado su asistencia. Ábrela, cámbiala a «Asistirá» y vuelve a escanear.`,
			});
	}
}

/** Every title, line, tone and spoken sentence the door shows for the result of a scan. */
export function scanResponseFor(result: CheckInResult): ScanResponse {
	switch (result.outcome) {
		case 'admitted': {
			const { person, party } = result;
			const hostArrived = party.find((member) => member.role === 'host')?.arrived ?? true;
			const host = party.find((member) => member.role === 'host');
			const hasTable = person.tableName !== null;
			const tone: ScanTone = hasTable ? 'ok' : 'warn';
			return respond({
				outcome: 'admitted',
				tone,
				title: hasTable ? 'Invitación válida' : 'Invitación válida · falta mesa',
				detail: hasTable ? null : 'Pídele que pase al módulo de registro para que le asignen mesa.',
				notes: person.role === 'companion' && host && !hostArrived ? [`Su invitado principal, ${host.fullName}, todavía no llega.`] : [],
				speech: welcome(person, party),
				canUndo: true,
				person: personCard(person, party, person.checkedInAt === null ? null : `Llegada registrada · ${formatTime(person.checkedInAt)}`),
				party: partyList(person, party),
				canRegisterParty: party.length > 1,
			});
		}
		case 'already': {
			const { person, party } = result;
			return respond({
				outcome: 'already',
				tone: 'warn',
				title: 'Ya registrado',
				detail: alreadyAdvice(person.secondsAgo ?? 0),
				speech: 'Esta invitación ya fue registrada.',
				person: personCard(person, party, `Llegada registrada ${whenArrived(person)}.`),
				party: partyList(person, party),
				canRegisterParty: party.length > 1,
			});
		}
		case 'not_attending':
			return refusal(result.person);
		case 'unknown':
			return respond({
				outcome: 'unknown',
				tone: 'bad',
				title: 'Código no válido',
				detail: 'Este código no pertenece a ninguna invitación vigente. Busca al invitado por nombre.',
				speech: 'Código no válido. Pasa con el personal de registro.',
			});
		case 'malformed':
			return respond({
				outcome: 'malformed',
				tone: 'bad',
				title: 'Esto no es un pase',
				detail: 'Se leyó otro código. Pide el QR del pase del invitado.',
			});
	}
}

export function undoResponseFor(result: UndoResult): ScanResponse {
	switch (result.outcome) {
		case 'undone':
			return respond({ outcome: 'undone', tone: 'neutral', title: 'Llegada deshecha', person: personCard(result.person, null, null) });
		case 'not_checked_in':
			return respond({
				outcome: 'not_checked_in',
				tone: 'warn',
				title: 'Sin llegada registrada',
				detail: 'Esa persona no tenía llegada registrada.',
				person: personCard(result.person, null, null),
			});
		case 'unknown':
			return respond({
				outcome: 'unknown',
				tone: 'bad',
				title: 'Persona no encontrada',
				detail: 'No se encontró a esa persona. Recarga la página e inténtalo de nuevo.',
			});
	}
}
