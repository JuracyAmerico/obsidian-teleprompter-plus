import { describe, expect, test } from 'bun:test'
import { parseCorrections } from './corrections'
import { findNextPosition } from './speech-matcher'
import { tokenize } from './word-tokenizer'

const words = (text: string) => tokenize(text).filter(token => token.type === 'TOKEN')
const find = (heard: string, script: string, list = '') =>
	findNextPosition(heard, words(script), 0, { windowSize: 6, confidenceThreshold: 0.2, corrections: parseCorrections(list) })

describe('ISC-258: a correction is a second reading, never a replacement', () => {
	test('"pablo" can be "tableau"', () => {
		expect(find('work pablo', 'I work tableau daily')).not.toBe(2)
		expect(find('work pablo', 'I work tableau daily', 'Pablo = Tableau')).toBe(2)
	})
	test('a script word "Pablo" still matches', () => {
		expect(find('friend pablo', 'My friend Pablo lives here', 'pablo = tableau')).toBe(2)
	})
	test('two lines for one heard word keep both; lines that are not one word = one word are ignored', () => {
		expect([...parseCorrections('table = Tableau\ntable = cable\n\nno equals\n= x\na b = c\nsão = sao')]).toEqual([['table', ['tableau', 'cable']]])
	})
})
