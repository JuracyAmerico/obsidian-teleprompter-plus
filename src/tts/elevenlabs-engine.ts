/**
 * ElevenLabs TTS engine — cloud neural text-to-speech via the ElevenLabs REST API.
 *
 * Unlike Kokoro (local MLX subprocess) this engine is CLOUD + PAID and bring-your-own-key:
 * the user supplies their own ElevenLabs API key, their script text is sent to ElevenLabs
 * servers, and playback consumes their account credits. It is therefore NEVER auto-selected —
 * the factory only constructs it when the user explicitly picks the 'elevenlabs' engine AND
 * a key is configured. Offline engines (Kokoro / macOS Say / Web Speech) remain the defaults.
 *
 * Audio is fetched as MP3 via Obsidian's requestUrl (CORS-safe) and played through an
 * HTMLAudioElement. Per-sentence audio is cached in two layers so re-reads and hintNext
 * pregeneration never re-bill the same sentence: a Map in this engine (first), and a persistent
 * IndexedDB store shared across engine instances and reloads (second, see speech-audio-store.ts).
 * A request already in flight is shared rather than sent twice. A missing, damaged or unreadable
 * persistent entry is a miss: the sentence is fetched as if it had never been cached.
 *
 * Every speak() takes a turn. stop() or a newer speak() ends that turn: a fetch that returns
 * afterwards is dropped unplayed, its failure is not reported, and its clip can never fire the
 * end callback. A pause() during a fetch holds the clip when it arrives; resume() starts it.
 *
 * Practice and Flow (options.passage) fetch several sentences as one recording through the
 * /with-timestamps endpoint, with the place each sentence ends in it. speak() still means one
 * sentence: at its end the engine calls back while the clip plays on, and when the next speak() asks
 * for the sentence that follows in the same recording the clip simply continues; otherwise it stops
 * there, in the silence between the two. Word-level highlighting is not implemented. See
 * https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps
 */

import { requestUrl } from 'obsidian'
import type { RequestUrlParam } from 'obsidian'
import type { TTSEngine, TTSVoice, SpeakOptions } from './tts-types'
import { buildSpeechBody, speechCacheKey } from './elevenlabs-request'
import type { SpeechContext } from './elevenlabs-request'
import { base64ToBytes, packPassage, passageText, sentenceCuts, snapToSilence, unpackPassage } from './passages'
import type { Alignment, PassagePart } from './passages'
import { sharedSpeechAudioStore } from './speech-audio-store'
import type { SpeechAudioStore } from './speech-audio-store'

const API_BASE = 'https://api.elevenlabs.io/v1'
const OUTPUT_FORMAT = 'mp3_44100_128'
const MIN_RATE = 0.5
const MAX_RATE = 2.0
/** A recording this close to a sentence's start is already there: seeking would only click. */
const SEEK_TOLERANCE_S = 0.15
/** The audio clock is read again this often while it has not reached the cut. */
const MIN_CUT_CHECK_MS = 10

/** Configuration injected by the engine factory from plugin settings. */
export interface ElevenLabsConfig {
	apiKey: string
	voiceId: string
	modelId: string
	stability?: number
	similarity?: number
}

/** The part of an HTMLAudioElement this engine uses. */
export interface PlayableAudio {
	playbackRate: number
	currentTime: number
	readonly duration: number
	onended: ((event: Event) => unknown) | null
	onerror: ((event: Event | string) => unknown) | null
	play(): Promise<void>
	pause(): void
}

/** A clip ready to play, and how to free what it holds once it is done. */
export interface LoadedAudio {
	audio: PlayableAudio
	release(): void
}

/** The part of Obsidian's requestUrl response this engine reads. */
export interface ElevenLabsResponse {
	status: number
	arrayBuffer: ArrayBuffer
	json: unknown
}

/** The engine's two ways out of the process: the network and the speakers. Tests replace both. */
export interface ElevenLabsIO {
	request(param: RequestUrlParam): Promise<ElevenLabsResponse>
	load(bytes: ArrayBuffer): LoadedAudio
}

