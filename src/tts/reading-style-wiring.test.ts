import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'

/** Source-text guards for the parts bun cannot mount: the Svelte view, the plugin class, the settings tab. */
const root = join(import.meta.dir, '..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const app = read('TeleprompterApp.svelte')
const main = read('main.ts')
const settings = read('settings.ts')

describe('ISC-244: the style is chosen in four places and they agree', () => {
	test('one setter saves it, tells the open prompter and tells the remotes', () => {
		const setter = main.slice(main.indexOf('setReadingStyle(style: ReadingStyle'), main.indexOf('broadcastState(state: ExtendedBroadcastState)'))
		expect(setter).toContain('this.settings.ttsReadingStyle = style')
		expect(setter).toContain('this.saveSettings()')
		expect(setter).toContain("new CustomEvent('teleprompter:tts-style', { detail: { style } })")
		expect(setter).toContain('this.broadcastState({ readAloudStyle: style })')
	})

	test('panel, settings and commands all go through it', () => {
		expect(app).toContain('onclick={() => plugin?.setReadingStyle(style)}')
		expect(settings).toContain('if (isReadingStyle(value)) this.plugin.setReadingStyle(value)')
		for (const id of ['cycle', 'off', 'practice', 'flow']) expect(main).toContain(`id: 'read-aloud-style-${id}'`)
	})

	test('the engine is built with it, and the floating window shares it', () => {
		expect(app).toContain('readingStyle: settings.ttsReadingStyle')
		expect(app).toContain('ttsService?.setReadingStyle(data.ttsStyle)')
		expect(app).toContain('if (data.ttsPhase !== undefined) ttsPhase = data.ttsPhase')
	})

	test('a saved value that is not a style, or a wait out of range, is corrected on load', () => {
		expect(main).toContain('if (!isReadingStyle(s.ttsReadingStyle)) s.ttsReadingStyle = d.ttsReadingStyle')
		expect(main).toContain('s.ttsPracticeFactor = this.clamp(s.ttsPracticeFactor, 1, 3)')
	})

	test('the badge is inside the reading area, not behind the toolbar', () => {
		const badge = app.indexOf('class="tts-status-overlay"')
		expect(badge).toBeGreaterThan(app.indexOf('<div class="voice-status-overlay">'))
		expect(badge).toBeLessThan(app.indexOf('class="content-area"'))
	})

	test('the badge says whose turn it is', () => {
		expect(app).toContain("ttsPhase === 'your-turn' ? 'Your turn' : ttsPhase === 'preparing' ? 'Preparing voice' : 'Reading aloud'")
	})
})

describe('ISC-239: the script keeps a delivery cue only for a voice that performs it', () => {
	test('headings never carry one, text does when the voice and the word allow it', () => {
		expect(app).toContain('performsDeliveryCues(ttsService.getState().engineName, settings.elevenLabsModelId)')
		expect(app).toContain('const text = spokenTextOf(el, performs)')
		expect(app).toContain('currentHeading = spokenTextOf(el)\n')
	})
})

describe('ISC-245: remotes set and see the style', () => {
	test('the four commands are registered and the state carries the three fields', () => {
		for (const name of ['read-aloud-style-off', 'read-aloud-style-practice', 'read-aloud-style-flow', 'cycle-read-aloud-style']) {
			expect(main).toContain(`registerCommand('${name}'`)
		}
		expect(app).toContain('readAloudStyle: ttsStyle')
		expect(app).toContain('readAloudState: ttsPlaybackState')
		expect(app).toContain("readAloudPhase: ttsPlaybackState === 'playing' ? ttsPhase : null")
	})

	test('closing the prompter while it reads tells the remotes the reading is over', () => {
		expect(app).toContain("if (wasReading) plugin?.broadcastState({ readAloudState: 'idle', readAloudPhase: null })")
		// Its own reading, not the floating window's that this view mirrors
		expect(app).toContain("const wasReading = ttsService.getState().playbackState !== 'idle'")
	})
})
