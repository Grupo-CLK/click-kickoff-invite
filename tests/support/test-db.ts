import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import { generateSecretToken } from '../../src/features/invitations/tokens.ts';

const repoRoot = new URL('../../', import.meta.url);
const migrationsDir = new URL('migrations/', repoRoot);

export type TestDb = {
	db: D1Database;
	dispose: () => Promise<void>;
};

/** In-memory local D1 with every migration in `migrations/` applied in order. */
export async function createTestDb(): Promise<TestDb> {
	const proxy = await getPlatformProxy<{ DB: D1Database }>({
		configPath: fileURLToPath(new URL('wrangler.jsonc', repoRoot)),
		persist: false,
		remoteBindings: false,
	});
	const db = proxy.env.DB;
	const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();
	for (const file of files) {
		const sql = await readFile(new URL(file, migrationsDir), 'utf8');
		await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
	}
	return { db, dispose: () => proxy.dispose() };
}

/** Removes every row so each test starts from an empty schema. */
export async function clearTables(db: D1Database): Promise<void> {
	await db.batch([
		db.prepare('DELETE FROM audit_log'),
		db.prepare('DELETE FROM link_opens'),
		db.prepare('DELETE FROM attendees'),
		db.prepare('DELETE FROM invitations'),
		db.prepare('DELETE FROM seating_tables'),
	]);
}

type SeedInvitation = {
	name: string;
	email: string;
	companions?: number;
	status?: 'pending' | 'attending' | 'declined' | 'standby';
	maxCompanions?: number;
	openCount?: number;
};

/** Inserts an invitation with its host and `companions` companion attendees. */
export async function seedInvitation(db: D1Database, seed: SeedInvitation): Promise<number> {
	const companions = seed.companions ?? 0;
	const row = await db
		.prepare(
			`INSERT INTO invitations (token, guest_name, email, status, max_companions, open_count)
			 VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
		)
		.bind(
			generateSecretToken(),
			seed.name,
			seed.email,
			seed.status ?? 'pending',
			seed.maxCompanions ?? companions,
			seed.openCount ?? 0,
		)
		.first<{ id: number }>();
	if (!row) throw new Error('seedInvitation: insert returned no row');
	const attendees = [db.prepare(
		`INSERT INTO attendees (invitation_id, role, full_name, email, qr_code) VALUES (?, 'host', ?, ?, ?)`,
	).bind(row.id, seed.name, seed.email, generateSecretToken())];
	for (let i = 1; i <= companions; i++) {
		attendees.push(db.prepare(
			`INSERT INTO attendees (invitation_id, role, full_name, qr_code) VALUES (?, 'companion', ?, ?)`,
		).bind(row.id, `${seed.name} companion ${i}`, generateSecretToken()));
	}
	await db.batch(attendees);
	return row.id;
}

export async function auditActions(db: D1Database): Promise<string[]> {
	const { results } = await db
		.prepare('SELECT action FROM audit_log ORDER BY id')
		.all<{ action: string }>();
	return results.map((row) => row.action);
}
