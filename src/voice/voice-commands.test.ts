import { afterEach, describe, expect, mock, test } from 'bun:test'
import { obsidianStub } from '../test-support/obsidian-stub'
import { createHarness, type Harness } from './fixtures/service-harness'
import { CommandListener, commandsWrittenIn, type VoiceCommand } from './voice-commands'

void mock.module('obsidian', () => obsidianStub)
const { VoiceTrackingService } = await import('./voice-tracking-service')

const NONE = new Set<VoiceCommand>()
/** Seconds and texts as Apple's recognizer sent them when the reader said twenty commands (2026-12-19). */
const TWENTY: [number, string][] = [
	[32.1, 'Pro'], [32.3, 'Prompter'], [32.8, 'Prompter pause'], [34.9, 'Prom'], [35.2, 'Prompter'], [35.9, 'Prompter next'],
	[37.8, 'Pro'], [38.1, 'Prompter'], [38.8, 'Prompter back'], [41.4, 'Prompter back prom'], [41.4, 'Prompter back Prompter'],
	[42.2, 'Prompter back Prompter again again'], [44.1, 'Prompter back Prompter again'], [44.8, 'Pro'], [45.8, 'Prompter find'], [46, 'Prompter find me'],
	[48.7, 'Pro'], [49.6, 'Prompter back'], [52, 'Pro'], [54.1, 'Prompter pause'], [55.1, 'Prom'], [56.1, 'Prompter again again'], [57.8, 'Prompter again'],
	[59, 'Pro'], [59.9, 'Prompter find me'], [62.1, 'Pro'], [63, 'Prompter next'], [65.6, 'Prompter next Prompter'], [66.2, 'Prompter next Prompter again'],
	[68.5, 'Pro'], [69.7, 'Prompter find me'], [72, 'Pro'], [73.2, 'Prompter pause'], [75, 'Pro'], [76, 'Prompter next'],
	[78.6, 'Prompter next Prompter'], [79, 'Prompter next Prompter back'], [81.5, 'Pro'], [82.7, 'Prompter find me'], [84.7, 'Pro'], [85.4, 'Prompter back'],
	[88, 'Pro'], [88.8, 'Prompter next'], [91.2, 'Prompter next Prompter'], [91.8, 'Prompter next Prompter again'], [94.2, 'Pro'], [95.4, 'Prompter pause'],
]

describe('ISC-262: each spoken command is taken once', () => {
	test('the twenty the reader said, in order', () => {
		const listener = new CommandListener()
		const heard = TWENTY.flatMap(([at, text]) => listener.next(text, false, NONE, at * 1000).commands)
		expect(heard).toEqual(['pause', 'next', 'back', 'again', 'findMe', 'back', 'pause', 'again', 'findMe', 'next',
			'again', 'findMe', 'pause', 'next', 'back', 'findMe', 'back', 'next', 'again', 'pause'])
	})
	test('a text the recognizer takes back and writes again counts once', () => {
		const listener = new CommandListener()
		const heard = ['prompter next', 'prompter text', 'prompter next'].flatMap((text, i) => listener.next(text, false, NONE, i * 300).commands)
		expect(heard).toEqual(['next'])
	})
	test('a final repeats its partial and starts over', () => {
		const listener = new CommandListener()
		expect(listener.next('prompter next', false, NONE, 0).commands).toEqual(['next'])
		expect(listener.next('prompter next', true, NONE, 1500).commands).toEqual([])
		expect(listener.next('prompter next', true, NONE, 5000).commands).toEqual(['next'])
	})
	test('"teleprompter", the word alone and other words are not commands', () => {
		const listener = new CommandListener()
		for (const text of ['my teleprompter next', 'the prompter is next', 'pause', 'find me'])
			expect(listener.next(text, false, NONE)).toEqual({ commands: [], said: text })
	})
})

