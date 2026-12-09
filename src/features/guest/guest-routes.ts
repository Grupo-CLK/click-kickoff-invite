/**
 * Whether a request targets the guest link (`/i/...`). Checks both the matched
 * route and the decoded, lowercased path, and treats a path that cannot be
 * decoded as a guest route, like the admin check does.
 */
export function isGuestRequest(pathname: string, routePattern: string): boolean {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return true;
	}
	const candidates = [decoded.toLowerCase().replace(/\/{2,}/g, '/'), routePattern.toLowerCase()];
	return candidates.some((path) => path === '/i' || path.startsWith('/i/'));
}
