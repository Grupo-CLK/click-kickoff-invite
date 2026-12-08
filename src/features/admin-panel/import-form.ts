import { importGuests } from '../guest-import/import-guests.ts';
import { parseGuestCsv, type GuestRow, type RowError } from '../guest-import/parse-guest-csv.ts';

export const MAX_IMPORT_BYTES = 1_000_000;
export const MAX_IMPORT_ROWS = 1_000;

export type ImportOutcome =
	| { kind: 'imported'; created: GuestRow[]; skippedExisting: GuestRow[] }
	| { kind: 'invalid'; message: string; errors: RowError[] };

/**
 * Imports the uploaded guest list only when every row is valid, so a file
 * with mistakes is fixed and uploaded again instead of half-imported.
 */
export async function handleImportForm(db: D1Database, form: FormData, actor: string): Promise<ImportOutcome> {
	const file = form.get('file');
	if (!(file instanceof File) || file.size === 0) return invalidFile('Elige el archivo CSV con la lista de invitados.');
	if (file.size > MAX_IMPORT_BYTES) return invalidFile('El archivo pesa más de 1 MB.');

	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
	} catch {
		return invalidFile('El archivo no está en UTF-8. En Excel, guárdalo como «CSV UTF-8 (delimitado por comas)» y vuelve a subirlo.');
	}

	const parsed = parseGuestCsv(text);
	if (parsed.errors.length > 0) {
		return { kind: 'invalid', message: 'No se importó nada. Corrige estas filas y vuelve a subir el archivo.', errors: parsed.errors };
	}
	if (parsed.rows.length === 0) return invalidFile('El archivo no tiene invitados.');
	if (parsed.rows.length > MAX_IMPORT_ROWS) {
		return invalidFile(`El archivo tiene ${parsed.rows.length} invitados; divídelo en archivos de hasta ${MAX_IMPORT_ROWS.toLocaleString('en-US')} y súbelos uno por uno.`);
	}

	try {
		const report = await importGuests(db, parsed.rows, actor);
		return { kind: 'imported', ...report };
	} catch (error) {
		console.error('Guest import failed', error instanceof Error ? error.message : error);
		return invalidFile('La importación falló y no se guardó nada. Inténtalo de nuevo; si sigue fallando, divide el archivo en partes más pequeñas.');
	}
}

function invalidFile(message: string): ImportOutcome {
	return { kind: 'invalid', message, errors: [] };
}