function loadInBrowser(bytes: ArrayBuffer): LoadedAudio {
	const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }))
	return { audio: new Audio(url), release: () => URL.revokeObjectURL(url) }
}

const BROWSER_IO: ElevenLabsIO = { request: requestUrl, load: loadInBrowser }

function clampRate(rate: number): number {
	if (!Number.isFinite(rate)) return 1
	return Math.max(MIN_RATE, Math.min(MAX_RATE, rate))
}

function messageOf(err: unknown): string {
	return err instanceof Error ? err.message : String(err)
}

/** ElevenLabs puts its reason in `detail`: a string, `{ message }`, or a list of `{ msg }`. */
export function elevenLabsReason(body: unknown): string {
	if (!body || typeof body !== 'object') return ''
	const detail = (body as { detail?: unknown }).detail
	if (typeof detail === 'string') return detail
	if (Array.isArray(detail)) {
		const first: unknown = detail[0]
		if (first && typeof first === 'object' && typeof (first as { msg?: unknown }).msg === 'string') {
			return (first as { msg: string }).msg
		}
		return ''
	}
	if (detail && typeof detail === 'object' && typeof (detail as { message?: unknown }).message === 'string') {
		return (detail as { message: string }).message
	}
	return ''
}

/** What the reader is told when a request fails: the cause in plain words, then ElevenLabs' own reason. */
export function describeElevenLabsError(status: number, reason = ''): string {
	const base =
		status === 401 ? 'ElevenLabs: the API key was refused or the quota is used up (HTTP 401).'
		: status === 402 ? 'ElevenLabs: the plan has no credits left for this (HTTP 402).'
		: status === 422 ? 'ElevenLabs: invalid request — check the voice ID (HTTP 422).'
		: status === 429 ? 'ElevenLabs: rate limit or quota exceeded (HTTP 429). Check your plan credits.'
		: `ElevenLabs: request failed (HTTP ${status}).`
	return reason ? `${base} ${reason}` : base
}

interface Clip {
	loaded: LoadedAudio
	resolve: () => void
	reject: (error: Error) => void
	/** Set when the clip is a passage: which sentence is being spoken, and where each one ends. */
	passage?: { key: string; cuts: number[]; position: number }
}

export class ElevenLabsEngine implements TTSEngine {
	readonly name = 'ElevenLabs'

	private apiKey: string
	private voiceId: string
	private modelId: string
	private stability: number
	private similarity: number
	private io: ElevenLabsIO
	private store: SpeechAudioStore | null

	readonly speaksPassages = true

	private endCallback: ((spokenMs?: number) => void) | null = null
	private startCallback: (() => void) | null = null
	/** Fires where the current sentence of a passage ends. */
	private cutTimer: ReturnType<typeof setTimeout> | null = null
	/** Passages whose timing did not cover their text: read by sentence, and never paid for again. */
	private untimed: Set<string> = new Set()
	/** Passages whose early request failed */
	private readonly failedHints = new Set<string>()
	/** The clip of the current turn, from the moment its bytes arrive until it ends or is stopped. */
	private clip: Clip | null = null
	/** Bumped by stop() and by every speak(): a fetch from an older turn is dropped when it lands. */
	private turn = 0
	private paused = false
	private rate = 1

	/** First cache layer: key -> MP3 bytes. Gone with the engine; the persistent store outlives it. */
	private cache: Map<string, ArrayBuffer> = new Map()
	/** Requests on the wire, so hintNext and speak for the same sentence send one request, not two. */
	private inflight: Map<string, Promise<ArrayBuffer>> = new Map()
	private voicesCache: TTSVoice[] | null = null

	constructor(
		config: ElevenLabsConfig,
		io: ElevenLabsIO = BROWSER_IO,
		store: SpeechAudioStore | null = sharedSpeechAudioStore()
	) {
		this.apiKey = (config.apiKey || '').trim()
		this.voiceId = (config.voiceId || '').trim()
		this.modelId = config.modelId || 'eleven_flash_v2_5'
		this.stability = config.stability ?? 0.5
		this.similarity = config.similarity ?? 0.75
		this.io = io
		this.store = store
	}

