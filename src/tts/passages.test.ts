import { describe, expect, mock, test } from 'bun:test'
import { obsidianStub } from '../test-support/obsidian-stub'
import type { RequestUrlParam } from 'obsidian'
import type { ElevenLabsIO, ElevenLabsResponse, LoadedAudio, PlayableAudio } from './elevenlabs-engine'
import type { SpeechAudioStore } from './speech-audio-store'
import type { TTSDocument } from './tts-types'
import type { ReadingStyle } from './reading-style'
import { packPassage, passageRanges, sentenceCuts, snapToSilence, unpackPassage } from './passages'
import type { Alignment } from './passages'

void mock.module('obsidian', () => obsidianStub)
const { ElevenLabsEngine } = await import('./elevenlabs-engine')
const { TTSService } = await import('./tts-service')

/** Every character takes `step` seconds. */
function evenTiming(text: string, step: number): Alignment {
	const characters = [...text]
	return {
		characters,
		character_start_times_seconds: characters.map((_, i) => i * step),
		character_end_times_seconds: characters.map((_, i) => (i + 1) * step),
	}
}

const docOf = (sections: string[][], pauseBeforeMs?: number[]): TTSDocument => ({
	sections: sections.map((sentences, i) => ({ heading: `S${i}`, headingId: `h-${i}`, sentences })),
	allSentences: sections.flat(),
	sectionMap: sections.flatMap((sentences, i) => sentences.map(() => i)),
	pauseBeforeMs,
})

describe('ISC-240: where a passage ends', () => {
	test('at a section, at a [pause] and at the length limit; every sentence belongs to one', () => {
		expect(passageRanges(docOf([['A.', 'B.'], ['C.']]))).toEqual([[0, 1], [2, 2]])
		expect(passageRanges(docOf([['A.', 'B.', 'C.']], [0, 2000, 0]))).toEqual([[0, 0], [1, 2]])
		expect(passageRanges(docOf([['aaaa', 'bbbb', 'cccc']]), 9)).toEqual([[0, 1], [2, 2]])
		expect(passageRanges(docOf([['x'.repeat(50), 'b']]), 9)).toEqual([[0, 0], [1, 1]])
		expect(passageRanges(docOf([]))).toEqual([])
	})

	test('a cut falls after the sentence and before the next one starts', () => {
		const sentences = ['Hi.', 'Yo.']
		const timing = evenTiming('Hi. Yo.', 1)
		const [cut] = sentenceCuts(sentences, timing) ?? []
		expect(cut).toBeGreaterThanOrEqual(3)
		expect(cut).toBeLessThan(3.5)
	})

	test('timing for other text, or none, gives no cuts', () => {
		expect(sentenceCuts(['Hi.', 'Yo.'], evenTiming('Hi. No.', 1))).toBeNull()
		expect(sentenceCuts(['Hi.', 'Yo.'], null)).toBeNull()
		expect(sentenceCuts(['Hi.', 'Yo.'], { ...evenTiming('Hi. Yo.', 1), character_end_times_seconds: [1] })).toBeNull()
	})

	test('letters outside the basic plane do not shift the cuts', () => {
		const sentences = ['𝄞 é.', 'Yo.']
		const [cut] = sentenceCuts(sentences, evenTiming('𝄞 é. Yo.', 1)) ?? []
		expect(cut).toBeGreaterThanOrEqual(4)
		expect(cut).toBeLessThan(4.6)
	})

	test('a cut reported late moves back into the silence, so the next word is not heard', () => {
		const rate = 1000
		// Speech, with silence at 0.78-0.87 (a dip), 2.30-2.80 and 6.24-6.71, as measured on a v4 recording
		const sound = new Float32Array(8 * rate).map((_, i) => {
			const t = i / rate
			const quiet = (t >= 0.78 && t < 0.87) || (t >= 2.3 && t < 2.8) || (t >= 6.24 && t < 6.71)
			return (quiet ? 0.002 : 0.3) * (i % 2 ? 1 : -1)
		})
		const [first, second, third] = snapToSilence([2.84, 6.76, 7.8], sound, rate)
		expect(first).toBeCloseTo(2.55, 1)
		expect(second).toBeCloseTo(6.475, 1)
		expect(third).toBe(7.8)
		expect(snapToSilence([0.9], sound, rate)).toEqual([0.9])
	})

	test('a recording keeps its cuts, and other bytes are refused', () => {
		const audio = new Uint8Array([1, 2, 3]).buffer
		const back = unpackPassage(packPassage(audio, [0.5, 1.25]))
		expect(back?.cuts).toEqual([0.5, 1.25])
		expect([...new Uint8Array(back?.audio ?? new ArrayBuffer(0))]).toEqual([1, 2, 3])
		expect(unpackPassage(new Uint8Array([9, 9, 9, 9, 9, 9]).buffer)).toBeNull()
		expect(unpackPassage(new ArrayBuffer(0))).toBeNull()
	})
})

