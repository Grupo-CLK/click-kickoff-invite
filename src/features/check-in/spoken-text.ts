// Pure text helpers for the spoken welcome; they have no imports so they stay
// testable in Node and usable in the browser.

const NAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'van', 'von', 'da', 'di']);
const MAX_SPOKEN_WORDS = 4;
const NO_TABLE_SENTENCE = 'Pasa con el personal de registro para que te asignen tu mesa.';

/** Text that is safe to read aloud: letters, marks, digits, spaces and ' . - only. */
export function spokenText(value: string): string {
	return value
		.normalize('NFC')
		.replace(/\s+/g, ' ')
		.replace(/[^\p{L}\p{M}0-9 '.-]/gu, '')
		.replace(/ {2,}/g, ' ')
		.trim();
}

function capitalize(word: string): string {
	return word.charAt(0).toLocaleUpperCase('es-MX') + word.slice(1);
}

/**
 * A name the voice reads naturally: an all-caps or all-lowercase name is
 * rewritten in title case (so it is not spelled out), "Ma." becomes "María",
 * and a long name keeps its first two words (a compound given name stays whole, and it never ends on a particle).
 */
export function spokenName(fullName: string): string {
	let name = spokenText(fullName);
	if (!/\p{Ll}/u.test(name) || !/\p{Lu}/u.test(name)) {
		name = name
			.toLocaleLowerCase('es-MX')
			.split(' ')
			.map((word, index) => (index > 0 && NAME_PARTICLES.has(word) ? word : capitalize(word)))
			.join(' ');
	}
	const words = name.split(' ').filter(Boolean);
	if (words[0] === 'Ma.' || words[0] === 'Ma') words[0] = 'María';
	return (words.length > MAX_SPOKEN_WORDS ? shortenName(words) : words).join(' ');
}

/** The first two words; when the second is a particle ("María del Carmen"), through the next word that is not one. */
function shortenName(words: string[]): string[] {
	let end = 2;
	if (NAME_PARTICLES.has(words[1].toLowerCase())) {
		while (end < words.length && NAME_PARTICLES.has(words[end - 1].toLowerCase())) end++;
	}
	const kept = words.slice(0, end);
	while (kept.length > 1 && NAME_PARTICLES.has(kept[kept.length - 1].toLowerCase())) kept.pop();
	return kept;
}

/** The table sentence of the welcome, or the instruction to see the registration staff when there is no table. */
export function tablePhrase(tableName: string | null): string {
	const name = tableName === null ? '' : spokenText(tableName);
	if (name === '') return NO_TABLE_SENTENCE;
	return /^mesa\b/i.test(name) ? `Tu mesa es la ${name}.` : `Tu mesa es la mesa ${name}.`;
}
