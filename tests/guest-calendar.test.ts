import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { EVENT, EVENT_SCHEDULE } from '../src/features/event/event-details.ts';
import { buildIcs, escapeIcsText, googleCalendarUrl, ICS_PATH, outlookCalendarUrl } from '../src/features/event/calendar-links.ts';

/** RFC 5545 unfolding: a CRLF followed by one space continues the previous line. */
function unfold(ics: string): string[] {
	return ics.replace(/\r\n[ \t]/g, '').split('\r\n').filter((line) => line !== '');
}

describe('calendar links', () => {
	it('builds the Google Calendar template URL with the event, its Mexico City time zone and the address', () => {
		const url = new URL(googleCalendarUrl());

		assert.equal(url.origin + url.pathname, 'https://calendar.google.com/calendar/render');
		assert.equal(url.searchParams.get('action'), 'TEMPLATE');
		assert.equal(url.searchParams.get('text'), 'Kick Off 2027 · Click Seguros');
		assert.equal(url.searchParams.get('dates'), '20270114T150000/20270114T190000');
		assert.equal(url.searchParams.get('ctz'), 'America/Mexico_City');
		assert.equal(url.searchParams.get('location'), EVENT.address);
	});

	it('builds the Outlook compose deeplink with the start and end carrying the -06:00 offset', () => {
		const url = new URL(outlookCalendarUrl());

		assert.equal(url.origin + url.pathname, 'https://outlook.office.com/calendar/0/deeplink/compose');
		assert.equal(url.searchParams.get('subject'), 'Kick Off 2027 · Click Seguros');
		assert.equal(url.searchParams.get('startdt'), '2027-01-14T15:00:00-06:00');
		assert.equal(url.searchParams.get('enddt'), '2027-01-14T19:00:00-06:00');
		assert.equal(url.searchParams.get('location'), EVENT.address);
	});

	it('builds one VEVENT in the America/Mexico_City zone with CRLF lines of at most 75 bytes', () => {
		const ics = buildIcs();
		const lines = unfold(ics);

		assert.ok(ics.endsWith('\r\n'));
		assert.equal(lines[0], 'BEGIN:VCALENDAR');
		assert.equal(lines.at(-1), 'END:VCALENDAR');
		assert.equal(lines.filter((line) => line === 'BEGIN:VEVENT').length, 1);
		assert.ok(lines.includes('DTSTART;TZID=America/Mexico_City:20270114T150000'));
		assert.ok(lines.includes('DTEND;TZID=America/Mexico_City:20270114T190000'));
		assert.ok(lines.includes('SUMMARY:Kick Off 2027 · Click Seguros'));
		// The commas of the address are escaped, as RFC 5545 requires in a TEXT value.
		assert.ok(lines.includes(`LOCATION:${EVENT.address.replaceAll(',', '\\,')}`));
		assert.ok(lines.includes('TZID:America/Mexico_City'));
		for (const physical of ics.split('\r\n')) assert.ok(new TextEncoder().encode(physical).length <= 75, physical);
	});

	it('serves the same calendar file from public/ as the builder produces', async () => {
		assert.equal(ICS_PATH, '/guest/kickoff-2027.ics');
		const file = await readFile(new URL('../public/guest/kickoff-2027.ics', import.meta.url), 'utf8');

		assert.equal(file, buildIcs());
	});

	it('escapes backslashes, semicolons, commas and line breaks in calendar text', () => {
		assert.equal(escapeIcsText('Sala A; piso 2, ala norte\\sur\nEntrada B'), 'Sala A\\; piso 2\\, ala norte\\\\sur\\nEntrada B');
	});

	it('keeps the guest-facing event facts in step with the calendar schedule', () => {
		const [year, month, day] = EVENT_SCHEDULE.date.split('-').map(Number);
		const months = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
		const month3 = months[month! - 1]!.slice(0, 3);
		const [hour, minute] = EVENT_SCHEDULE.startTime.split(':').map(Number);
		const hour12 = `${hour! % 12 || 12}:${String(minute).padStart(2, '0')} ${hour! < 12 ? 'AM' : 'PM'}`;

		assert.equal(EVENT.time24, EVENT_SCHEDULE.startTime);
		assert.equal(EVENT.time12, hour12);
		assert.equal(EVENT.dateLabel, `${day} DE ${months[month! - 1]} ${year}`);
		assert.equal(EVENT.shortDate, `${day} ${month3}`);
		assert.ok(EVENT_SCHEDULE.title.toLowerCase().includes(EVENT.title.toLowerCase()));
	});
});