	get currentVoiceId(): string {
		return this.voiceId
	}

	/** The next sentence is spoken in this voice. An empty id is ignored, it would fail the request. */
	setVoice(voiceId: string): void {
		const next = (voiceId || '').trim()
		if (next) this.voiceId = next
	}

	/** Available only when the user has supplied an API key. Never auto-selected. */
	get isAvailable(): boolean {
		return this.apiKey.length > 0
	}

	initialize(): Promise<void> {
		if (!this.isAvailable) {
			return Promise.reject(
				new Error('ElevenLabs engine requires an API key. Add one in Settings → Text-to-speech → ElevenLabs.')
			)
		}
		if (!this.voiceId) {
			return Promise.reject(
				new Error('ElevenLabs engine requires a voice ID. Set one in Settings → Text-to-speech → ElevenLabs.')
			)
		}
		return Promise.resolve()
	}

	/**
	 * Resolves when the clip ends or this turn is stopped or replaced; rejects only when this turn's
	 * own request or playback fails. A superseded turn never plays and never reports.
	 */
	speak(text: string, options: SpeakOptions): Promise<void> {
		return options.passage ? this.speakPart(text, options, options.passage) : this.speakSentence(text, options)
	}

	private async speakSentence(text: string, options: SpeakOptions): Promise<void> {
		this.endTurn()
		const turn = this.turn
		this.rate = clampRate(options.rate || 1)

		let bytes: ArrayBuffer
		try {
			bytes = await this.synthesize(text, options)
		} catch (err) {
			if (turn !== this.turn) return
			throw err instanceof Error ? err : new Error(messageOf(err))
		}
		if (turn !== this.turn) return
		return this.playBytes(bytes)
	}

	/** One sentence of a passage: the recording on hand plays on or moves to it, else it is loaded. */
	private async speakPart(text: string, options: SpeakOptions, part: PassagePart): Promise<void> {
		const key = this.passageKey(part)
		const clip = this.clip
		if (clip?.passage?.key === key) {
			this.turn++
			this.paused = false
			this.rate = clampRate(options.rate || 1)
			clip.loaded.audio.playbackRate = this.rate
			clip.resolve()
			return new Promise<void>((resolve, reject) => {
				clip.resolve = resolve
				clip.reject = reject
				this.moveTo(clip, part.position)
				this.start(clip)
			})
		}

		this.endTurn()
		const turn = this.turn
		this.rate = clampRate(options.rate || 1)
		let passage: ReturnType<typeof unpackPassage>
		try {
			passage = await this.passageFor(key, part)
		} catch (err) {
			if (turn !== this.turn) return
			throw err instanceof Error ? err : new Error(messageOf(err))
		}
		if (turn !== this.turn) return
		if (!passage) {
			const paused = this.paused
			const spoken = this.speakSentence(text, options)
			if (paused) this.pause()
			return spoken
		}
		return this.playBytes(passage.audio, { key, cuts: passage.cuts, position: part.position })
	}

	/** Pre-warm the cache for the next sentence so the following speak() is instant. */
	hintNext(text: string, options: SpeakOptions): void {
		if (options.passage) {
			// Every sentence of a passage hints the same next one: a request that failed waits for speak()
			const key = this.passageKey(options.passage)
			if (this.failedHints.has(key)) return
			void this.passageFor(key, options.passage).catch(() => { this.failedHints.add(key) })
			return
		}
		const key = this.cacheKey(text, options)
		if (this.cache.has(key) || this.inflight.has(key)) return
		// Fire-and-forget: speak() makes its own request for this sentence and reports that one.
		void this.synthesize(text, options).catch(() => { /* a failed pregen is retried by speak() */ })
	}

