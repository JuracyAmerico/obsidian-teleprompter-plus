/**
 * How read-aloud moves through a script (Américo, 2026-12-16).
 *   off       sentence by sentence, as it always was
 *   practice  one sentence, then silence for the reader to say it back
 *   flow      whole passages in one performance (ElevenLabs only)
 */

export type ReadingStyle = 'off' | 'practice' | 'flow'

/** What read-aloud is doing right now, for the badge and the remotes. */
export type ReadingPhase = 'speaking' | 'preparing' | 'your-turn'

export const READING_STYLES: readonly ReadingStyle[] = ['off', 'practice', 'flow']

export const READING_STYLE_LABELS: Readonly<Record<ReadingStyle, string>> = { off: 'Off', practice: 'Practice', flow: 'Flow' }

export const DEFAULT_PRACTICE_FACTOR = 1.3
/** Time to notice it is your turn, on top of saying the sentence. */
const PRACTICE_EXTRA_MS = 800
/** Characters a voice says in a second at normal speed, for engines that do not report a length. */
const CHARS_PER_SECOND = 14.5

export function isReadingStyle(value: unknown): value is ReadingStyle {
	return READING_STYLES.includes(value as ReadingStyle)
}

export function nextReadingStyle(style: ReadingStyle): ReadingStyle {
	return READING_STYLES[(READING_STYLES.indexOf(style) + 1) % READING_STYLES.length]
}

/** The silence after a sentence in practice. `spokenMs` is what the voice took, when the engine knows it. */
export function practiceWaitMs(sentence: string, spokenMs: number | undefined, rate: number, factor: number): number {
	const words = sentence.replace(/\[[^\]]*\]/g, '').trim()
	const spoken = spokenMs ?? (words.length / CHARS_PER_SECOND / (rate || 1)) * 1000
	return Math.round(spoken * factor + PRACTICE_EXTRA_MS)
}
