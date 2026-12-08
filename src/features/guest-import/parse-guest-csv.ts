export type GuestRow = { line: number; name: string; email: string };
export type RowError = { line: number; message: string };
export type ParsedGuestList = { rows: GuestRow[]; errors: RowError[] };

type CsvRecord = { line: number; fields: string[] };

const NAME_HEADERS = new Set(['name', 'full name', 'nombre', 'nombre completo', 'invitado']);
const EMAIL_HEADERS = new Set(['email', 'e-mail', 'mail', 'correo', 'correo electronico', 'correo e']);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Parses the guest list marketing sends: a CSV whose first row names a
 * name column and an email column (English or Spanish headers, comma or
 * semicolon separated, as Excel exports it). Other columns are ignored.
 */
export function parseGuestCsv(text: string): ParsedGuestList {
	const source = text.replace(/^﻿/, '');
	const parsed = readRecords(source, detectDelimiter(source));
	if ('error' in parsed) return { rows: [], errors: [parsed.error] };

	const [header, ...records] = parsed.records;
	const headers = (header?.fields ?? []).map(normalizeHeader);
	const nameIndex = headers.findIndex((h) => NAME_HEADERS.has(h));
	const emailIndex = headers.findIndex((h) => EMAIL_HEADERS.has(h));
	if (nameIndex === -1 || emailIndex === -1) {
		return { rows: [], errors: [{ line: 1, message: 'La primera fila debe tener una columna de nombre y una de correo electrónico' }] };
	}

	const rows: GuestRow[] = [];
	const errors: RowError[] = [];
	const firstLineByEmail = new Map<string, number>();
	for (const record of records) {
		if (record.fields.every((field) => field.trim() === '')) continue;
		const name = (record.fields[nameIndex] ?? '').trim().replace(/\s+/g, ' ');
		const rawEmail = (record.fields[emailIndex] ?? '').trim();
		const email = rawEmail.toLowerCase();
		if (name === '') {
			errors.push({ line: record.line, message: 'Falta el nombre' });
		} else if (email === '') {
			errors.push({ line: record.line, message: 'Falta el correo' });
		} else if (!EMAIL_PATTERN.test(email)) {
			errors.push({ line: record.line, message: `Correo no válido: ${rawEmail}` });
		} else if (firstLineByEmail.has(email)) {
			errors.push({ line: record.line, message: `Correo repetido ${email} (la primera vez está en la línea ${firstLineByEmail.get(email)})` });
		} else {
			firstLineByEmail.set(email, record.line);
			rows.push({ line: record.line, name, email });
		}
	}
	return { rows, errors };
}

function normalizeHeader(value: string): string {
	return value
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		.trim()
		.replace(/\s+/g, ' ');
}

function detectDelimiter(text: string): ',' | ';' {
	const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
	const semicolons = firstLine.split(';').length - 1;
	const commas = firstLine.split(',').length - 1;
	return semicolons > commas ? ';' : ',';
}

/** RFC 4180 reader; each record keeps the line number where it starts. */
function readRecords(text: string, delimiter: string): { records: CsvRecord[] } | { error: RowError } {
	const records: CsvRecord[] = [];
	let fields: string[] = [];
	let field = '';
	let inQuotes = false;
	let line = 1;
	let recordLine = 1;

	const endRecord = () => {
		fields.push(field);
		records.push({ line: recordLine, fields });
		fields = [];
		field = '';
	};

	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (inQuotes) {
			if (char === '"' && text[i + 1] === '"') {
				field += '"';
				i++;
			} else if (char === '"') {
				inQuotes = false;
			} else {
				if (char === '\n') line++;
				field += char;
			}
		} else if (char === '"' && field.trim() === '') {
			field = '';
			inQuotes = true;
		} else if (char === delimiter) {
			fields.push(field);
			field = '';
		} else if (char === '\r' && text[i + 1] === '\n') {
			continue;
		} else if (char === '\n') {
			endRecord();
			line++;
			recordLine = line;
		} else {
			field += char;
		}
	}
	if (inQuotes) return { error: { line: recordLine, message: 'Comilla sin cerrar' } };
	if (field !== '' || fields.length > 0) endRecord();
	return { records };
}
