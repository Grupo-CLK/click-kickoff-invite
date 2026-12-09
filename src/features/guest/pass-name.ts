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

/**
 * The visible text of each party tab, in the order given. A first name that is
 * unique in the party stands alone; members who share one get the initial of
 * their next name ("Carlos M."), and if even that collides the full name is
 * used. The guarantee: labels differ whenever the full names differ; two
 * members with the same full name get the same label.
 */
export function partyTabLabels(fullNames: string[]): string[] {
	const key = (text: string) => text.toLocaleLowerCase('es-MX');
	const parts = fullNames.map((fullName) => fullName.split(/\s+/).filter((part) => part !== ''));
	const first = parts.map((words) => words[0] ?? '');
	const count = (labels: string[], label: string) => labels.filter((other) => key(other) === key(label)).length;
	const withInitial = parts.map((words, index) => {
		if (count(first, first[index]!) < 2 || words.length < 2) return first[index]!;
		return `${first[index]} ${[...words[1]!][0]}.`;
	});
	return parts.map((words, index) => {
		if (count(first, first[index]!) < 2) return first[index]!;
		if (count(withInitial, withInitial[index]!) < 2) return withInitial[index]!;
		return words.join(' ');
	});
}
