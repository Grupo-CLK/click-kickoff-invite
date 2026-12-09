import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDedupe } from '../src/features/check-in/client/dedupe.ts';
import { generateSecretToken, isSecretToken } from '../src/features/tokens/secret-token.ts';

describe('scanner duplicate filter', () => {
	function clock(start = 1_000_000) {
		let time = start;
		return { now: () => time, advance: (ms: number) => { time += ms; } };
	}

	it('accepts a first read and rejects the same text inside the window', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		assert.equal(dedupe.accept('A'), true);
		c.advance(1000);
		assert.equal(dedupe.accept('A'), false);
	});

	it('restarts the timer on every rejected read, so a held code never posts again', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		assert.equal(dedupe.accept('A'), true);
		c.advance(4000);
		assert.equal(dedupe.accept('A'), false);
		c.advance(4000);
		assert.equal(dedupe.accept('A'), false, '8 s after the first read but 4 s after the last');
		c.advance(5000);
		assert.equal(dedupe.accept('A'), true);
	});

	it('accepts a different text at once, and the same text again after the window', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		assert.equal(dedupe.accept('A'), true);
		assert.equal(dedupe.accept('B'), true);
		assert.equal(dedupe.accept('A'), false);
		c.advance(5000);
		assert.equal(dedupe.accept('A'), true);
	});

	it('forgets a text so it can be read again immediately', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		dedupe.accept('A');
		dedupe.forget('A');
		assert.equal(dedupe.accept('A'), true);
	});

	it('forgets a text only once it has been out of view long enough', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		dedupe.accept('A');
		c.advance(300);
		dedupe.forgetWhenAway('A', 1500);
		c.advance(120);
		assert.equal(dedupe.accept('A'), false, 'still in view right after the failure');
		c.advance(1000);
		assert.equal(dedupe.accept('A'), false, 'reads every second keep it in view');
		c.advance(1000);
		assert.equal(dedupe.accept('A'), false, 'two seconds since the first read, one since the last');
		c.advance(1500);
		assert.equal(dedupe.accept('A'), true, 'out of view for 1.5 s, so it is a new scan');
		assert.equal(dedupe.accept('A'), false, 'and the normal window applies again');
	});

	it('lets a forgotten-when-away text through at once when it was never read again', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		dedupe.forgetWhenAway('B', 1500);
		c.advance(1600);
		assert.equal(dedupe.accept('B'), true);
	});

	it('refreshes the last-seen time when an answer arrives, so a slow answer does not repeat the post', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		assert.equal(dedupe.accept('A'), true);
		// The request takes 7 s; reads that arrive meanwhile are dropped before the filter.
		c.advance(7000);
		dedupe.touch('A');
		c.advance(2000);
		assert.equal(dedupe.accept('A'), false, '9 s after the first read but 2 s after the answer');
		c.advance(5000);
		assert.equal(dedupe.accept('A'), true, 'out of view for the whole window');
	});

	it('does not remember a text that was never read when touched', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		dedupe.touch('A');
		assert.equal(dedupe.size(), 0);
		assert.equal(dedupe.accept('A'), true);
	});

	it('prunes entries older than the window', () => {
		const c = clock();
		const dedupe = createDedupe(5000, c.now);
		dedupe.accept('A');
		c.advance(6000);
		dedupe.accept('B');
		assert.equal(dedupe.size(), 1);
	});
});

describe('pass code shape used by the scanner', () => {
	it('accepts a generated token and rejects the wrong length or alphabet', () => {
		assert.equal(isSecretToken(generateSecretToken()), true);
		assert.equal(isSecretToken('a'.repeat(21)), false);
		assert.equal(isSecretToken('a'.repeat(23)), false);
		assert.equal(isSecretToken(`${'a'.repeat(21)}!`), false);
		assert.equal(isSecretToken(`${'a'.repeat(21)} `), false);
		assert.equal(isSecretToken('https://example.com'), false);
	});
});