/** Plays on the real clock, so a cut is reached when the time has passed. */
class ClockAudio implements PlayableAudio {
	onended: ((event: Event) => unknown) | null = null
	onerror: ((event: Event | string) => unknown) | null = null
	log: string[] = []
	private rate = 1
	private at = 0
	private since: number | null = null
	private ending: ReturnType<typeof setTimeout> | null = null
	constructor(readonly duration: number) {}

	get playbackRate(): number { return this.rate }
	set playbackRate(rate: number) { this.at = this.currentTime; if (this.since !== null) this.since = performance.now(); this.rate = rate }
	get currentTime(): number { return this.at + (this.since === null ? 0 : (performance.now() - this.since) / 1000 * this.rate) }
	set currentTime(time: number) { this.log.push(`seek ${time.toFixed(2)}`); this.at = time; if (this.since !== null) this.since = performance.now() }

	play(): Promise<void> {
		if (this.since !== null) return Promise.resolve()
		this.log.push('play')
		this.since = performance.now()
		this.ending = setTimeout(() => { this.pause(); this.log.pop(); this.onended?.(new Event('ended')) }, (this.duration - this.at) * 1000 / this.rate)
		return Promise.resolve()
	}
	pause(): void {
		if (this.since === null) return
		this.log.push('pause')
		this.at = this.currentTime
		this.since = null
		if (this.ending) clearTimeout(this.ending)
	}
}

const STEP = 0.03
class TimedIO implements ElevenLabsIO {
	requests: Array<{ url: string; text: string }> = []
	audios: ClockAudio[] = []
	/** What comes back as timing; null sends none. */
	timing: (text: string) => Alignment | null = text => evenTiming(text, STEP)

	request(param: RequestUrlParam): Promise<ElevenLabsResponse> {
		if (param.url.endsWith('/voices')) return Promise.resolve({ status: 200, arrayBuffer: new ArrayBuffer(0), json: { voices: [] } })
		const { text } = JSON.parse(param.body as string) as { text: string }
		this.requests.push({ url: param.url, text })
		const bytes = new TextEncoder().encode(text)
		return Promise.resolve({
			status: 200,
			arrayBuffer: bytes.buffer,
			json: param.url.includes('/with-timestamps') ? { audio_base64: btoa(text), alignment: this.timing(text) } : null,
		})
	}
	load(bytes: ArrayBuffer): LoadedAudio {
		const audio = new ClockAudio(new TextDecoder().decode(bytes).length * STEP)
		this.audios.push(audio)
		return { audio, release: () => audio.pause() }
	}
}

