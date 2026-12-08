/**
 * Splits a web-ready MP4 into the parts the Worker serves it from, because a
 * Workers static asset cannot be larger than 25 MiB and gets no Range support.
 * Prints the values to copy into src/features/media/teaser.ts.
 *
 * Usage: node scripts/video-parts.mjs <video.mp4> [name]
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const PART_SIZE = 4 * 1024 * 1024;
const OUT_DIR = new URL('../public/guest/video/', import.meta.url);

const [source, name = 'kickoff-teaser'] = process.argv.slice(2);
if (!source || !/^[a-z0-9-]+$/.test(name)) {
	console.error('Usage: node scripts/video-parts.mjs <video.mp4> [name]');
	console.error('The name uses lowercase letters, digits and "-".');
	process.exit(1);
}

const bytes = readFileSync(source);
mkdirSync(OUT_DIR, { recursive: true });
for (const file of readdirSync(OUT_DIR)) {
	if (file.startsWith(`${name}.`) && file.endsWith('.bin')) rmSync(new URL(file, OUT_DIR));
}
const parts = Math.ceil(bytes.length / PART_SIZE);
for (let index = 0; index < parts; index++) {
	const part = bytes.subarray(index * PART_SIZE, (index + 1) * PART_SIZE);
	writeFileSync(new URL(`${name}.${String(index).padStart(2, '0')}.bin`, OUT_DIR), part);
}
console.log(`${basename(source)} → ${parts} parts in public/guest/video/

    size: ${bytes.length},
    partSize: ${PART_SIZE},
    parts: ${parts},
`);
