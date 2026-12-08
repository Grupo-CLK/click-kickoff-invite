import { EVENT, EVENT_SCHEDULE } from './event-details.ts';

/** Where the static calendar file lives, served from `public/`. */
export const ICS_PATH = '/guest/kickoff-2027.ics';

const { title, timeZone, utcOffset, date, startTime, endTime } = EVENT_SCHEDULE;

/** `2027-01-14` and `15:00` as the compact local form calendars use: `20270114T150000`. */
function compact(time: string): string {
	return `${date.replaceAll('-', '')}T${time.replace(':', '')}00`;
}

export function googleCalendarUrl(): string {
	const query = new URLSearchParams({
		action: 'TEMPLATE',
		text: title,
		dates: `${compact(startTime)}/${compact(endTime)}`,
		ctz: timeZone,
		location: EVENT.address,
	});
	return `https://calendar.google.com/calendar/render?${query}`;
}

export function outlookCalendarUrl(): string {
	const query = new URLSearchParams({
		path: '/calendar/action/compose',
		rru: 'addevent',
		subject: title,
		startdt: `${date}T${startTime}:00${utcOffset}`,
		enddt: `${date}T${endTime}:00${utcOffset}`,
		location: EVENT.address,
	});
	return `https://outlook.office.com/calendar/0/deeplink/compose?${query}`;
}

/** RFC 5545 TEXT escaping: backslash, semicolon, comma and line break. */
export function escapeIcsText(value: string): string {
	return value.replaceAll('\\', '\\\\').replaceAll(';', '\\;').replaceAll(',', '\\,').replaceAll('\n', '\\n');
}

/** RFC 5545 folding: physical lines of at most 75 bytes, continued with one leading space, never inside a character. */
function fold(line: string): string[] {
	const encoder = new TextEncoder();
	const lines: string[] = [];
	let current = '';
	let bytes = 0;
	for (const char of line) {
		const size = encoder.encode(char).length;
		const limit = lines.length === 0 ? 75 : 74; // continuation lines spend one byte on the space
		if (bytes + size > limit) {
			lines.push(lines.length === 0 ? current : ` ${current}`);
			current = '';
			bytes = 0;
		}
		current += char;
		bytes += size;
	}
	lines.push(lines.length === 0 ? current : ` ${current}`);
	return lines;
}

/** The event as an iCalendar file: one VEVENT in the Mexico City zone. Fixed DTSTAMP keeps the file reproducible. */
export function buildIcs(): string {
	const offset = utcOffset.replace(':', '');
	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Click Seguros//Kick Off 2027//ES',
		'CALSCALE:GREGORIAN',
		'BEGIN:VTIMEZONE',
		`TZID:${timeZone}`,
		'BEGIN:STANDARD',
		'DTSTART:19700101T000000',
		`TZOFFSETFROM:${offset}`,
		`TZOFFSETTO:${offset}`,
		'TZNAME:CST',
		'END:STANDARD',
		'END:VTIMEZONE',
		'BEGIN:VEVENT',
		'UID:kickoff-2027@click-kickoff-invite',
		'DTSTAMP:20261207T000000Z',
		`DTSTART;TZID=${timeZone}:${compact(startTime)}`,
		`DTEND;TZID=${timeZone}:${compact(endTime)}`,
		`SUMMARY:${escapeIcsText(title)}`,
		`LOCATION:${escapeIcsText(EVENT.address)}`,
		'END:VEVENT',
		'END:VCALENDAR',
	];
	return `${lines.flatMap(fold).join('\r\n')}\r\n`;
}
