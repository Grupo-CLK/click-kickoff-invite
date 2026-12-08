import type { InvitationStatus } from '../invitations/invitation-repository.ts';

/** Where the guest is inside the flow, carried in the `step` query after a redirect. */
export const GUEST_STEPS = ['intro', 'video', 'companions', 'declined', 'menu', 'program'] as const;
export type GuestStep = (typeof GUEST_STEPS)[number];

export function isGuestStep(value: unknown): value is GuestStep {
	return typeof value === 'string' && (GUEST_STEPS as readonly string[]).includes(value);
}

export type GuestScreen =
	| 'envelope'
	| 'opens_used_up'
	| 'intro'
	| 'video'
	| 'convocatoria'
	| 'standby'
	| 'declined'
	| 'companions'
	| 'pass'
	| 'menu'
	| 'program';

export type GuestScreenInput = {
	status: InvitationStatus;
	openCount: number;
	maxOpens: number;
	hasSession: boolean;
	step: GuestStep | null;
	maxCompanions: number;
	videoConfigured: boolean;
};

/**
 * Which screen a guest sees. An attending guest always gets the pass, which
 * they show at the door and never spends an open, or the main menu and the
 * program it links to. Anyone else needs a view
 * session, which only opening the envelope starts; without one they see the
 * envelope while opens remain and the used-up screen afterwards.
 */
export function resolveGuestScreen(input: GuestScreenInput): GuestScreen {
	const { status, step, hasSession } = input;
	if (status === 'attending') {
		if (step === 'menu' || step === 'program') return step;
		return hasSession && step === 'companions' && input.maxCompanions > 0 ? 'companions' : 'pass';
	}
	if (!hasSession) return input.openCount < input.maxOpens ? 'envelope' : 'opens_used_up';
	if (status === 'standby') return 'standby';
	if (status === 'declined' && step === 'declined') return 'declined';
	if (status === 'pending' && step === 'intro') return 'intro';
	if (status === 'pending' && step === 'video' && input.videoConfigured) return 'video';
	return 'convocatoria';
}
