import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { after, before, beforeEach, describe, it } from 'node:test';
import { parseAdminAccounts } from '../src/features/admin-auth/admin-accounts.ts';
import { DEV_ADMIN_USER, gateAdminRequest, isAdminRequest, SIGN_IN_PATH } from '../src/features/admin-auth/admin-guard.ts';
import { MAX_FAILED_SIGN_INS, sessionUser, signIn, signOut } from '../src/features/admin-auth/admin-sessions.ts';
import { generatePassword, hashPassword, verifyPassword } from '../src/features/admin-auth/passwords.ts';
import { handleLoginForm, readLoginForm } from '../src/features/admin-panel/login-form.ts';
import { auditActions, clearTables, createTestDb, type TestDb } from './support/test-db.ts';

const GENERATED_SHAPE = /^[a-hjkmnp-z02-9]{5}(-[a-hjkmnp-z02-9]{5}){3}$/;

describe('admin passwords', () => {
	it('generates a different password of the documented shape each time, and verifies it against its hash', async () => {
		const password = generatePassword();
		const hash = await hashPassword(password);

		assert.match(password, GENERATED_SHAPE);
		assert.notEqual(generatePassword(), password);
		assert.match(hash, /^sha256\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
		assert.equal(hash.includes(password), false);
		assert.equal(await verifyPassword(password, hash), true);
		assert.equal(await verifyPassword(`  ${password.toUpperCase()} `, hash), true);
		assert.equal(await verifyPassword(generatePassword(), hash), false);
	});

	it('salts each hash, so the same password never hashes the same twice', async () => {
		const password = generatePassword();

		assert.notEqual(await hashPassword(password), await hashPassword(password));
	});

	it('accepts a password chosen by a person against its own hash, forgiving case and outer spaces, and refuses any other', async () => {
		const chosen = 'Mi Clave 2026';
		const hash = await hashPassword(chosen);

		assert.equal(hash.includes(chosen), false);
		assert.equal(await verifyPassword(chosen, hash), true);
		assert.equal(await verifyPassword('  mi clave 2026 ', hash), true);
		assert.equal(await verifyPassword('mi clave 2027', hash), false);
		assert.equal(await verifyPassword('miclave2026', hash), false);
		assert.equal(await verifyPassword(generatePassword(), hash), false);
	});

	it('matches an accented password in either Unicode form, so the keyboard that typed it does not matter', async () => {
		const composed = 'contrase\u00f1a segura';
		const decomposed = 'contrasen\u0303a segura';

		assert.notEqual(composed, decomposed);
		assert.equal(await verifyPassword(decomposed, await hashPassword(composed)), true);
		assert.equal(await verifyPassword(composed, await hashPassword(decomposed)), true);
	});

	it('never accepts an empty password, even against a hash made from one', async () => {
		assert.equal(await verifyPassword('', await hashPassword('')), false);
		assert.equal(await verifyPassword('   ', await hashPassword('   ')), false);
	});

	it('refuses everything against a malformed stored hash', async () => {
		const password = generatePassword();

		assert.equal(await verifyPassword(password, 'not-a-hash'), false);
		assert.equal(await verifyPassword(password, ''), false);
	});
});

describe('admin accounts', () => {
	it('reads the ADMINS var as an object or as JSON text', async () => {
		const hash = await hashPassword(generatePassword());

		assert.deepEqual([...parseAdminAccounts({ angel: hash })], [['angel', hash]]);
		assert.deepEqual([...parseAdminAccounts(JSON.stringify({ angel: hash }))], [['angel', hash]]);
	});

	it('skips entries with an invalid username or hash, and reads anything else as no accounts', async () => {
		const hash = await hashPassword(generatePassword());

		assert.deepEqual([...parseAdminAccounts({ angel: hash, 'Bad Name': hash, beto: 'plain-password', carla: 7 })], [['angel', hash]]);
		assert.equal(parseAdminAccounts(undefined).size, 0);
		assert.equal(parseAdminAccounts('').size, 0);
		assert.equal(parseAdminAccounts('{not json').size, 0);
		assert.equal(parseAdminAccounts([hash]).size, 0);
	});
});

describe('admin sessions', () => {
	let t: TestDb;
	let password: string;
	let accounts: ReadonlyMap<string, string>;
	const address = '203.0.113.7';

	before(async () => {
		t = await createTestDb();
		password = generatePassword();
		accounts = parseAdminAccounts({ angel: await hashPassword(password) });
	});
	after(async () => { await t.dispose(); });
	beforeEach(async () => { await clearTables(t.db); });

	async function failedAttempts(): Promise<number> {
		return (await t.db.prepare('SELECT COUNT(*) AS n FROM admin_sign_in_attempts WHERE succeeded = 0').first<number>('n')) ?? 0;
	}

	it('signs in with the right password, opens a session for the username and audits it', async () => {
		const result = await signIn(t.db, accounts, { username: ' Angel ', password, clientAddress: address });

		assert.equal(result.ok, true);
		if (!result.ok) return;
		assert.equal(await sessionUser(t.db, accounts, result.token), 'angel');
		assert.deepEqual(await auditActions(t.db), ['admin.signed_in']);
		const actor = await t.db.prepare('SELECT actor FROM audit_log').first<string>('actor');
		assert.equal(actor, 'angel');
		const stored = await t.db.prepare('SELECT token_hash FROM admin_sessions').first<string>('token_hash');
		assert.notEqual(stored, result.token);
	});

	it('refuses a wrong password or an unknown username without opening a session', async () => {
		const wrong = await signIn(t.db, accounts, { username: 'angel', password: generatePassword(), clientAddress: address });
		const unknown = await signIn(t.db, accounts, { username: 'nobody', password, clientAddress: address });

		assert.deepEqual(wrong, { ok: false, reason: 'wrong_credentials' });
		assert.deepEqual(unknown, { ok: false, reason: 'wrong_credentials' });
		assert.equal(await t.db.prepare('SELECT COUNT(*) AS n FROM admin_sessions').first<number>('n'), 0);
		assert.equal(await failedAttempts(), 2);
		assert.deepEqual(await auditActions(t.db), []);
	});

	it(`blocks an address after ${MAX_FAILED_SIGN_INS} failures, even with the right password, but not other addresses`, async () => {
		for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) {
			await signIn(t.db, accounts, { username: 'angel', password: generatePassword(), clientAddress: address });
		}

		assert.deepEqual(
			await signIn(t.db, accounts, { username: 'angel', password, clientAddress: address }),
			{ ok: false, reason: 'too_many_attempts' },
		);
		assert.equal(await failedAttempts(), MAX_FAILED_SIGN_INS);
		assert.equal((await signIn(t.db, accounts, { username: 'angel', password, clientAddress: '198.51.100.2' })).ok, true);
	});

	it('forgets old failures: they stop counting after the window and a success clears them', async () => {
		for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) {
			await signIn(t.db, accounts, { username: 'angel', password: generatePassword(), clientAddress: address });
		}
		await t.db.prepare("UPDATE admin_sign_in_attempts SET attempted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-16 minutes')").run();

		assert.equal((await signIn(t.db, accounts, { username: 'angel', password, clientAddress: address })).ok, true);
		assert.equal(await failedAttempts(), 0);
	});

	it('does not accept a missing, malformed, unknown or expired session, or one whose admin was removed', async () => {
		const result = await signIn(t.db, accounts, { username: 'angel', password, clientAddress: address });
		if (!result.ok) throw new Error('sign-in failed');

		assert.equal(await sessionUser(t.db, accounts, undefined), null);
		assert.equal(await sessionUser(t.db, accounts, 'not a token'), null);
		assert.equal(await sessionUser(t.db, accounts, 'AAAAAAAAAAAAAAAAAAAAAA'), null);
		assert.equal(await sessionUser(t.db, new Map(), result.token), null);

		await t.db.prepare("UPDATE admin_sessions SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 second')").run();
		assert.equal(await sessionUser(t.db, accounts, result.token), null);
	});

	it('ends open sessions when the admin gets a new password', async () => {
		const result = await signIn(t.db, accounts, { username: 'angel', password, clientAddress: address });
		if (!result.ok) throw new Error('sign-in failed');

		const rotated = parseAdminAccounts({ angel: await hashPassword(generatePassword()) });

		assert.equal(await sessionUser(t.db, rotated, result.token), null);
		assert.equal(await sessionUser(t.db, accounts, result.token), 'angel');
	});

	it('signs out: the session stops working and the sign-out is audited', async () => {
		const result = await signIn(t.db, accounts, { username: 'angel', password, clientAddress: address });
		if (!result.ok) throw new Error('sign-in failed');

		await signOut(t.db, result.token, 'angel');

		assert.equal(await sessionUser(t.db, accounts, result.token), null);
		assert.deepEqual(await auditActions(t.db), ['admin.signed_in', 'admin.signed_out']);
	});

	it('answers the sign-in form with the right status and message', async () => {
		const form = (username: string, pass: string) => {
			const data = new FormData();
			data.set('username', username);
			data.set('password', pass);
			return data;
		};

		assert.deepEqual(await handleLoginForm(t.db, new Map(), form('angel', password), address), {
			ok: false, status: 503, message: 'Todavía no hay cuentas de administrador configuradas.',
		});
		assert.deepEqual(await handleLoginForm(t.db, accounts, form('', ''), address), {
			ok: false, status: 400, message: 'Escribe tu usuario y tu contraseña.',
		});
		assert.deepEqual(await handleLoginForm(t.db, accounts, form('angel', generatePassword()), address), {
			ok: false, status: 401, message: 'Usuario o contraseña incorrectos.',
		});
		for (let i = 1; i < MAX_FAILED_SIGN_INS; i++) await handleLoginForm(t.db, accounts, form('angel', 'x'), address);
		assert.deepEqual(await handleLoginForm(t.db, accounts, form('angel', password), address), {
			ok: false, status: 429, message: 'Demasiados intentos fallidos. Espera 15 minutos e inténtalo de nuevo.',
		});
		const success = await handleLoginForm(t.db, accounts, form('angel', password), '198.51.100.2');
		assert.equal(success.ok, true);
	});

	it('answers a sign-in body that is not a form with 400, not an error', async () => {
		const request = new Request('https://example.com/admin/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ username: 'angel', password }),
		});

		assert.deepEqual(await handleLoginForm(t.db, accounts, await readLoginForm(request), address), {
			ok: false, status: 400, message: 'Escribe tu usuario y tu contraseña.',
		});
	});
});

