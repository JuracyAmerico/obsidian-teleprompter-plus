/**
 * Passages: several sentences spoken as one performance (ISC-240).
 *
 * Practice and Flow play the same recording, so a script is paid for once and switching between them
 * sends nothing. A passage is one ElevenLabs request; the times that come back with it say where each
 * sentence ends inside the audio. All of it is pure, so it is tested without a network or speakers.
 */

import type { TTSDocument } from './tts-types'

/** A longer passage makes the first wait longer (650 characters took 10.6 s on v4). */
export const PASSAGE_MAX_CHARS = 600

/** Silence kept after a sentence before the cut. */
const TAIL_SECONDS = 0.08

/** A sentence's place in the recording it belongs to. */
export interface PassagePart {
	/** The passage's sentences in spoken form, in order. */
	sentences: string[]
	/** Which of them this is. */
	position: number
	previousText?: string
	nextText?: string
}

/** ElevenLabs' character timing: each character sent, with when it starts and ends. */
export interface Alignment {
	characters: string[]
	character_start_times_seconds: number[]
	character_end_times_seconds: number[]
}

/** First and last sentence index of each passage, covering the whole document. */
export function passageRanges(doc: TTSDocument, maxChars = PASSAGE_MAX_CHARS): Array<[number, number]> {
	const ranges: Array<[number, number]> = []
	let start = 0
	let length = 0
	doc.allSentences.forEach((sentence, i) => {
		const breaks = i > start && (
			doc.sectionMap[i] !== doc.sectionMap[i - 1]
			|| (doc.pauseBeforeMs?.[i] ?? 0) > 0
			|| length + 1 + sentence.length > maxChars
		)
		if (breaks) {
			ranges.push([start, i - 1])
			start = i
			length = 0
		}
		length += (length ? 1 : 0) + sentence.length
	})
	if (doc.allSentences.length > 0) ranges.push([start, doc.allSentences.length - 1])
	return ranges
}

export function passageText(sentences: string[]): string {
	return sentences.join(' ')
}

/**
 * Where each sentence ends in the recording, in seconds; the last one ends with the recording, so it
 * has no cut. Null when the timing does not cover the text that was sent.
 *
 * The cut is made from the end of a sentence, never from the start of the next: a reported start runs
 * up to 0.3 s after the sound really begins, and cutting there lets the next word through.
 */
export function sentenceCuts(sentences: string[], alignment: Alignment | null | undefined): number[] | null {
	const characters = alignment?.characters
	const starts = alignment?.character_start_times_seconds
	const ends = alignment?.character_end_times_seconds
	if (!characters || !starts || !ends) return null
	if (characters.join('') !== passageText(sentences)) return null
	if (starts.length !== characters.length || ends.length !== characters.length) return null

	// One entry per UTF-16 unit, so a string offset finds its time whatever the characters are
	const startAt: number[] = []
	const endAt: number[] = []
	characters.forEach((character, i) => {
		for (let unit = 0; unit < character.length; unit++) {
			startAt.push(starts[i])
			endAt.push(ends[i])
		}
	})

	const cuts: number[] = []
	let offset = 0
	let previous = 0
	for (let i = 0; i < sentences.length - 1; i++) {
		const end = endAt[offset + sentences[i].length - 1]
		offset += sentences[i].length + 1
		// A delivery cue at the head of the next sentence is performed, not said: skip to its first word
		const cues = /^(?:\[[^\]]*\]\s*)*/.exec(sentences[i + 1])?.[0].length ?? 0
		const next = startAt[offset + (cues < sentences[i + 1].length ? cues : 0)]
		if (!Number.isFinite(end) || !Number.isFinite(next)) return null
		const middle = Math.max(end, (end + next) / 2)
		const cut = Math.max(previous, Math.min(end + TAIL_SECONDS, middle))
		cuts.push(cut)
		previous = cut
	}
	return cuts
}

/** Loudness is read in steps this long. */
const WINDOW_SECONDS = 0.01
/** Quieter than this share of the loudest moment counts as silence. */
const SILENCE_SHARE = 0.05
/** A shorter dip is a consonant, not a gap between sentences. */
const MIN_SILENCE_SECONDS = 0.12
/** How far a reported end can be from the real gap: v4 reports it up to half a second late. */
const REACH_SECONDS = 0.6

/**
 * The same cuts, each moved to the middle of the silence nearest to it in the sound itself. Reported
 * times drift with the model, and a cut a tenth of a second late lets the next word start before the
 * practice silence. A cut with no silence near it stays where it was.
 */
export function snapToSilence(cuts: number[], samples: Float32Array, sampleRate: number): number[] {
	const size = Math.max(1, Math.round(sampleRate * WINDOW_SECONDS))
	const levels: number[] = []
	for (let from = 0; from < samples.length; from += size) {
		const to = Math.min(samples.length, from + size)
		let sum = 0
		for (let i = from; i < to; i++) sum += samples[i] * samples[i]
		levels.push(Math.sqrt(sum / (to - from)))
	}
	const limit = levels.reduce((loudest, level) => Math.max(loudest, level), 0) * SILENCE_SHARE

	const gaps: Array<[number, number]> = []
	let quietFrom = -1
	for (let i = 0; i <= levels.length; i++) {
		const quiet = i < levels.length && levels[i] <= limit
		if (quiet && quietFrom < 0) quietFrom = i
		if (quiet || quietFrom < 0) continue
		const gap: [number, number] = [quietFrom * size / sampleRate, i * size / sampleRate]
		if (gap[1] - gap[0] >= MIN_SILENCE_SECONDS) gaps.push(gap)
		quietFrom = -1
	}

	let previous = 0
	return cuts.map(cut => {
		let best: number | null = null
		let nearest = REACH_SECONDS
		for (const [start, end] of gaps) {
			const away = Math.max(start - cut, cut - end, 0)
			const middle = (start + end) / 2
			if (away < nearest && middle > previous) {
				nearest = away
				best = middle
			}
		}
		previous = Math.max(previous, best ?? cut)
		return previous
	})
}

/**
 * A recording and its cuts as one block of bytes, so the audio store keeps them together and a half
 * saved passage cannot exist: 4 bytes of header length, the cuts as JSON, then the MP3.
 */
export function packPassage(audio: ArrayBuffer, cuts: number[]): ArrayBuffer {
	const header = new TextEncoder().encode(JSON.stringify(cuts))
	const packed = new Uint8Array(4 + header.length + audio.byteLength)
	new DataView(packed.buffer).setUint32(0, header.length)
	packed.set(header, 4)
	packed.set(new Uint8Array(audio), 4 + header.length)
	return packed.buffer
}

/** Null for bytes that are not a packed passage. */
export function unpackPassage(packed: ArrayBuffer): { audio: ArrayBuffer; cuts: number[] } | null {
	if (packed.byteLength < 4) return null
	const length = new DataView(packed).getUint32(0)
	if (4 + length >= packed.byteLength) return null
	try {
		const cuts: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(packed, 4, length)))
		if (!Array.isArray(cuts) || !cuts.every(cut => typeof cut === 'number')) return null
		return { audio: packed.slice(4 + length), cuts }
	} catch {
		return null
	}
}

export function base64ToBytes(base64: string): ArrayBuffer {
	const binary = atob(base64)
	const bytes = new Uint8Array(binary.length)
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
	return bytes.buffer
}
