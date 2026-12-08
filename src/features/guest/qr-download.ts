import { findInvitationByToken, listParty, type PartyMember } from './guest-repository.ts';
import { passQrSvg } from './pass-qr.ts';

/** Side of the downloaded SVG; the viewBox keeps it sharp at any size. */
const DOWNLOAD_SIDE = 512;

function notFound(): Response {
	return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

function fileName(fullName: string): string {
	const slug = fullName
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40);
	return `codigo-qr-${slug || 'invitado'}.svg`;
}

/**
 * The QR of one person as a downloadable SVG. Same guard as the pass: the
 * link token must exist, its invitation must be attending, and the attendee
 * (`pass`, default the host) must belong to that invitation. Anything else is
 * a plain 404 that says nothing about which part failed.
 */
export async function qrDownloadResponse(db: D1Database, token: string | undefined, pass: string | null): Promise<Response> {
	const invitation = await findInvitationByToken(db, token);
	if (!invitation || invitation.status !== 'attending') return notFound();

	const party = await listParty(db, invitation.id);
	let member: PartyMember | undefined = party[0];
	if (pass !== null) {
		if (!/^[1-9]\d{0,8}$/.test(pass)) return notFound();
		member = party.find((candidate) => candidate.id === Number(pass));
	}
	if (!member) return notFound();

	const svg = passQrSvg(member.qrCode).replace(
		/^<svg xmlns="([^"]+)" /,
		`<svg xmlns="$1" width="${DOWNLOAD_SIDE}" height="${DOWNLOAD_SIDE}" `,
	);
	return new Response(svg, {
		headers: {
			'Content-Type': 'image/svg+xml; charset=utf-8',
			'Content-Disposition': `attachment; filename="${fileName(member.fullName)}"`,
			'Cache-Control': 'no-store',
		},
	});
}