describe('admin guard', () => {
	const signedIn = async () => 'angel';
	const signedOut = async () => null;

	it('protects the /admin routes, including encoded and differently cased paths', () => {
		assert.equal(isAdminRequest('/admin', '/'), true);
		assert.equal(isAdminRequest('/admin/tables', '/admin/tables'), true);
		assert.equal(isAdminRequest('/%61dmin', '/404'), true);
		assert.equal(isAdminRequest('/ADMIN/', '/404'), true);
		assert.equal(isAdminRequest('/x', '/admin/invitations/[id]'), true);
		assert.equal(isAdminRequest('/administracion', '/404'), false);
		assert.equal(isAdminRequest('/', '/'), false);
		assert.equal(isAdminRequest('/api/health', '/api/health'), false);
	});

	it('lets a signed-in admin through as that admin', async () => {
		assert.deepEqual(
			await gateAdminRequest({ routePattern: '/admin/tables', method: 'POST', devBypass: false, resolveUser: signedIn }),
			{ kind: 'allow', user: 'angel' },
		);
	});

	it('sends a signed-out page visit to the sign-in page and refuses any other signed-out request', async () => {
		assert.deepEqual(
			await gateAdminRequest({ routePattern: '/admin', method: 'GET', devBypass: false, resolveUser: signedOut }),
			{ kind: 'sign_in' },
		);
		assert.deepEqual(
			await gateAdminRequest({ routePattern: '/admin/tables', method: 'POST', devBypass: false, resolveUser: signedOut }),
			{ kind: 'forbidden' },
		);
		assert.equal(SIGN_IN_PATH, '/admin/login');
	});

	it('always opens the sign-in page, without an admin identity', async () => {
		for (const method of ['GET', 'POST']) {
			assert.deepEqual(
				await gateAdminRequest({ routePattern: '/admin/login', method, devBypass: false, resolveUser: signedOut }),
				{ kind: 'allow', user: null },
			);
		}
	});

	it('opens the panel as the local admin only when the dev bypass is on', async () => {
		assert.deepEqual(
			await gateAdminRequest({ routePattern: '/admin', method: 'GET', devBypass: true, resolveUser: signedOut }),
			{ kind: 'allow', user: DEV_ADMIN_USER },
		);
	});
});

