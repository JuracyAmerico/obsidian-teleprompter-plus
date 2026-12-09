/**
 * Pauses in read-aloud (Américo, 2026-12-09: "how do we introduce pause on TTS, to make it more natural?").
 * A `[pause]` stage cue is real silence when read aloud, and every line is followed by a steady gap.
 * The silence is added by the player between sentences, so it costs no ElevenLabs characters and
 * works with every engine.
 */

/** A `[pause]` without a length. */
export const DEFAULT_PAUSE_MS = 1000
/** No cue asks for more than this, so a typo cannot stall the reading. */
export const MAX_PAUSE_MS = 10_000

/**
 * The silence a stage cue asks for, or null when the cue is not a pause (`[Trend]`, `[slow down]`).
 * `pause` · `pause 2s` · `pause 1.5 s` · `pause 800ms` · `short pause` (0.5 s) · `long pause` (2 s) · `beat` (0.5 s).
 * The cue may arrive with or without its brackets.
 */
export function pauseCueMs(cue: string): number | null {
	const c = cue.trim().replace(/^\[|\]$/g, '').trim().toLowerCase()
	if (c === 'beat' || c === 'short pause') return 500
	if (c === 'long pause') return 2000
	const m = /^pause(?:\s+(\d+(?:[.,]\d+)?)\s*(ms|s|sec|secs|seconds?)?)?$/.exec(c)
	if (!m) return null
	if (!m[1]) return DEFAULT_PAUSE_MS
	const n = Number(m[1].replace(',', '.'))
	const ms = m[2] === 'ms' ? n : n * 1000
	return Math.min(MAX_PAUSE_MS, Math.max(0, Math.round(ms)))
}

/**
 * Silence before sentence `index`: the line gap between any two sentences, plus whatever pause cues
 * sit before it. The first sentence of a reading starts at once.
 */
export function gapBeforeMs(pauseBeforeMs: readonly number[] | undefined, index: number, lineGapMs: number): number {
	if (index <= 0) return 0
	return Math.max(0, lineGapMs) + (pauseBeforeMs?.[index] ?? 0)
}

/**
 * True when a line ends its sentence. A prompter script breaks one sentence over short lines ("Five
 * years in sales operations / at Mars in Brazil."), and each line sent to the voice on its own came
 * back with a falling, finished tone and a stop mid-sentence (Américo, 2026-12-09: "seems not human
 * natural"). Lines that do not end a sentence are joined to the next before they are spoken.
 */
export function endsSentence(text: string): boolean {
	return /[.?!…:;]["'”’)\]]*$/.test(text.trim())
}
