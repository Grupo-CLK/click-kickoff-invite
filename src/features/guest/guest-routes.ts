import { isPathUnder } from '../routing/path-area.ts';

/** Whether a request targets the guest link (`/i/...`); see `isPathUnder` for how paths are matched. */
export function isGuestRequest(pathname: string, routePattern: string): boolean {
	return isPathUnder('/i', pathname, routePattern);
}
