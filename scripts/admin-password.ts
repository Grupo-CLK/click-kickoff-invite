/**
 * Creates an admin password: prints it once, with the `ADMINS` line for
 * wrangler.jsonc that holds only its hash.
 *
 * Usage: npm run admin:password -- <username>
 */
import { USERNAME_PATTERN } from '../src/features/admin-auth/admin-accounts.ts';
import { generatePassword, hashPassword } from '../src/features/admin-auth/passwords.ts';

const username = (process.argv[2] ?? '').trim().toLowerCase();
if (!USERNAME_PATTERN.test(username)) {
	console.error('Usage: npm run admin:password -- <username>');
	console.error('The username uses lowercase letters, digits, ".", "_" or "-", up to 40 characters.');
	process.exit(1);
}

const password = generatePassword();
const hash = await hashPassword(password);
console.log(`Password for ${username} (shown only now; give it to them privately):

    ${password}

Add this line inside "ADMINS" in wrangler.jsonc, then merge to main:

    "${username}": "${hash}"
`);
