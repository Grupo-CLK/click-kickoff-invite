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
 * Which screen a guest sees, by the first rule that applies:
 * - Attending: the menu or the program when asked for; the companions screen
 *   when a view session exists and the invitation allows companions; else the
 *   pass. An attending guest never spends an open.
 * - No view session (only opening the envelope starts one): the envelope while
 *   opens remain, else the used-up screen.
 * - With a session: standby; declined (on the declined step); pending on the
 *   intro step, then on the video step when a video is configured; otherwise
 *   the convocatoria.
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