class MemoryStore {
	saved = new Map<string, ArrayBuffer>()
	get(key: string): Promise<ArrayBuffer | null> { return Promise.resolve(this.saved.get(key) ?? null) }
	put(key: string, bytes: ArrayBuffer): Promise<void> { this.saved.set(key, bytes); return Promise.resolve() }
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

async function until(condition: () => boolean, ms = 3000): Promise<void> {
	const end = performance.now() + ms
	while (!condition()) {
		if (performance.now() > end) throw new Error(`still waiting: ${condition.toString()}`)
		await wait(3)
	}
}

async function reading(style: ReadingStyle, doc: TTSDocument, io = new TimedIO(), store: MemoryStore | null = null) {
	const engine = new ElevenLabsEngine({ apiKey: 'key', voiceId: 'voice', modelId: 'eleven_v4' }, io, store as unknown as SpeechAudioStore | null)
	const service = new TTSService({ language: 'en', rate: 1, lineGapMs: 0, readingStyle: style, practiceFactor: 1 }, () => engine)
	await service.initialize()
	service.setDocument(doc)
	const started: Array<{ index: number; at: number }> = []
	const phases: string[] = []
	const errors: string[] = []
	service.onSentenceStartEvent(({ index }) => started.push({ index, at: io.audios.at(-1)?.currentTime ?? 0 }))
	service.onStateChange(state => { if (state.playbackState === 'playing' && phases.at(-1) !== state.phase) phases.push(state.phase) })
	service.onError(({ message }) => errors.push(message))
	return { engine, service, io, started, phases, errors }
}

const THREE = docOf([['Hello.', 'World.', 'Again.']])

describe('ISC-240: one recording for a passage', () => {
	test('flow asks once, plays through without a stop, and moves the highlight at each cut', async () => {
		const { service, io, started, phases, errors } = await reading('flow', THREE)
		void service.play()
		await until(() => service.getState().playbackState === 'idle')
		expect(io.requests.map(r => r.text)).toEqual(['Hello. World. Again.'])
		expect(io.requests[0].url).toContain('/with-timestamps?output_format=')
		expect(io.audios).toHaveLength(1)
		expect(io.audios[0].log).toEqual(['play'])
		expect(started.map(s => s.index)).toEqual([0, 1, 2])
		expect(started[1].at).toBeGreaterThan(0.17)
		expect(started[1].at).toBeLessThan(0.17 + 0.4)
		// Preparing while the recording is fetched, and never again between its sentences
		expect(phases.filter(phase => phase === 'preparing')).toHaveLength(1)
		expect(phases.at(-1)).toBe('speaking')
		expect(errors).toEqual([])
		service.destroy()
	})

	test('practice stops the same clip after each sentence, for as long as it took to say plus 0.8 s', async () => {
		const { service, io } = await reading('practice', THREE)
		void service.play()
		await until(() => service.getState().phase === 'your-turn')
		expect(io.audios[0].log).toEqual(['play', 'pause'])
		expect(service.getState().currentSentenceIndex).toBe(0)
		const stopped = io.audios[0].currentTime
		await wait(700)
		expect(io.audios[0].currentTime).toBe(stopped)
		await until(() => service.getState().currentSentenceIndex === 1)
		await until(() => service.getState().phase === 'your-turn')
		expect(io.audios).toHaveLength(1)
		expect(io.requests).toHaveLength(1)
		service.destroy()
	})

	test('the next passage is fetched ahead, and only it', async () => {
		const { service, io } = await reading('flow', docOf([['Hello.', 'World.'], ['Next.', 'Part.'], ['Third.']]))
		void service.play()
		await until(() => io.requests.length === 2)
		expect(io.requests.map(r => r.text).sort()).toEqual(['Hello. World.', 'Next. Part.'])
		service.destroy()
	})
})

describe('ISC-242: practice and flow share the recording', () => {
	test('switching style and reading again asks for nothing', async () => {
		const { service, io } = await reading('flow', THREE)
		void service.play()
		await until(() => service.getState().playbackState === 'idle')
		service.setReadingStyle('practice')
		// Play from the start sets the document again, as the prompter does
		service.setDocument({ ...THREE })
		void service.play()
		await until(() => service.getState().phase === 'your-turn')
		expect(io.requests).toHaveLength(1)
		service.destroy()
	})

	test('also after a reload, from the saved audio', async () => {
		const store = new MemoryStore()
		const first = await reading('practice', THREE, new TimedIO(), store)
		void first.service.play()
		await until(() => first.service.getState().phase === 'your-turn')
		first.service.destroy()
		const second = await reading('flow', THREE, new TimedIO(), store)
		void second.service.play()
		await until(() => second.service.getState().playbackState === 'idle')
		expect(second.io.requests).toEqual([])
		expect(second.started.map(s => s.index)).toEqual([0, 1, 2])
		second.service.destroy()
	})
})

describe('ISC-243: the controls work inside a passage', () => {
	const playing = async (style: ReadingStyle = 'flow') => {
		const run = await reading(style, THREE)
		void run.service.play()
		await until(() => run.service.getState().phase === 'speaking' && run.io.audios.length === 1 && run.io.audios[0].log.includes('play'))
		return run
	}

	test('Pause holds the place and Play goes on from it', async () => {
		const { service, io } = await playing()
		await wait(60)
		service.pause()
		const held = io.audios[0].currentTime
		await wait(300)
		expect(io.audios[0].currentTime).toBe(held)
		expect(service.getState().currentSentenceIndex).toBe(0)
		void service.togglePlayPause()
		await until(() => service.getState().currentSentenceIndex === 1)
		expect(io.requests).toHaveLength(1)
		service.destroy()
	})

	test('Next, Previous and Repeat move in the audio, with no new request', async () => {
		const { service, io } = await playing()
		void service.nextSentence()
		void service.nextSentence()
		await until(() => io.audios.at(-1)!.currentTime > 0.36)
		expect(service.getState().currentSentenceIndex).toBe(2)
		void service.previousSentence()
		await wait(10)
		expect(service.getState().currentSentenceIndex).toBe(1)
		expect(io.audios.at(-1)!.currentTime).toBeLessThan(0.36)
		void service.repeatCurrent()
		await wait(10)
		expect(service.getState().currentSentenceIndex).toBe(1)
		expect(io.requests).toHaveLength(1)
		service.destroy()
	})

	test('a new speed during the practice silence does not end the sentence again', async () => {
		const { service, io, started } = await playing('practice')
		await until(() => service.getState().phase === 'your-turn')
		for (const rate of [1.1, 1.2, 1.3]) { service.setRate(rate); await wait(30) }
		void service.togglePlayPause()
		await until(() => service.getState().currentSentenceIndex === 1)
		await until(() => service.getState().phase === 'your-turn')
		// The second sentence gets its whole turn: no timer is left over from the first
		await wait(850)
		expect(started.map(s => s.index)).toEqual([0, 1])
		expect(io.requests).toHaveLength(1)
		service.destroy()
	})

	test('Stop while the voice is being prepared leaves nothing of it for the next reading', async () => {
		const { service, phases } = await reading('flow', THREE)
		void service.play()
		expect(phases.at(-1)).toBe('preparing')
		service.stop()
		service.setReadingStyle('off')
		phases.length = 0
		void service.play()
		await wait(60)
		expect(phases).toEqual(['speaking'])
		service.destroy()
	})

	test('a next passage that cannot be fetched is asked for once ahead, not at every sentence', async () => {
		const io = new TimedIO()
		const answer = io.request.bind(io)
		let refused = 0
		io.request = param => {
			if (!(JSON.parse(param.body as string) as { text: string }).text.includes('Next.')) return answer(param)
			refused++
			return Promise.resolve({ status: 429, arrayBuffer: new ArrayBuffer(0), json: null })
		}
		const { service } = await reading('flow', docOf([['Hello.', 'World.', 'Again.'], ['Next.', 'Part.']]), io)
		void service.play()
		await until(() => service.getState().currentSentenceIndex === 2)
		await wait(20)
		expect(refused).toBe(1)
		service.destroy()
	})

	test('a passage of one sentence needs no timing', async () => {
		const io = new TimedIO()
		io.timing = () => null
		const { service } = await reading('flow', docOf([['Only one.']]), io)
		void service.play()
		await until(() => service.getState().playbackState === 'idle')
		expect(io.requests).toHaveLength(1)
		service.destroy()
	})

	test('Loop goes back to the start of even a very short sentence', async () => {
		const { service, io, started } = await reading('flow', docOf([['Hi.', 'World again.']]))
		service.setLoop(true)
		void service.play()
		await until(() => started.length >= 3)
		expect(io.audios[0].log.filter(entry => entry === 'seek 0.00').length).toBeGreaterThanOrEqual(2)
		service.destroy()
	})

	test('Loop says the same sentence again', async () => {
		const { service, io, started } = await playing()
		service.setLoop(true)
		await until(() => started.length >= 3)
		expect(started.slice(0, 3).map(s => s.index)).toEqual([0, 0, 0])
		expect(io.requests).toHaveLength(1)
		service.destroy()
	})

	test('a new speed keeps the highlight on the words', async () => {
		const { service, started } = await playing()
		service.setRate(2)
		await until(() => service.getState().playbackState === 'idle')
		expect(started.map(s => s.index)).toEqual([0, 1, 2])
		for (const [i, { at }] of started.entries()) {
			expect(at).toBeGreaterThanOrEqual(Math.max(0, i * 7 - 1) * STEP)
			expect(at).toBeLessThan((i * 7 + 2) * STEP + 0.05)
		}
		service.destroy()
	})

	test('a section stop holds the next sentence, and Play starts it from its beginning', async () => {
		const { service, io } = await reading('flow', THREE)
		let stops = 0
		service.onSentenceStartEvent(({ index }) => { if (index === 1 && stops++ === 0) service.pauseBeforeSentence() })
		void service.play()
		await until(() => service.getState().playbackState === 'paused')
		await wait(20)
		const held = io.audios[0].currentTime
		await wait(80)
		expect(io.audios[0].currentTime).toBe(held)
		void service.togglePlayPause()
		await until(() => service.getState().currentSentenceIndex === 2)
		expect(io.requests).toHaveLength(1)
		service.destroy()
	})

	test('timing that does not fit the text: read by sentence, asked for once', async () => {
		const io = new TimedIO()
		io.timing = () => null
		const { service, started, errors } = await reading('flow', THREE, io)
		void service.play()
		await until(() => service.getState().playbackState === 'idle')
		expect(started.map(s => s.index)).toEqual([0, 1, 2])
		expect(errors).toEqual([])
		expect(io.requests.filter(r => r.url.includes('/with-timestamps'))).toHaveLength(1)
		expect(io.requests.filter(r => !r.url.includes('/with-timestamps')).map(r => r.text)).toEqual(['Hello.', 'World.', 'Again.'])
		service.destroy()
	})
})
