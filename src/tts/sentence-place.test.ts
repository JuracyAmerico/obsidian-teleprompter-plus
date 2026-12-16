import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { lettersOf, placeSentences, spanOf } from './sentence-place'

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