describe('admin:password script', () => {
	const run = promisify(execFile);
	const script = fileURLToPath(new URL('../scripts/admin-password.ts', import.meta.url));

	it('prints a generated password once and the ADMINS line holding only its hash', async () => {
		const { stdout } = await run(process.execPath, [script, 'Carla']);

		const password = stdout.match(/^ {4}([a-z0-9-]{23})$/m)?.[1];
		const entry = stdout.match(/^ {4}"carla": "(sha256\$[^"]+)"$/m)?.[1];
		assert.ok(password && entry, stdout);
		assert.match(password, GENERATED_SHAPE);
		assert.equal(await verifyPassword(password, entry), true);
		assert.equal(stdout.split(password).length - 1, 1);
	});

	it('hashes a password given as the second argument, without printing it, and warns that a chosen password can be guessed', async () => {
		const chosen = 'mi-clave-2026';
		const { stdout } = await run(process.execPath, [script, 'carla', chosen]);

		const entry = stdout.match(/^ {4}"carla": "(sha256\$[^"]+)"$/m)?.[1];
		assert.ok(entry, stdout);
		assert.equal(await verifyPassword(chosen, entry), true);
		assert.equal(stdout.includes(chosen), false);
		assert.match(stdout, /public/);
	});

	it('refuses an invalid username, an empty chosen password or a password split into several arguments, with its usage and exit code 1', async () => {
		for (const args of [['Bad Name'], ['carla', '   '], ['carla', ''], ['carla', 'mi', 'clave']]) {
			await assert.rejects(run(process.execPath, [script, ...args]), (error: { code?: number; stderr?: string }) => {
				assert.equal(error.code, 1);
				assert.match(error.stderr ?? '', /Usage: npm run admin:password -- <username> \[password\]/);
				return true;
			});
		}
	});
});
