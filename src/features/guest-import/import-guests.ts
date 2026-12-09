import { auditIfInsertedStatement } from '../audit/audit-log.ts';
import { changedRows } from '../db/d1.ts';
import { generateSecretToken } from '../secrets/secret-token.ts';
import type { GuestRow } from './parse-guest-csv.ts';

export type ImportReport = { created: GuestRow[]; skippedExisting: GuestRow[] };

const STATEMENTS_PER_ROW = 3;

/**
 * Creates one pending invitation and its host attendee per new guest, all in
 * one batch so the list is imported completely or not at all. A guest whose
 * email already exists is skipped and left untouched.
 */
export async function importGuests(db: D1Database, rows: GuestRow[], actor: string): Promise<ImportReport> {
	if (rows.length === 0) return { created: [], skippedExisting: [] };

	const statements = rows.flatMap((row) => {
		const token = generateSecretToken();
		return [
			db.prepare('INSERT INTO invitations (token, guest_name, email) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING')
				.bind(token, row.name, row.email),
			auditIfInsertedStatement(db, {
				actor,
				action: 'invitation.imported',
				entity: 'invitation',
				details: { email: row.email },
			}),
			// Only matches when the invitation above was created with this token.
			db.prepare(
				`INSERT INTO attendees (invitation_id, role, full_name, email, qr_code)
				 SELECT id, 'host', guest_name, email, ? FROM invitations WHERE token = ?`,
			).bind(generateSecretToken(), token),
		];
	});
	const results = await db.batch(statements);

	const report: ImportReport = { created: [], skippedExisting: [] };
	rows.forEach((row, index) => {
		const target = changedRows(results, index * STATEMENTS_PER_ROW) ? report.created : report.skippedExisting;
		target.push(row);
	});
	return report;
}
