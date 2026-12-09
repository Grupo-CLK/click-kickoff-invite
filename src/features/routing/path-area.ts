/**
 * Whether a request targets the area under `prefix` (for example `/admin`).
 * Checks both the matched route and the decoded, lowercased path so encodings
 * or casing cannot reach a guarded route unguarded. A path that cannot be
 * decoded is treated as inside the area, so the guard fails closed.
 * `prefix` must be lowercase, start with "/" and have no trailing slash,
 * because the path is lowercased and compared to it as is.
 */
export function isPathUnder(prefix: string, pathname: string, routePattern: string): boolean {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return true;
	}
	const candidates = [decoded.toLowerCase().replace(/\/{2,}/g, '/'), routePattern.toLowerCase()];
	return candidates.some((path) => path === prefix || path.startsWith(`${prefix}/`));
}
