/** Facts about the kickoff shown to guests, as the Figma presents them. */
export const EVENT = {
	title: 'KICK OFF 2027',
	fileLabel: 'EXPEDIENTE KOFF - 2027',
	officialNotice: 'CONVOCATORIA OFICIAL',
	dateLabel: '14 DE ENERO 2027',
	shortDate: '14 ENE',
	time24: '15:00',
	time12: '3:00 PM',
	address: 'Av. Ingenieros Militares 8, Parque Industrial, 53370 Naucalpan de Juárez, Méx.',
	dressCode: 'URBANO',
	dressCodeLabel: 'Código de Vestimenta: URBANO',
	scanInstruction: 'Presenta este código QR en el registro de acceso el día del evento.',
} as const;

/** Schedule behind the add-to-calendar links. Mexico City has no daylight saving time, so the offset is fixed. */
export const EVENT_SCHEDULE = {
	title: 'Kick Off 2027 · Click Seguros',
	timeZone: 'America/Mexico_City',
	utcOffset: '-06:00',
	date: '2027-01-14',
	startTime: '15:00',
	// ASSUMPTION, to be confirmed by Click: the Figma gives only the start time, so the 19:00 end is a guess.
	endTime: '19:00',
} as const;

/** Intro video between the intermediate screen and the convocatoria; `null` skips that step. */
export const GUEST_VIDEO_URL: string | null = null;
