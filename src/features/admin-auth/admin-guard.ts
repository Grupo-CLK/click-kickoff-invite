import {
	createAccessJwtVerifier,
	isValidAccessConfig,
	type AccessConfig,
	type AccessIdentity,
	type AccessJwtVerifier,
} from './access-jwt.ts';

export const DEV_ADMIN_EMAIL = 'dev@localhost';
export const ACCESS_ASSERTION_HEADER = 'Cf-Access-Jwt-Assertion';

type GuardOptions = {
	/** True only under `astro dev`: lets the panel open locally without Access. */
	allowDevIdentity: boolean;
	verify?: AccessJwtVerifier;
};

/**
 * Whether a request targets the admin panel. Checks both the matched route
 * and the decoded, lowercased path so encodings or casing cannot reach an
 * admin route unguarded. A path that cannot be decoded is treated as admin.
 */
export function isAdminRequest(pathname: string, routePattern: string): boolean {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return true;
	}
	const candidates = [decoded.toLowerCase().replace(/\/{2,}/g, '/'), routePattern.toLowerCase()];
	return candidates.some((path) => path === '/admin' || path.startsWith('/admin/'));
}

/**
 * Identity of the admin making the request, or null to deny it. Without a
 * valid Access configuration it fails closed, except for the local
 * development identity when the configuration is empty under `astro dev`.
 */
export async function authorizeAdminRequest(
	request: Request,
	config: AccessConfig,
	options: GuardOptions,
): Promise<AccessIdentity | null> {
	if (!isValidAccessConfig(config)) {
		const unconfigured = config.teamDomain === '' && config.audience === '';
		return options.allowDevIdentity && unconfigured ? { email: DEV_ADMIN_EMAIL } : null;
	}
	const token = request.headers.get(ACCESS_ASSERTION_HEADER);
	if (!token) return null;
	return (options.verify ?? verifierFor(config))(token);
}

const verifiers = new Map<string, AccessJwtVerifier>();

/** One verifier per configuration, so fetched keys are reused across requests. */
function verifierFor(config: AccessConfig): AccessJwtVerifier {
	const cacheKey = `${config.teamDomain} ${config.audience}`;
	let verifier = verifiers.get(cacheKey);
	if (!verifier) {
		verifier = createAccessJwtVerifier(config);
		verifiers.set(cacheKey, verifier);
	}
	return verifier;
}
