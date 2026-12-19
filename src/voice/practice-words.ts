/**
 * Words to practise: which words of the script the recognizer keeps writing down as something else.
 *
 * Pure: finding them in an utterance, adding them up by rehearsal, choosing what to show, and the file's
 * text. The file is kept in the plugin's own folder and holds the missed words, never the speech.
 */

import type { Corrections } from './corrections'
import { foldWord, tokenize } from './word-tokenizer'

export const PRACTICE_WORDS_FILE = 'practice-words.json'

/** How far back the list looks, in rehearsals that said the word. */
const REHEARSALS_KEPT = 10
/** Missed in fewer rehearsals than this is one bad moment, not a habit. */
const REHEARSALS_MISSED = 2
/** A longer list is not practised. His 22 recorded rehearsals gave 83 words. */
const WORDS_LISTED = 20
/** "a", "the", "and": recognizers swap these freely, and nobody needs to practise them. */
const MIN_WORD_LENGTH = 4
/** Words kept in the file; the ones heard longest ago go first. */
const WORDS_KEPT = 2000

/** One script word the reader said, as heard. */
export interface HeardWord {
	word: string
	/** What was written instead, or null when it was heard as written. */
	heardAs: string | null
	/** Its place among the script's words. */
	index: number
}

export interface Rehearsal {
	/** When it started, ISO 8601. */
	id: string
	missed: number
	right: number
}

export interface PracticeWord {
	word: string
	heardAs: Record<string, number>
	rehearsals: Rehearsal[]
	sentence: string
	notePath: string
}

export function wordsOf(text: string): string[] {
	return tokenize(text).filter(token => token.type === 'TOKEN').map(token => foldWord(token.value))
}

/**
 * The script words said in one utterance. A word counts only with the two script words before it and the
 * one after it heard as written: anywhere else the reader may simply have said something different.
 */
export function heardWords(utterance: string, script: readonly string[], corrections: Corrections): HeardWord[] {
	const heard = wordsOf(utterance)
	const places = new Map<string, number[]>()
	script.forEach((word, i) => {
		const known = places.get(word)
		if (known) known.push(i)
		else places.set(word, [i])
	})
	const found: HeardWord[] = []
	for (let i = 2; i < heard.length - 1; i++) {
		const before = (places.get(heard[i - 1]) ?? []).filter(at => script[at - 1] === heard[i - 2] && script[at + 2] === heard[i + 1])
		if (before.length === 0) continue
		// The same neighbours twice in the script: the copy with the word as heard is the one that was read.
		const at = before.find(place => script[place + 1] === heard[i]) ?? before[0]
		const word = script[at + 1]
		if (word.length < MIN_WORD_LENGTH || corrections.get(heard[i])?.includes(word)) continue
		found.push({ word, heardAs: heard[i] === word ? null : heard[i], index: at + 1 })
	}
	return found
}

/** Silence this long starts a new rehearsal. Turning the microphone off and on does not. */
const REHEARSAL_GAP_MS = 10 * 60_000

/**
 * Gives each utterance once, in its last version. Vosk marks it final. Apple never does: it sends longer
 * and longer texts, then starts over with a short one.
 */
export class UtteranceWatcher {
	/** When this rehearsal started, ISO 8601: its id in the file. */
	rehearsal = ''
	private heardAt = -Infinity
	private latest = ''

	/** The utterance that just ended, or null while one is still growing. */
	next(text: string, isFinal: boolean, now = Date.now()): string | null {
		if (now - this.heardAt > REHEARSAL_GAP_MS) this.rehearsal = new Date(now).toISOString()
		this.heardAt = now
		if (isFinal) {
			this.latest = ''
			return text
		}
		const ended = this.latest && text.split(/\s+/).length <= this.latest.split(/\s+/).length / 2 ? this.latest : null
		this.latest = text
		return ended
	}

	/** The microphone went off: whatever was being said is over. */
	end(): string | null {
		const ended = this.latest || null
		this.latest = ''
		return ended
	}
}