describe('ISC-263: command words never reach the script', () => {
	test('only what follows the command is said; a command under way holds the text back', () => {
		const listener = new CommandListener()
		expect(listener.next('at tableau prompter', false, NONE).said).toBeNull()
		expect(listener.next('at tableau prompter find', false, NONE).said).toBeNull()
		expect(listener.next('at tableau prompter next', false, NONE).said).toBeNull()
		expect(listener.next('at tableau prompter next thank you for', false, NONE).said).toBe('thank you for')
	})
	test('a command the script spells out is read, not run', () => {
		const written = commandsWrittenIn(['Say', 'Prompter', 'next', 'to', 'go'])
		expect([...written]).toEqual(['next'])
		expect(new CommandListener().next('say prompter next to go', false, written)).toEqual({ commands: [], said: 'say prompter next to go' })
	})
})

describe('the voice service', () => {
	const SCRIPT = 'I have been a lead solutions engineer at Tableau for seven years. I finished my Master here in Canada this September. Thank you for your time today and I look forward to your questions.'
	let h: Harness
	const start = (config = {}) => {
		h = createHarness(VoiceTrackingService, SCRIPT, { commands: true, ...config })
		const commands: VoiceCommand[] = []
		h.service.onCommand = command => commands.push(command)
		return commands
	}
	/** As the recognizer sends it: one more word each time. */
	const say = (text: string) => {
		const words = text.split(' ')
		words.forEach((_, i) => {
			h.hear(words.slice(0, i + 1).join(' '))
			h.advance(400)
		})
		h.advance(1500)
	}
	afterEach(() => h.restore())

	test('ISC-264: pause keeps the place until resume, which may be said much later', () => {
		const commands = start()
		say('I have been a lead solutions engineer')
		const place = h.service.getCurrentWordIndex()
		expect(place).toBeGreaterThan(3)
		h.hear('Prompter pause')
		h.advance(60_000)
		say('I finished my Master here in Canada this September')
		expect(h.service.getCurrentWordIndex()).toBe(place)
		say('Prompter resume')
		say('at Tableau for seven years')
		expect(h.service.getCurrentWordIndex()).toBe(h.at('years'))
		expect(commands).toEqual(['pause', 'resume'])
	})
	test('ISC-264: stopping the microphone ends the pause', () => {
		start()
		h.hear('Prompter pause')
		h.service.stop()
		h.internals.needsGlobalSearch = false
		say('I have been a lead solutions engineer')
		expect(h.service.getCurrentWordIndex()).toBeGreaterThan(3)
	})
	test('ISC-265: off, or in another language, the words are ordinary speech', () => {
		for (const config of [{ commands: false }, { language: 'fr-FR' }]) {
			const commands = start(config)
			const said: (string | null)[] = []
			h.service.onRecognizedText = (_text, _final, words) => { said.push(words) }
			h.hear('Prompter pause')
			expect(commands).toEqual([])
			expect(said).toEqual(['Prompter pause'])
			expect(String(h.internals.buildContextVocabulary())).not.toContain('Prompter')
			h.restore()
		}
	})
	test('ISC-270: turned on while listening, the recognizer restarts once with the hints and the place stays', () => {
		const commands = start({ commands: false })
		const grammars: string[] = []
		const inner = h.service as unknown as { status: string; recognizer: { restart: (grammar?: string) => Promise<void> } }
		inner.status = 'listening'
		inner.recognizer.restart = grammar => { grammars.push(String(grammar)); return Promise.resolve() }
		say('I have been a lead solutions engineer')
		const place = h.service.getCurrentWordIndex()
		h.service.applyOptions({ showWordHighlight: true, commands: false })
		expect(grammars).toEqual([])
		h.service.applyOptions({ showWordHighlight: true, commands: true })
		h.service.applyOptions({ showWordHighlight: false, commands: true })
		expect(grammars).toHaveLength(1)
		expect(grammars[0].toLowerCase()).toContain('prompter')
		expect(h.service.getCurrentWordIndex()).toBe(place)
		h.hear('Prompter pause')
		expect(commands).toEqual(['pause'])
		h.service.applyOptions({ showWordHighlight: false, commands: false })
		say('at Tableau for seven years')
		expect(h.service.getCurrentWordIndex()).toBe(h.at('years'))
	})
	test('ISC-265: on, the recognizer gets the command words as hints', () => {
		start()
		expect(h.internals.buildContextVocabulary()).toStartWith('["Prompter","pause","resume"')
	})
})
