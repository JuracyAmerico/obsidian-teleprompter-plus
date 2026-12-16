import { describe, expect, test } from 'bun:test'
import { isDeliveryCue, isOnlyCues, parseDeliveryWords, performsDeliveryCues } from './delivery-cues'

describe('ISC-239: which cues reach the voice', () => {
	test('delivery words pass, alone or as a list, in three languages and any case', () => {
		for (const cue of ['[warm]', '[Thoughtful, unhurried]', '[sério]', '[sorrindo]', '[en souriant]', '[ picking up energy ]']) {
			expect(isDeliveryCue(cue)).toBe(true)
		}
	})

	test('notes to the reader never pass, also when one word of them would', () => {
		for (const cue of ['[STAR: Situation]', '[Trend]', '[insight]', '[pause]', '[pause 2s]', '[warm, look at Chris]', '[slow down]', '[]']) {
			expect(isDeliveryCue(cue)).toBe(false)
		}
	})

	test("the reader's own words pass once they are listed", () => {
		expect(isDeliveryCue('[mischievous]')).toBe(false)
		expect(isDeliveryCue('[mischievous, warm]', parseDeliveryWords('Mischievous, \n in awe'))).toBe(true)
		expect(isDeliveryCue('[]', parseDeliveryWords(' , '))).toBe(false)
	})

	test('only ElevenLabs v4 is sent a cue', () => {
		expect(performsDeliveryCues('ElevenLabs', 'eleven_v4')).toBe(true)
		expect(performsDeliveryCues('ElevenLabs', 'eleven_v4_turbo')).toBe(true)
		expect(performsDeliveryCues('ElevenLabs', 'eleven_multilingual_v2')).toBe(false)
		expect(performsDeliveryCues('Kokoro', 'eleven_v4')).toBe(false)
	})

	test('a piece with cues and no words is told apart from a sentence', () => {
		expect(isOnlyCues('[warm]')).toBe(true)
		expect(isOnlyCues('[warm] [curious].')).toBe(true)
		expect(isOnlyCues('[warm] Hello.')).toBe(false)
		expect(isOnlyCues('Hello.')).toBe(false)
	})
})
