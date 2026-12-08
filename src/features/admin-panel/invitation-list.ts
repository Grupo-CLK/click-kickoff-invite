import { isInvitationStatus, type InvitationStatus, type InvitationSummary } from '../invitations/invitation-repository.ts';

export type ListFilter = { status: InvitationStatus | 'all'; query: string };

/** The status and search text of the invitations list, from its query string. */
export function parseListFilter(params: URLSearchParams): ListFilter {
	const status = params.get('status');
	return {
		status: isInvitationStatus(status) ? status : 'all',
		query: (params.get('q') ?? '').trim().slice(0, 80),
	};
}

/** Lowercase text without accents, so "jose" finds "José". */
function fold(text: string): string {
	return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

export function filterInvitations(invitations: InvitationSummary[], filter: ListFilter): InvitationSummary[] {
	const needle = fold(filter.query);
	return invitations.filter((invitation) => {
		if (filter.status !== 'all' && invitation.status !== filter.status) return false;
		return needle === '' || fold(`${invitation.guestName} ${invitation.email}`).includes(needle);
	});
}

export type InvitationSummaryTotals = {
	invitations: number;
	peopleAttending: number;
	declined: number;
	pending: number;
	standby: number;
};

/** Tile numbers: invitations per status, and people (guest plus companions) of those attending. */
export function summarizeInvitations(invitations: InvitationSummary[]): InvitationSummaryTotals {
	const count = (status: InvitationStatus) => invitations.filter((invitation) => invitation.status === status).length;
	return {
		invitations: invitations.length,
		peopleAttending: invitations
			.filter((invitation) => invitation.status === 'attending')
			.reduce((total, invitation) => total + invitation.partySize, 0),
		declined: count('declined'),
		pending: count('pending'),
		standby: count('standby'),
	};
}