	/** Also holds a clip whose bytes are still on the way: it arrives paused. */
	pause(): void {
		if (this.paused) return
		this.paused = true
		this.clearCut()
		this.clip?.loaded.audio.pause()
	}

	resume(): void {
		if (!this.paused) return
		this.paused = false
		if (this.clip) this.start(this.clip)
	}

	stop(): void {
		this.endTurn()
	}

	/** Takes effect on the clip already playing, not only the next one. */
	setRate(rate: number): void {
		this.rate = clampRate(rate)
		if (!this.clip) return
		this.clip.loaded.audio.playbackRate = this.rate
		// A clip parked at the end of its sentence has no cut to wait for; a new one would end it twice
		if (!this.paused && this.cutTimer) this.watchCut(this.clip)
	}

	async getVoices(): Promise<TTSVoice[]> {
		if (!this.isAvailable) return []
		if (this.voicesCache) return this.voicesCache

		const res = await this.send({
			url: `${API_BASE}/voices`,
			method: 'GET',
			headers: { 'xi-api-key': this.apiKey },
			throw: false,
		})

		if (res.status !== 200) {
			throw new Error(`ElevenLabs: could not load voices (HTTP ${res.status}). Check your API key.`)
		}

		const raw = res.json as { voices?: Array<{ voice_id: string; name: string; labels?: Record<string, string> }> } | null
		const voices: TTSVoice[] = (raw?.voices ?? []).map(v => ({
			id: v.voice_id,
			name: v.name,
			language: v.labels?.language ?? v.labels?.accent ?? 'en',
			isDefault: v.voice_id === this.voiceId,
		}))
		this.voicesCache = voices
		return voices
	}

	onEnd(callback: (spokenMs?: number) => void): void {
		this.endCallback = callback
	}

	onStart(callback: () => void): void {
		this.startCallback = callback
	}

	/** Sentence-level highlighting only; see the file header for the word-level endpoint. */
	onBoundary(_callback: (_charIndex: number) => void): void {
		/* no character timings without the /with-timestamps endpoint */
	}

	destroy(): void {
		this.endTurn()
		this.endCallback = null
		this.startCallback = null
		this.cache.clear()
		this.inflight.clear()
		this.voicesCache = null
	}

	// ===== Private =====

	private cacheKey(text: string, context: SpeechContext): string {
		return speechCacheKey(this.modelId, this.voiceId, text, context, this.stability, this.similarity)
	}

	private passageKey(part: PassagePart): string {
		return `passage:${this.cacheKey(JSON.stringify(part.sentences), part)}`
	}

	/** The passage's recording and cuts, or null when it has to be read by sentence. */
	private async passageFor(key: string, part: PassagePart): Promise<ReturnType<typeof unpackPassage>> {
		if (this.untimed.has(key)) return null
		const packed = await this.cachedOr(key, () => this.fetchPassage(part))
		if (packed.byteLength > 0) return unpackPassage(packed)
		this.cache.delete(key)
		this.untimed.add(key)
		return null
	}

	/** Network failures (offline, DNS) throw instead of returning a status: name the engine in them. */
	private async send(param: RequestUrlParam): Promise<ElevenLabsResponse> {
		try {
			return await this.io.request(param)
		} catch (err) {
			throw new Error(`ElevenLabs: could not reach the server (${messageOf(err)}).`)
		}
	}

	/** MP3 bytes for a sentence: from the cache, from a request already on the wire, or a new request. */
	private synthesize(text: string, context: SpeechContext): Promise<ArrayBuffer> {
		return this.cachedOr(this.cacheKey(text, context), () => this.fetchSpeech(text, context))
	}

	private cachedOr(key: string, fetchBytes: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
		const cached = this.cache.get(key)
		if (cached) return Promise.resolve(cached)
		const pending = this.inflight.get(key)
		if (pending) return pending

		const request = this.storedOrFetched(key, fetchBytes)
			.then((bytes) => {
				this.cache.set(key, bytes)
				return bytes
			})
			.finally(() => {
				this.inflight.delete(key)
			})
		this.inflight.set(key, request)
		return request
	}

