import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import type { InvitationStatus } from '../../src/features/invitations/invitation-repository.ts';
import { generateSecretToken } from '../../src/features/secrets/secret-token.ts';
import { applyMigrations, type Migration } from '../../src/features/schema/apply-migrations.ts';

const repoRoot = new URL('../../', import.meta.url);
const migrationsDir = new URL('migrations/', repoRoot);

export type TestDb = {
	db: D1Database;
	dispose: () => Promise<void>;
};

/** Every file in `migrations/`, as the Worker bundles them. */
export async function readMigrationFiles(): Promise<Migration[]> {
	const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();
	return Promise.all(files.map(async (name) => ({ name, sql: await readFile(new URL(name, migrationsDir), 'utf8') })));
}

/**
 * In-memory local D1. By default every migration in `migrations/` is applied
 * through the same runner the Worker uses; `{ migrate: false }` leaves it empty.
 */
export async function createTestDb(options: { migrate?: boolean } = {}): Promise<TestDb> {
	const proxy = await getPlatformProxy<{ DB: D1Database }>({
		configPath: fileURLToPath(new URL('wrangler.jsonc', repoRoot)),
		persist: false,
		remoteBindings: false,
	});
	const db = proxy.env.DB;
	if (options.migrate ?? true) await applyMigrations(db, await readMigrationFiles());
	return { db, dispose: () => proxy.dispose() };
}

/** Removes every row so each test starts from an empty schema. */
export async function clearTables(db: D1Database): Promise<void> {
	await db.batch([
		db.prepare('DELETE FROM guest_view_sessions'),
		db.prepare('DELETE FROM admin_sessions'),
		db.prepare('DELETE FROM admin_sign_in_attempts'),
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
	status?: InvitationStatus;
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

/** The secret token of an invitation's personalized link. */
export async function invitationToken(db: D1Database, id: number): Promise<string> {
	const row = await db.prepare('SELECT token FROM invitations WHERE id = ?').bind(id).first<{ token: string }>();
	if (!row) throw new Error(`invitationToken: no invitation ${id}`);
	return row.token;
}
