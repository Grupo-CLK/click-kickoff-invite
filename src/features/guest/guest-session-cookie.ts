/**
 * Name of the cookie that holds the view session of one invitation. It carries
 * the invitation id so two links opened in the same browser keep separate
 * sessions instead of overwriting each other's.
 */
export function guestViewCookieName(invitationId: number): string {
	return `__Host-guest_view_${invitationId}`;
}
