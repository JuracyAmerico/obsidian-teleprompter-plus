import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { followSentences, lettersOf, placeSentences, spanOf } from './sentence-place'

/** The text a place covers, with the pieces joined as the reader sees them. */
function covered(pieces: string[], place: { at: number; length: number } | null): string | null {
	const span = place && spanOf(pieces, place)
	if (!span) return null
	if (span.startPiece === span.endPiece) return pieces[span.startPiece].slice(span.startOffset, span.endOffset)
	return pieces[span.startPiece].slice(span.startOffset)
		+ pieces.slice(span.startPiece + 1, span.endPiece).join('')
		+ pieces[span.endPiece].slice(0, span.endOffset)
}

/** Places for sentences that all come from one block made of these pieces. */
function inOneBlock(pieces: string[], sentences: string[]): Array<string | null> {
	const stream = lettersOf(pieces.join(''))
	const block = { start: 0, end: stream.length }
	return placeSentences(stream, sentences, sentences.map(() => block)).map(place => covered(pieces, place))
}

describe('ISC-248: read aloud lights up the sentence, not the paragraph', () => {
	test('each sentence of a paragraph, across bold text and with its full stop', () => {
		expect(inOneBlock(
			['Customer health:', ' Ran checks for three banks. Set ', 'alerts', ' for an agency. Done!'],
			['Customer health: Ran checks for three banks.', 'Set alerts for an agency.', 'Done!']
		)).toEqual(['Customer health: Ran checks for three banks.', 'Set alerts for an agency.', 'Done!'])
	})

	test('quotes, accents, numbers and line breaks', () => {
		expect(inOneBlock(
			['“Não é 99,9%?” perguntou.\nÉ, sim.'],
			['“Não é 99,9%?” perguntou.', 'É, sim.']
		)).toEqual(['“Não é 99,9%?” perguntou.', 'É, sim.'])
	})

	test('a sentence said twice lights up in turn', () => {
		const stream = lettersOf('Yes. Yes.')
		const block = { start: 0, end: stream.length }
		expect(placeSentences(stream, ['Yes.', 'Yes.'], [block, block])).toEqual([{ at: 0, length: 3 }, { at: 3, length: 3 }])
	})

	test('a performed cue is spoken but not on the stream, and the sentence is still found', () => {
		expect(inOneBlock(['Good morning. Hello.'], ['[warm] Good morning.', 'Hello.'])).toEqual(['Good morning.', 'Hello.'])
	})

	test('a sentence may run on into the next block; its place counts from its own', () => {
		const stream = lettersOf('Title One line and its end. Next.')
		const first = { start: 5, end: 12 }
		const second = { start: 12, end: stream.length }
		const places = placeSentences(stream, ['One line and its end.', 'Next.'], [first, second])
		expect(places).toEqual([{ at: 0, length: 16 }, { at: 9, length: 4 }])
		expect(covered(['One line', ' and its end. Next.'], places[0])).toBe('One line and its end.')
	})

	test('words that are not on the page, or only in another block, have no place', () => {
		expect(inOneBlock(['Name Age'], ['Table with columns: Name, Age.', '...'])).toEqual([null, null])
		const stream = lettersOf('One. Two.')
		expect(placeSentences(stream, ['Two.', 'One.'], [{ start: 0, end: 3 }, null])).toEqual([null, null])
		expect(spanOf(['ab'], { at: 1, length: 5 })).toBeNull()
	})

	test('the prompter paints the sentence, scrolls to it, and keeps the block when it has no place', () => {
		const app = readFileSync(new URL('../TeleprompterApp.svelte', import.meta.url), 'utf8')
		expect(app).toContain('ttsSentencePlaces = placesIn(contentArea, allSentences, ttsSentenceElements)')
		expect(app).toContain("el.classList.toggle('tp-tts-sentence-painted', range !== null && paintRange(range))")
		expect(app).toContain('(ttsActiveRange ?? activeEl).getBoundingClientRect()')
		expect(app).toContain(':global(::highlight(tp-read-aloud))')
	})
})

describe('ISC-250: the highlight survives a render, and shows in the main window while a script floats', () => {
	test('the same words keep their places, past an edit above or below', () => {
		expect(followSentences(['A.', 'B.', 'C.'], ['A.', 'B.', 'C.'])).toEqual([0, 1, 2])
		expect(followSentences(['A.', 'B.', 'C.'], ['New.', 'A.', 'B.', 'C.'])).toEqual([1, 2, 3])
		expect(followSentences(['A.', 'B.', 'C.'], ['A.', 'B.', 'C.', 'New.'])).toEqual([0, 1, 2])
		expect(followSentences(['A.', 'B.', 'C.', 'D.'], ['A.', 'x.', 'B.', 'y.', 'C.', 'D.'])).toEqual([0, 2, 4, 5])
	})

	test('a reworded sentence takes the place between its neighbours', () => {
		expect(followSentences(['A.', 'Old words.', 'C.'], ['A.', 'New words.', 'C.'])).toEqual([0, 1, 2])
	})

	test('a deleted sentence falls on the line before it, never past the end', () => {
		expect(followSentences(['A.', 'Gone.', 'C.'], ['A.', 'C.'])).toEqual([0, 0, 1])
		expect(followSentences(['Gone.', 'B.'], ['B.'])).toEqual([0, 0])
		expect(followSentences(['A.', 'Gone.', 'Gone too.'], ['A.'])).toEqual([0, 0, 0])
		expect(followSentences(['A.'], [])).toEqual([])
	})

	test('bold or punctuation changed is the same sentence; a sentence said twice stays in order', () => {
		expect(followSentences(['Yes, really.', 'No.'], ['First.', 'Yes really!', 'No.'])).toEqual([1, 2])
		expect(followSentences(['Yes.', 'No.', 'Yes.'], ['Yes.', 'New.', 'No.', 'Yes.'])).toEqual([0, 2, 3])
	})

	test('a render during a reading finds the sentences again, after the embedded notes', () => {
		const app = readFileSync(new URL('../TeleprompterApp.svelte', import.meta.url), 'utf8')
		const after = app.slice(app.indexOf('processEmbeddedNotes(sourcePath, new Set([sourcePath]))).then('))
		expect(after.slice(0, 160)).toContain('refindTTSSentences()')
		const body = app.slice(app.indexOf('function refindTTSSentences()'), app.indexOf('function refindTTSSentences()') + 1000)
		expect(body).toContain('if (!ownsTTS()) { mirrorTTSHighlight(); return }')
		expect(body).toContain("playbackState === 'idle') return")
		expect(body).toContain('ttsSpokenPath !== currentSourcePath()) return')
		expect(body).toContain('highlightTTSSentence(ttsCurrentSentence)')
		expect(body).not.toContain('setDocument')
	})

	test('the main window lights the sentence the floating view reads, and nothing when they differ', () => {
		const app = readFileSync(new URL('../TeleprompterApp.svelte', import.meta.url), 'utf8')
		expect(app).toContain('data.ttsCurrentSentence !== undefined) mirrorTTSHighlight()')
		const body = app.slice(app.indexOf('function mirrorTTSHighlight()'), app.indexOf('function highlightTTSSentence('))
		expect(body).toContain('if (!contentArea || ownsTTS()) return')
		expect(body).toContain('plugin.floatingSession.notePath !== currentSourcePath()')
		expect(body).toContain('if (ttsSpokenSentences.length === ttsTotalSentences) highlightTTSSentence(ttsCurrentSentence)\n    else clearTTSHighlight()')
	})
})
