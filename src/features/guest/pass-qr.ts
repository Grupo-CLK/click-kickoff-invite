import { renderSVG } from 'uqr';

/** White margin around the code, in modules: the QR standard asks for 4 so door scanners find it. */
export const QR_QUIET_ZONE_MODULES = 4;

/**
 * The attendee's QR code as an inline SVG, black on white with error
 * correction M. One SVG unit per module and no fixed size, so CSS sizes it.
 */
export function passQrSvg(code: string): string {
	return renderSVG(code, { ecc: 'M', border: QR_QUIET_ZONE_MODULES, pixelSize: 1, whiteColor: 'white', blackColor: 'black' });
}
