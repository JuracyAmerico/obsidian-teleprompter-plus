import { describe, expect, test } from 'bun:test'
import { DEFAULT_PAUSE_MS, gapBeforeMs, pauseCueMs } from './pauses'

describe('pause cues', () => {
	test('a pause cue gives its silence, with or without brackets', () => {
		expect(pauseCueMs('[pause]')).toBe(DEFAULT_PAUSE_MS)
		expect(pauseCueMs('pause 2s')).toBe(2000)
		expect(pauseCueMs('[Pause 1.5 s]')).toBe(1500)
		expect(pauseCueMs('[pause 1,5s]')).toBe(1500)
		expect(pauseCueMs('[pause 800ms]')).toBe(800)
		expect(pauseCueMs('[short pause]')).toBe(500)
		expect(pauseCueMs('[long pause]')).toBe(2000)
		expect(pauseCueMs('[beat]')).toBe(500)
	})

	test('other cues are not pauses, and no pause runs past the cap', () => {
		expect(pauseCueMs('[Trend]')).toBeNull()
		expect(pauseCueMs('[slow down]')).toBeNull()
		expect(pauseCueMs('[pause here please]')).toBeNull()
		expect(pauseCueMs('[pause 90s]')).toBe(10_000)
	})

	test('the gap before a sentence is the line gap plus its pause cues; the first starts at once', () => {
		expect(gapBeforeMs([0, 0, 1000], 0, 400)).toBe(0)
		expect(gapBeforeMs([0, 0, 1000], 1, 400)).toBe(400)
		expect(gapBeforeMs([0, 0, 1000], 2, 400)).toBe(1400)
		expect(gapBeforeMs(undefined, 3, 0)).toBe(0)
	})
})

describe('a sentence broken over prompter lines', () => {
	const { endsSentence } = require('./pauses')
	test('only a line that ends its sentence ends the utterance', () => {
		expect(endsSentence('Five years in sales operations')).toBe(false)
		expect(endsSentence('Then seven years at Tableau, a Salesforce company,')).toBe(false)
		expect(endsSentence('at Mars in Brazil.')).toBe(true)
		expect(endsSentence('or mostly AI governance and security now?')).toBe(true)
		expect(endsSentence('Your profile says "embedded technical advisor".')).toBe(true)
		expect(endsSentence('Quick update since Tableau:')).toBe(true)
	})
})
