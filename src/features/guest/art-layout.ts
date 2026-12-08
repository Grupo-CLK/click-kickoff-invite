/**
 * Geometry of the exported Figma art. Every box is `[left, top, width, height]`
 * in percent of the design (MKT's exported frame), so an overlay placed with it
 * tracks the drawn element at every size. The boxes come from the Figma
 * metadata and from measuring the drawn buttons on the pixels.
 */
export type Box = readonly [left: number, top: number, width: number, height: number];
/** A point in percent of the design. */
export type Point = readonly [x: number, y: number];
/**
 * An art file served from `public/guest/art/`. `design` is the band of rows that
 * holds MKT's frame, pixel for pixel. The portrait art is taller than its design:
 * the scene was extended above and below it (generated, then faded into the
 * frame's edges) so it fills a phone screen. Only that extension is ever cropped.
 */
export type ArtImage = { src: string; width: number; height: number; design: { top: number; height: number } };
export type SlotBoxes = { portrait: Box | null; landscape: Box | null };

type ArtScreen = {
	portrait: ArtImage;
	landscape: ArtImage;
	slots: Record<string, SlotBoxes>;
	/** Where the screen's opening animation pushes in from; the center when omitted. */
	focus?: { portrait: Point; landscape: Point };
};

const art = (name: string, width: number, height: number, design = { top: 0, height }): ArtImage => ({
	src: `/guest/art/${name}.webp`,
	width,
	height,
	design,
});

// MKT's 1170 × 1740 portrait frame inside a 1170 × 2532 art (about 9:19.5, a phone screen).
const PORTRAIT_DESIGN = { top: 396, height: 1740 };

export const ART_SCREENS = {
	expediente: {
		portrait: art('expediente-vertical', 1170, 2532, PORTRAIT_DESIGN),
		// Cropped to the opaque frame of the export (the PNG has transparent margins).
		landscape: art('expediente-horizontal', 2384, 1513),
		slots: {
			open: { portrait: [16.92, 71.72, 70.43, 11.15], landscape: [31.91, 81.42, 36.34, 14.42] },
		},
		// Center of the drawn wax seal, measured on the pixels.
		focus: { portrait: [50.5, 45.5], landscape: [48.5, 34] },
	},
	convocatoria: {
		portrait: art('convocatoria-vertical', 1170, 2532, PORTRAIT_DESIGN),
		landscape: art('convocatoria-horizontal', 2400, 1491),
		slots: {
			yes: { portrait: [8.4, 60.8, 41.4, 14.8], landscape: [51.2, 76.2, 22.8, 19.5] },
			no: { portrait: [50.7, 61.0, 40.3, 14.4], landscape: [74.5, 76.4, 22.2, 19.0] },
		},
	},
	pase: {
		portrait: art('pase-vertical', 1170, 2532, PORTRAIT_DESIGN),
		landscape: art('pase-horizontal', 2400, 1491),
		slots: {
			// The drawn name line is blank in the export; these sit under "INVITACIÓN INDIVIDUAL".
			name: { portrait: [21.2, 31.0, 58.3, 3.6], landscape: [34.3, 41.4, 32.1, 5.8] },
			// Exactly the drawn sample QR (a square, quiet zone included).
			qr: { portrait: [34.96, 37.24, 28.29, 19.02], landscape: [27.92, 49.9, 15.54, 25.02] },
			google: { portrait: [28.03, 58.62, 15.21, 4.31], landscape: [24.12, 78.0, 8.38, 5.7] },
			cal: { portrait: [44.87, 58.62, 10.51, 4.31], landscape: [33.38, 78.0, 5.79, 5.7] },
			outlook: { portrait: [56.84, 58.62, 15.21, 4.31], landscape: [39.96, 78.0, 8.33, 5.7] },
			// Drawn only in the landscape art.
			send: { portrait: null, landscape: [85.0, 78.81, 14.3, 3.82] },
			close: { portrait: null, landscape: [88.25, 83.7, 8.1, 3.96] },
		},
	},
} as const satisfies Record<string, ArtScreen>;

export type ArtScreenName = keyof typeof ART_SCREENS;

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** A box measured in percent of the design, in percent of the whole art file. */
function inArt(image: ArtImage, [left, top, width, height]: Box): Box {
	const scale = image.design.height / image.height;
	const offset = (image.design.top / image.height) * 100;
	return [left, round3(offset + top * scale), width, round3(height * scale)];
}

/**
 * Inline custom properties and attributes that place an element over a drawn
 * one. `guest.css` reads `--pl/--pt/--pw/--ph` in portrait and `--ll/--lt/--lw/--lh`
 * in landscape, in percent of the art file; `data-only` hides an element in the
 * orientation that lacks it.
 */