	/** The persistent store first; on a miss the network, and what it returns is saved for next time. */
	private async storedOrFetched(key: string, fetchBytes: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
		const store = this.store
		if (!store) return fetchBytes()
		const stored = await this.readStored(store, key)
		if (stored) return stored
		const bytes = await fetchBytes()
		if (bytes.byteLength > 0) void store.put(key, bytes).catch(() => { /* a clip that was not kept is fetched again */ })
		return bytes
	}

	private async readStored(store: SpeechAudioStore, key: string): Promise<ArrayBuffer | null> {
		try {
			return await store.get(key)
		} catch {
			return null
		}
	}

	/** A passage packed with its cuts; no bytes when the timing that came back does not fit the text. */
	private async fetchPassage(part: PassagePart): Promise<ArrayBuffer> {
		const res = await this.requestSpeech('/with-timestamps', 'application/json', passageText(part.sentences), part)
		const body = res.json as { audio_base64?: string; alignment?: Alignment } | null
		if (!body?.audio_base64) throw new Error('ElevenLabs: the server answered with no audio.')
		// One sentence needs no cuts, so no timing either
		const cuts = part.sentences.length === 1 ? [] : sentenceCuts(part.sentences, body.alignment)
		if (!cuts) return new ArrayBuffer(0)
		const audio = base64ToBytes(body.audio_base64)
		return packPassage(audio, await cutsInSilence(audio, cuts))
	}

	private async fetchSpeech(text: string, context: SpeechContext): Promise<ArrayBuffer> {
		const res = await this.requestSpeech('', 'audio/mpeg', text, context)
		// Not instanceof: the buffer can come from another realm than this window's.
		if (typeof res.arrayBuffer?.byteLength !== 'number' || res.arrayBuffer.byteLength === 0) {
			throw new Error('ElevenLabs: the server answered with no audio.')
		}
		return res.arrayBuffer
	}

	private async requestSpeech(endpoint: string, accept: string, text: string, context: SpeechContext): Promise<ElevenLabsResponse> {
		const res = await this.send({
			url: `${API_BASE}/text-to-speech/${encodeURIComponent(this.voiceId)}${endpoint}?output_format=${OUTPUT_FORMAT}`,
			method: 'POST',
			headers: {
				'xi-api-key': this.apiKey,
				'Content-Type': 'application/json',
				'Accept': accept,
			},
			body: JSON.stringify(buildSpeechBody({
				text,
				modelId: this.modelId,
				stability: this.stability,
				similarity: this.similarity,
				previousText: context.previousText,
				nextText: context.nextText,
			})),
			throw: false,
		})

		if (res.status !== 200) {
			let reason = ''
			try {
				reason = elevenLabsReason(res.json)
			} catch {
				// The body was not JSON: the status alone says what went wrong.
			}
			throw new Error(describeElevenLabsError(res.status, reason))
		}
		return res
	}

	/** Plays this turn's bytes. Settles when the clip ends (resolve), fails (reject) or is stopped (resolve). */
	private playBytes(bytes: ArrayBuffer, passage?: Clip['passage']): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			let loaded: LoadedAudio
			try {
				loaded = this.io.load(bytes)
			} catch (err) {
				reject(new Error(`ElevenLabs: audio playback failed (${messageOf(err)}).`))
				return
			}

			const clip: Clip = { loaded, resolve, reject, passage }
			// Only one clip ever sounds: whatever was here belongs to an ended turn.
			const stale = this.clip
			if (stale) {
				this.release(stale)
				stale.resolve()
			}
			this.clip = clip
			loaded.audio.playbackRate = this.rate

			loaded.audio.onended = () => {
				if (this.clip !== clip) return
				const spokenMs = this.spokenMs(clip, loaded.audio.duration)
				this.release(clip)
				this.paused = false
				this.endCallback?.(spokenMs)
				clip.resolve()
			}
			loaded.audio.onerror = () => {
				if (this.clip !== clip) return
				this.release(clip)
				clip.reject(new Error('ElevenLabs: audio playback failed.'))
			}
			if (passage) this.moveTo(clip, passage.position)

