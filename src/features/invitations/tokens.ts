/**
 * Unguessable token for personalized links and QR codes:
 * 16 random bytes (128 bits) encoded as base64url without padding.
 */
export function generateSecretToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