export function slotAttrs<S extends ArtScreenName>(screen: S, slot: keyof (typeof ART_SCREENS)[S]['slots'] & string, className = '') {
	const art: ArtScreen = ART_SCREENS[screen];
	const boxes = (art.slots as Record<string, SlotBoxes>)[slot] as SlotBoxes;
	const portrait = boxes.portrait && inArt(art.portrait, boxes.portrait);
	const landscape = boxes.landscape && inArt(art.landscape, boxes.landscape);
	const vars: string[] = [];
	if (portrait) vars.push(`--pl:${portrait[0]}%`, `--pt:${portrait[1]}%`, `--pw:${portrait[2]}%`, `--ph:${portrait[3]}%`);
	if (landscape) vars.push(`--ll:${landscape[0]}%`, `--lt:${landscape[1]}%`, `--lw:${landscape[2]}%`, `--lh:${landscape[3]}%`);
	const only = portrait && landscape ? undefined : portrait ? 'portrait' : 'landscape';
	return { class: `slot ${className}`.trim(), style: vars.join(';'), 'data-only': only };
}

const CENTER: Point = [50, 50];

const EDGES = ['top', 'bottom', 'left', 'right'] as const;

/**
 * The strip of pixels along one edge of an art, as its own small image. The
 * stage stretches it outwards so the scene continues past the art on a screen
 * of another shape. Made from the art with ffmpeg, e.g. the top one:
 * `crop=iw:6:0:0,scale=256:2:flags=area`.
 */
function edgeUrl(image: ArtImage, edge: (typeof EDGES)[number]): string {
	return image.src.replace('/guest/art/', '/guest/art/edges/').replace('.webp', `-${edge}.webp`);
}

/**
 * Inline custom properties of a stage: for each orientation the ratio of the
 * art and of its design (`--fit`, which the stage keeps whole on screen), its
 * edge strips and, in percent of it, the point its opening animation pushes in
 * from. `guest.css` picks the portrait (`-p`) or landscape (`-l`) values.
 */
export function stageStyle(screen: ArtScreenName): string {
	const { portrait, landscape, focus }: ArtScreen = ART_SCREENS[screen];
	const ratio = (image: ArtImage) => (image.width / image.height).toFixed(6);
	const fit = (image: ArtImage) => (image.width / image.design.height).toFixed(6);
	const point = (image: ArtImage, [x, y]: Point) => inArt(image, [x, y, 0, 0]);
	const [px, py] = point(portrait, focus?.portrait ?? CENTER);
	const [lx, ly] = point(landscape, focus?.landscape ?? CENTER);
	return [
		`--ratio-portrait:${ratio(portrait)}`,
		`--ratio-landscape:${ratio(landscape)}`,
		`--fit-portrait:${fit(portrait)}`,
		`--fit-landscape:${fit(landscape)}`,
		`--focus-px:${px}%`,
		`--focus-py:${py}%`,
		`--focus-lx:${lx}%`,
		`--focus-ly:${ly}%`,
		...EDGES.map((edge) => `--edge-${edge}-p:url(${edgeUrl(portrait, edge)})`),
		...EDGES.map((edge) => `--edge-${edge}-l:url(${edgeUrl(landscape, edge)})`),
	].join(';');
}

/**
 * Attributes that make the layout script fetch another screen's art ahead of
 * time, in the orientation the device is in, so the next screen enters at once.
 */
export function preloadAttrs(screen: ArtScreenName) {
	const { portrait, landscape } = ART_SCREENS[screen];
	return { 'data-preload': portrait.src, 'data-preload-landscape': landscape.src };
}

/** Joins the non-empty parts as sentences with exactly one period each, for text read by a screen reader. */
export function asSentences(parts: string[]): string {
	return parts
		.map((part) => part.trim().replace(/\.+$/, ''))
		.filter((part) => part !== '')
		.map((part) => `${part}.`)
		.join(' ');
}

/** The name as the pass writes it: upper case, one line, single spaces. */
export function passNameLabel(fullName: string): string {
	return fullName.trim().replace(/\s+/g, ' ').toLocaleUpperCase('es-MX');
}

// Advance widths of Lato Black (weight 900) in em, measured in Chromium at 1000px.
const LATO_BLACK_EM: Record<string, number> = {
	' ': 0.193, A: 0.737, B: 0.656, C: 0.657, D: 0.742, E: 0.565, F: 0.557, G: 0.712, H: 0.756, I: 0.32, J: 0.43,
	K: 0.714, L: 0.519, M: 0.939, N: 0.756, O: 0.8, P: 0.638, Q: 0.8, R: 0.665, S: 0.542, T: 0.599, U: 0.726,
	V: 0.737, W: 1.071, X: 0.712, Y: 0.677, Z: 0.61, Á: 0.737, É: 0.565, Í: 0.32, Ó: 0.8, Ú: 0.726, Ü: 0.726,
	Ñ: 0.756, '.': 0.236, '-': 0.37, "'": 0.245, '’': 0.236, ',': 0.236,
};
const LATO_BLACK_DIGIT_EM = 0.58;
const LATO_BLACK_DEFAULT_EM = 0.8;

/**
 * Width of the label in em at Lato Black, so the page can size the font to
 * `box width / em` and the name always fits on one line. Characters not in the
 * table count as wide.
 */
export function passNameWidthEm(label: string): number {
	let total = 0;
	for (const char of label) total += LATO_BLACK_EM[char] ?? (/\d/.test(char) ? LATO_BLACK_DIGIT_EM : LATO_BLACK_DEFAULT_EM);
	return Math.max(total, 1);
}
