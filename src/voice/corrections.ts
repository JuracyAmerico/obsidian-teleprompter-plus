/**
 * Word corrections: what the recognizer writes for a word of the script, as the reader lists them in
 * Settings ("pablo = tableau"). A correction adds a second reading of the heard word. It never replaces
 * the first, so a script that really says "Pablo" still matches.
 */

import { foldWord } from './word-tokenizer'

/** Heard word to the script words it may stand for, both folded (case and accents off). */
export type Corrections = ReadonlyMap<string, readonly string[]>

export const NO_CORRECTIONS: Corrections = new Map()

/** "heard = script", one a line, one word on each side. Any other line is ignored. */
export function parseCorrections(list: string): Corrections {
	const corrections = new Map<string, string[]>()
	for (const line of list.split('\n')) {
		const sides = line.split('=').map(side => foldWord(side.trim()))
		if (sides.length !== 2 || !sides.every(side => /^[\p{L}\p{N}_]+$/u.test(side))) continue
		const [heard, script] = sides
		const known = corrections.get(heard) ?? []
		if (heard !== script && !known.includes(script)) corrections.set(heard, [...known, script])
	}
	return corrections
}
