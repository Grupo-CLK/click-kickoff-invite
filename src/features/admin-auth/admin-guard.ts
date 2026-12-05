export const SIGN_IN_PATH = '/admin/login';

/** Identity of the panel under `astro dev` when no admin account is configured. */
export const DEV_ADMIN_USER = 'dev';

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

export type AdminGate = { kind: 'allow'; user: string | null } | { kind: 'sign_in' } | { kind: 'forbidden' };

type GateInput = {
	routePattern: string;
	method: string;
	/** True only under `astro dev` with no admin account configured. */
	devBypass: boolean;
	resolveUser: () => Promise<string | null>;
};

/**
 * Decides an admin request. The sign-in page is always open, without an
 * identity; everything else needs a signed-in admin. A signed-out page visit
 * is sent to the sign-in page and any other signed-out request is refused.
 */
export async function gateAdminRequest(input: GateInput): Promise<AdminGate> {
	if (input.routePattern === SIGN_IN_PATH) return { kind: 'allow', user: null };
	if (input.devBypass) return { kind: 'allow', user: DEV_ADMIN_USER };
	const user = await input.resolveUser();
	if (user) return { kind: 'allow', user };
	return input.method === 'GET' || input.method === 'HEAD' ? { kind: 'sign_in' } : { kind: 'forbidden' };
}
