import { describe, expect, test } from 'bun:test'
import { NO_CORRECTIONS, parseCorrections } from './corrections'
import {
	addHeardWords, heardInScript, heardWords, parsePracticeWords, serializePracticeWords, UtteranceWatcher,
	wordsOf, wordsToPractise, type PracticeWord,
} from './practice-words'

const script = wordsOf('I finished my Master here. I have been a lead solutions engineer at Tableau for years.')
const missed = (utterance: string, corrections = NO_CORRECTIONS) =>
	heardWords(utterance, script, corrections).filter(item => item.heardAs !== null).map(item => [item.word, item.heardAs])

describe('ISC-251: a word counts only between neighbours heard as written', () => {
	test('two before and one after as written', () => {
		expect(missed('been a lead solution engineer')).toEqual([['solutions', 'solution']])
	})
	test('a different word before or after counts nothing', () => {
		expect(missed('been the lead solution engineer')).toEqual([])
		expect(missed('a lead solution person at')).toEqual([])
		expect(missed('solution engineer')).toEqual([])
	})
	test('a word heard as written is counted right, with its place', () => {
		expect(heardWords('a lead solutions engineer', script, NO_CORRECTIONS)).toEqual([{ word: 'solutions', heardAs: null, index: script.indexOf('solutions') }])
	})
	test('the same neighbours twice: the copy that was read is the one counted', () => {
		const twice = wordsOf('we really like data today. we really love data today.')
		expect(heardWords('we really love data', twice, NO_CORRECTIONS).map(item => item.heardAs)).toEqual([null])
	})
	test('accents and case are not mistakes', () => {
		expect(heardWords('eu nasci em sao paulo', wordsOf('Eu nasci em São Paulo. Aliás'), NO_CORRECTIONS).filter(i => i.heardAs !== null)).toEqual([])
	})
})

describe('ISC-252: each utterance once, in its last version', () => {
	test('Apple: growing texts, then a short one', () => {
		const watcher = new UtteranceWatcher()
		const out = ['I finished', 'I finished my', 'I finished my master here', 'I have', 'I have been a lead'].map(text => watcher.next(text, false))
		expect(out).toEqual([null, null, null, 'I finished my master here', null])
		expect(watcher.end()).toBe('I have been a lead')
		expect(watcher.end()).toBeNull()
	})
	test('a short utterance is not lost under the next one', () => {
		const watcher = new UtteranceWatcher()
		watcher.next('a lead solution engineer', false)
		expect(watcher.next('thank you', false)).toBe('a lead solution engineer')
	})
	test('Vosk: the final, and the next partial does not repeat it', () => {
		const watcher = new UtteranceWatcher()
		watcher.next('I finished my master', false)
		expect(watcher.next('I finished my master here', true)).toBe('I finished my master here')
		expect(watcher.next('I', false)).toBeNull()
	})
})

describe('ISC-253: what one rehearsal is', () => {
	test('the microphone off and on is the same rehearsal; a long silence starts another', () => {
		const watcher = new UtteranceWatcher()
		watcher.next('hello', false, 0)
		const first = watcher.rehearsal
		watcher.end()
		watcher.next('hello', false, 9 * 60_000)
		expect(watcher.rehearsal).toBe(first)
		watcher.next('hello', false, 30 * 60_000)
		expect(watcher.rehearsal).not.toBe(first)
	})
})

const add = (words: PracticeWord[], rehearsal: string, word: string, heardAs: string | null) =>
	addHeardWords(words, [{ word, heardAs, index: 0, sentence: 'A lead solutions engineer.' }], rehearsal, 'a.md')

describe('ISC-253: missed in two of the last ten rehearsals', () => {
	test('one rehearsal is not enough, however often', () => {
		let words: PracticeWord[] = []
		for (let i = 0; i < 5; i++) words = add(words, 'r1', 'solutions', 'solution')
		expect(wordsToPractise(words)).toEqual([])
		words = add(words, 'r2', 'solutions', 'solution')
		expect(wordsToPractise(words).map(entry => entry.word)).toEqual(['solutions'])
	})
	test('most rehearsals first', () => {
		let words: PracticeWord[] = []
		for (const r of ['r1', 'r2']) for (let i = 0; i < 9; i++) words = add(words, r, 'looked', 'look')
		for (const r of ['r1', 'r2', 'r3']) words = add(words, r, 'solutions', 'solution')
		expect(wordsToPractise(words).map(entry => entry.word)).toEqual(['solutions', 'looked'])
	})
	test('the twenty most missed, no more', () => {
		let words: PracticeWord[] = []
		for (let i = 0; i < 30; i++) for (const r of ['r1', 'r2']) words = add(words, r, `word${i}`, 'other')
		expect(wordsToPractise(words).length).toBe(20)
	})
	test('said right for long enough, it leaves the list', () => {
		let words: PracticeWord[] = []
		for (const r of ['r1', 'r2']) words = add(words, r, 'solutions', 'solution')
		for (let i = 3; i <= 11; i++) words = add(words, `r${i}`, 'solutions', null)
		expect(wordsToPractise(words)).toEqual([])
	})
})

describe('ISC-255: what the file keeps', () => {
	test('the missed word, its count by rehearsal, its sentence and note; nothing else that was said', () => {
		const heard = heardWords('been a lead solution engineer at home', script, NO_CORRECTIONS)
		const text = serializePracticeWords(addHeardWords([], heard.map(item => ({ ...item, sentence: 'S.' })), 'r1', 'a.md'))
		expect(JSON.parse(text)).toEqual({ version: 1, words: [{
			word: 'solutions', heardAs: { solution: 1 }, rehearsals: [{ id: 'r1', missed: 1, right: 0 }], sentence: 'S.', notePath: 'a.md',
		}] })
		expect(text).not.toContain('home')
	})
	test('reads back what it wrote; broken text and broken entries are dropped', () => {
		const words = add([], 'r1', 'solutions', 'solution')
		expect(parsePracticeWords(serializePracticeWords(words))).toEqual(words)
		expect(parsePracticeWords('{"words":')).toBeNull()
		expect(parsePracticeWords(null)).toEqual([])
		expect(parsePracticeWords('{"words":[{"word":"x"}, 3]}')).toEqual([])
	})
	test('"constructor" is a word like any other', () => {
		const words = add([], 'r1', 'contractor', 'constructor')
		expect(words[0].heardAs).toEqual({ constructor: 1 } as unknown as Record<string, number>)
		expect(parsePracticeWords(serializePracticeWords(words))?.length).toBe(1)
	})
	test('each word carries its sentence', () => {
		const heard = heardInScript('been a lead solution engineer', ['I finished my Master here.', 'I have been a lead solutions engineer.'], NO_CORRECTIONS)
		expect(heard.filter(item => item.heardAs).map(item => item.sentence)).toEqual(['I have been a lead solutions engineer.'])
	})
})

describe('ISC-261: a correction is the microphone, not the reader', () => {
	test('the listed pair is skipped, any other mishearing still counts', () => {
		const corrections = parseCorrections('pablo = tableau')
		expect(missed('engineer at pablo for', corrections)).toEqual([])
		expect(missed('engineer at table for', corrections)).toEqual([['tableau', 'table']])
	})
})
