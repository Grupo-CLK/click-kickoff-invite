/**
 * Creates the `ADMINS` line for an admin account. Without a password it
 * generates one and prints it once; with a password it hashes that one and
 * does not print it. Only the hash goes into wrangler.jsonc.
 *
 * Usage: npm run admin:password -- <username> [password]
 */
import { USERNAME_PATTERN } from '../src/features/admin-auth/admin-accounts.ts';
import { generatePassword, hashPassword } from '../src/features/admin-auth/passwords.ts';

const username = (process.argv[2] ?? '').trim().toLowerCase();
const chosen = process.argv[3];
// A password with spaces has to be quoted: several arguments would hash only its first word.
if (!USERNAME_PATTERN.test(username) || (chosen !== undefined && chosen.trim() === '') || process.argv.length > 4) {
	console.error('Usage: npm run admin:password -- <username> [password]');
	console.error('The username uses lowercase letters, digits, ".", "_" or "-", up to 40 characters.');
	console.error('Leave the password out to get a generated one; a password you give cannot be empty, and needs quotes if it has spaces.');
	process.exit(1);
}

const password = chosen ?? generatePassword();
const hash = await hashPassword(password);
const intro =
	chosen === undefined
		? `Password for ${username} (shown only now; give it to them privately):

    ${password}
`
		: `Hash of the password you chose for ${username}. The repository is public, so anyone can test
guesses against this hash: a name, a date or a common word is found at once.
`;
console.log(`${intro}
Add this line inside "ADMINS" in wrangler.jsonc, then merge to main:

    "${username}": "${hash}"
`);
