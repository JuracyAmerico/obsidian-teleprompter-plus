import { describe, expect, mock, test } from 'bun:test'
import { obsidianStub } from '../test-support/obsidian-stub'
import type { SpeakOptions, TTSDocument, TTSEngine, TTSState, TTSVoice } from './tts-types'
import { READING_STYLES, isReadingStyle, nextReadingStyle, practiceWaitMs } from './reading-style'
import type { ReadingStyle } from './reading-style'

void mock.module('obsidian', () => obsidianStub)
const { TTSService } = await import('./tts-service')
const { DEFAULT_SETTINGS } = await import('../settings')

/** Any engine that knows nothing about passages: the free voices. */
class FakeEngine implements TTSEngine {
	readonly name = 'Fake'
	readonly isAvailable = true
	calls: string[] = []
	options: SpeakOptions[] = []
	private end: ((spokenMs?: number) => void) | null = null
	private finishSpeech: (() => void) | null = null
	initialize(): Promise<void> { return Promise.resolve() }
	getVoices(): Promise<TTSVoice[]> { return Promise.resolve([]) }
	onEnd(callback: (spokenMs?: number) => void): void { this.end = callback }
	destroy(): void {}
	pause(): void { this.calls.push('pause') }
	resume(): void { this.calls.push('resume') }
	stop(): void { this.calls.push('stop') }
	speak(text: string, options: SpeakOptions): Promise<void> {
		this.calls.push(text)
		this.options.push(options)
		return new Promise<void>(resolve => { this.finishSpeech = resolve })
	}
	/** The voice reaches the end of the sentence, having taken `spokenMs`. */
	finish(spokenMs?: number): void {
		const done = this.finishSpeech
		this.end?.(spokenMs)
		done?.()
	}
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const DOC: TTSDocument = {
	sections: [{ heading: 'One', headingId: 'h-1', sentences: ['A.', 'B.', 'C.'] }],
	allSentences: ['A.', 'B.', 'C.'],
	sectionMap: [0, 0, 0],
}

async function reading(style: ReadingStyle | undefined, lineGapMs = 0) {
	const engine = new FakeEngine()
	const service = new TTSService({ language: 'en', rate: 1, lineGapMs, readingStyle: style }, () => engine)
	await service.initialize()
	service.setDocument(DOC)
	const states: TTSState[] = []
	service.onStateChange(state => states.push(state))
	void service.play()
	await wait(0)
	return { engine, service, states }
}

describe('ISC-236: off is how it always read', () => {
	test('off is the default, and only the three names are styles', () => {
		expect(DEFAULT_SETTINGS.ttsReadingStyle).toBe('off')
		expect(READING_STYLES.every(isReadingStyle)).toBe(true)
		for (const bad of ['fast', '', null, undefined, 1]) expect(isReadingStyle(bad)).toBe(false)
		expect(READING_STYLES.map(nextReadingStyle)).toEqual(['practice', 'flow', 'off'])
	})

	test('off sends one sentence after another, with no passage and no waiting', async () => {
		for (const style of ['off', undefined] as const) {
			const { engine, service, states } = await reading(style)
			engine.finish()
			engine.finish()
			await wait(0)
			expect(engine.calls).toEqual(['A.', 'B.', 'C.'])
			expect(engine.options.some(options => 'passage' in options)).toBe(false)
			expect(states.every(state => state.phase === 'speaking')).toBe(true)
			service.destroy()
		}
	})

	test('flow with a voice that has no passages reads like off, line gaps included', async () => {
		const { engine, service } = await reading('flow', 60)
		engine.finish()
		await wait(20)
		expect(engine.calls).toEqual(['A.'])
		await wait(70)
		expect(engine.calls).toEqual(['A.', 'B.'])
		expect(engine.options.some(options => 'passage' in options)).toBe(false)
		service.destroy()
	})
})

describe('ISC-237: practice leaves time to say it back', () => {
	test('the wait is the spoken time times the setting, plus a moment to start', () => {
		expect(practiceWaitMs('Hello.', 2000, 1, 1.3)).toBe(3400)
		// Not measured: from the words, at the reading speed, cues not counted
		const plain = practiceWaitMs('x'.repeat(145), undefined, 1, 1)
		expect(plain).toBe(10_800)
		expect(practiceWaitMs('x'.repeat(145), undefined, 2, 1)).toBe(5800)
		expect(practiceWaitMs(`[warm] ${'x'.repeat(145)}`, undefined, 1, 1)).toBe(plain)
	})

	test('the next sentence waits, and the one just heard stays current', async () => {
		const { engine, service } = await reading('practice')
		engine.finish(10)
		await wait(700)
		expect(engine.calls).toEqual(['A.'])
		expect(service.getState()).toMatchObject({ phase: 'your-turn', playbackState: 'playing', currentSentenceIndex: 0 })
		await wait(250)
		expect(engine.calls).toEqual(['A.', 'B.'])
		expect(service.getState()).toMatchObject({ phase: 'speaking', currentSentenceIndex: 1 })
		service.destroy()
	})

	test('Repeat says the same sentence again and Next moves one', async () => {
		const { engine, service } = await reading('practice')
		engine.finish(10)
		void service.repeatCurrent()
		await wait(0)
		expect(engine.calls.filter(call => call.endsWith('.'))).toEqual(['A.', 'A.'])
		engine.finish(10)
		void service.nextSentence()
		await wait(0)
		expect(engine.calls.filter(call => call.endsWith('.'))).toEqual(['A.', 'A.', 'B.'])
		service.destroy()
	})

	test('whoever listens hears "your turn" end when the next sentence starts, with a free voice too', async () => {
		for (const skip of [false, true]) {
			const { engine, service, states } = await reading('practice')
			engine.finish(10)
			expect(states.at(-1)?.phase).toBe('your-turn')
			if (skip) void service.togglePlayPause()
			await wait(skip ? 0 : 900)
			expect(engine.calls.at(-1)).toBe('B.')
			expect(states.at(-1)?.phase).toBe('speaking')
			service.destroy()
		}
	})

	test('a sentence that ends twice moves the reading once', async () => {
		const { engine, service } = await reading('practice')
		engine.finish(10)
		engine.finish(10)
		void service.togglePlayPause()
		await wait(900)
		expect(engine.calls.filter(call => call.endsWith('.'))).toEqual(['A.', 'B.'])
		service.destroy()
	})

	test('a [pause] longer than the silence is kept', async () => {
		const { engine, service } = await reading('practice')
		service.setDocument({ ...DOC, pauseBeforeMs: [0, 1200, 0] })
		void service.play()
		await wait(0)
		engine.calls = []
		engine.finish(10)
		await wait(1000)
		expect(engine.calls).toEqual([])
		await wait(300)
		expect(engine.calls).toEqual(['B.'])
		service.destroy()
	})

	test('the last sentence also gets its turn, then the reading ends', async () => {
		const { engine, service } = await reading('practice')
		void service.nextSentence()
		void service.nextSentence()
		await wait(0)
		engine.finish(10)
		expect(service.getState().phase).toBe('your-turn')
		await wait(900)
		expect(service.getState().playbackState).toBe('idle')
		service.destroy()
	})
})

describe('ISC-238: the silence can be cut short', () => {
	const words = (engine: FakeEngine) => engine.calls.filter(call => call.endsWith('.'))

	test('Play goes to the next sentence at once', async () => {
		const { engine, service } = await reading('practice')
		engine.finish(5000)
		void service.togglePlayPause()
		await wait(0)
		expect(words(engine)).toEqual(['A.', 'B.'])
		expect(service.getState().playbackState).toBe('playing')
		service.destroy()
	})

	test('Pause and Stop end it: nothing is spoken later', async () => {
		for (const end of ['pause', 'stop'] as const) {
			const { engine, service } = await reading('practice')
			engine.finish(10)
			service[end]()
			await wait(900)
			expect(words(engine)).toEqual(['A.'])
			expect(service.getState().phase).toBe('speaking')
			service.destroy()
		}
	})

	test('a switch to another style moves on at once', async () => {
		const { engine, service } = await reading('practice')
		engine.finish(5000)
		service.setReadingStyle('off')
		await wait(0)
		expect(words(engine)).toEqual(['A.', 'B.'])
		expect(service.getState().style).toBe('off')
		service.destroy()
	})
})

describe('ISC-257: one sentence, then it stops', () => {
	test('in every style, with loop on or off; Play then reads on as usual', async () => {
		for (const style of READING_STYLES) for (const loop of [false, true]) {
			const { engine, service } = await reading(style)
			service.stop()
			engine.calls = []
			service.setLoop(loop)
			void service.playOnly(1)
			await wait(0)
			expect(service.readingOnlyOne).toBe(true)
			engine.finish(10)
			await wait(0)
			expect(engine.calls.filter(call => call !== 'stop')).toEqual(['B.'])
			expect(service.getState().playbackState).toBe('paused')
			expect(service.readingOnlyOne).toBe(false)
			service.setLoop(false)
			service.setReadingStyle('off')
			void service.play()
			await wait(0)
			engine.finish()
			await wait(0)
			expect(engine.calls.filter(call => call !== 'stop')).toEqual(['B.', 'B.', 'C.'])
			service.destroy()
		}
	})
	test('paused and resumed it still stops; a jump or Stop ends it', async () => {
		const { engine, service } = await reading('off')
		void service.playOnly(0)
		service.pause()
		void service.play()
		expect(service.readingOnlyOne).toBe(true)
		void service.nextSentence()
		expect(service.readingOnlyOne).toBe(false)
		void service.playOnly(0)
		service.stop()
		expect(service.readingOnlyOne).toBe(false)
		expect(engine.calls).toContain('resume')
		service.destroy()
	})
})