			// Paused while the bytes were on the way: hold the clip, resume() starts it.
			if (!this.paused) this.start(clip)
		})
	}

	private start(clip: Clip): void {
		this.startCallback?.()
		this.watchCut(clip)
		clip.loaded.audio.play().catch((err: unknown) => {
			// A pause or stop right after play() interrupts it; that is not a failure.
			if (this.clip !== clip || this.paused) return
			this.release(clip)
			clip.reject(new Error(`ElevenLabs: audio playback failed (${messageOf(err)}).`))
		})
	}

	private static startOf(clip: Clip): number {
		return clip.passage?.cuts[clip.passage.position - 1] ?? 0
	}

	private moveTo(clip: Clip, position: number): void {
		if (!clip.passage) return
		// Only reading on to the next sentence may start a little off its cut: Repeat and Previous go back to it
		const tolerance = position === clip.passage.position + 1 ? SEEK_TOLERANCE_S : 0
		clip.passage.position = position
		const at = ElevenLabsEngine.startOf(clip)
		if (Math.abs(clip.loaded.audio.currentTime - at) > tolerance) clip.loaded.audio.currentTime = at
	}

	/** How long a passage's sentence took to say; a sentence spoken by itself is not measured. */
	private spokenMs(clip: Clip, end: number): number | undefined {
		if (!clip.passage || !Number.isFinite(end)) return undefined
		return Math.max(0, end - ElevenLabsEngine.startOf(clip)) / this.rate * 1000
	}

	private clearCut(): void {
		if (this.cutTimer) clearTimeout(this.cutTimer)
		this.cutTimer = null
	}

	/** Waits for the end of the current sentence by the audio's own clock. The last one ends with the clip. */
	private watchCut(clip: Clip): void {
		this.clearCut()
		const cut = clip.passage?.cuts[clip.passage.position]
		if (cut === undefined) return
		const left = (cut - clip.loaded.audio.currentTime) / this.rate * 1000
		this.cutTimer = setTimeout(() => {
			this.cutTimer = null
			if (this.clip !== clip || this.paused) return
			if (clip.loaded.audio.currentTime < cut) this.watchCut(clip)
			else this.endPart(clip, cut)
		}, Math.max(MIN_CUT_CHECK_MS, left))
	}

	/** A sentence of a passage ended. Whoever wants the next one asks during the callback; else it stops here. */
	private endPart(clip: Clip, cut: number): void {
		const turn = this.turn
		const { resolve } = clip
		this.endCallback?.(this.spokenMs(clip, cut))
		if (turn === this.turn && this.clip === clip) clip.loaded.audio.pause()
		resolve()
	}

	/** Silences a clip and frees its audio. Its speak() is settled by whoever released it. */
	private release(clip: Clip): void {
		this.clearCut()
		if (this.clip === clip) this.clip = null
		clip.loaded.audio.onended = null
		clip.loaded.audio.onerror = null
		try {
			clip.loaded.audio.pause()
		} catch {
			// An element that never started has nothing to pause.
		}
		clip.loaded.release()
	}

	/** Ends the current turn: its clip goes silent, its speak() resolves, a fetch still out is dropped. */
	private endTurn(): void {
		this.turn++
		const clip = this.clip
		if (clip) {
			this.release(clip)
			clip.resolve()
		}
		this.paused = false
	}
}

/** The cuts moved into the recording's own silences; unchanged where the sound cannot be decoded. */
async function cutsInSilence(audio: ArrayBuffer, cuts: number[]): Promise<number[]> {
	if (cuts.length === 0 || typeof OfflineAudioContext === 'undefined') return cuts
	try {
		// Decoding empties the buffer it is given, so it gets a copy
		const sound = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(audio.slice(0))
		return snapToSilence(cuts, sound.getChannelData(0), sound.sampleRate)
	} catch {
		return cuts
	}
}