/** The script words said in one utterance, each with its sentence. */
export function heardInScript(utterance: string, sentences: readonly string[], corrections: Corrections): (HeardWord & { sentence: string })[] {
	const script = sentences.flatMap(sentence => wordsOf(sentence).map(word => ({ word, sentence })))
	return heardWords(utterance, script.map(item => item.word), corrections).map(item => ({ ...item, sentence: script[item.index].sentence }))
}

/** The words with one utterance added. A word never missed is not added: only its misses matter. */
export function addHeardWords(
	words: readonly PracticeWord[],
	heard: readonly (HeardWord & { sentence: string })[],
	rehearsal: string,
	notePath: string,
): PracticeWord[] {
	const next = new Map(words.map(entry => [entry.word, entry]))
	for (const { word, heardAs, sentence } of heard) {
		const known = next.get(word)
		if (!known && heardAs === null) continue
		const entry = known ?? { word, heardAs: {}, rehearsals: [], sentence: '', notePath }
		const last = entry.rehearsals.find(item => item.id === rehearsal) ?? { id: rehearsal, missed: 0, right: 0 }
		const counted = { ...last, missed: last.missed + (heardAs === null ? 0 : 1), right: last.right + (heardAs === null ? 1 : 0) }
		// Deleted first, so the newest word is last and the cap below drops the stalest.
		next.delete(word)
		next.set(word, {
			word,
			heardAs: heardAs === null ? entry.heardAs : { ...entry.heardAs, [heardAs]: (Object.hasOwn(entry.heardAs, heardAs) ? entry.heardAs[heardAs] : 0) + 1 },
			rehearsals: [...entry.rehearsals.filter(item => item.id !== rehearsal), counted].slice(-REHEARSALS_KEPT),
			...(heardAs !== null && sentence ? { sentence, notePath } : { sentence: entry.sentence, notePath: entry.notePath }),
		})
	}
	return [...next.values()].slice(-WORDS_KEPT)
}

const missedIn = (entry: PracticeWord): number => entry.rehearsals.filter(item => item.missed > 0).length
export const timesMissed = (entry: PracticeWord): number => entry.rehearsals.reduce((sum, item) => sum + item.missed, 0)
export const timesRight = (entry: PracticeWord): number => entry.rehearsals.reduce((sum, item) => sum + item.right, 0)

/** The list: the twenty words missed in the most of their last ten rehearsals, two at least. */
export function wordsToPractise(words: readonly PracticeWord[]): PracticeWord[] {
	return words
		.filter(entry => missedIn(entry) >= REHEARSALS_MISSED)
		.sort((a, b) => missedIn(b) - missedIn(a) || timesMissed(b) - timesMissed(a))
		.slice(0, WORDS_LISTED)
}

/** What was written instead, the most frequent first. */
export function writtenInstead(entry: PracticeWord): string[] {
	return Object.entries(entry.heardAs).sort((a, b) => b[1] - a[1]).map(([heard]) => heard)
}

function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isRehearsal(value: unknown): value is Rehearsal {
	if (typeof value !== 'object' || value === null) return false
	const item = value as Record<string, unknown>
	return typeof item.id === 'string' && isCount(item.missed) && isCount(item.right)
}

function isPracticeWord(value: unknown): value is PracticeWord {
	if (typeof value !== 'object' || value === null) return false
	const entry = value as Record<string, unknown>
	return typeof entry.word === 'string' && typeof entry.sentence === 'string' && typeof entry.notePath === 'string' &&
		Array.isArray(entry.rehearsals) && entry.rehearsals.every(isRehearsal) &&
		typeof entry.heardAs === 'object' && entry.heardAs !== null && Object.values(entry.heardAs).every(isCount)
}

/** The words in the file's text: none for no file, null for text that is not a list of words. */
export function parsePracticeWords(raw: string | null): PracticeWord[] | null {
	if (raw === null) return []
	let data: unknown
	try {
		data = JSON.parse(raw)
	} catch {
		return null
	}
	const words = typeof data === 'object' && data !== null ? (data as { words?: unknown }).words : undefined
	return Array.isArray(words) ? words.filter(isPracticeWord) : null
}

export function serializePracticeWords(words: readonly PracticeWord[]): string {
	return JSON.stringify({ version: 1, words }, null, '\t') + '\n'
}
