import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'

/** Source-text guards: bun cannot mount the Svelte view or the settings page. */
const read = (file: string): string => readFileSync(join(import.meta.dir, file), 'utf8')
const app = read('TeleprompterApp.svelte')
const OPTIONS = ['voiceTrackingShowWordHighlight', 'voiceCommands', 'practiceWords']

describe('ISC-269: the microphone panel', () => {
	const mic = app.slice(app.indexOf('control-with-popup voice-control-group'), app.indexOf('btn-voice-settings'))
	test('a right-click opens it and a click still only starts or stops the microphone', () => {
		expect(mic).toContain('onclick={toggleVoiceTracking}')
		expect(mic).toContain('oncontextmenu={(e) => { e.preventDefault(); toggleVoiceSettings() }}')
	})
	test('the button answers a right-click with voice tracking off: a disabled button hears nothing', () => {
		expect(mic).not.toMatch(/\sdisabled=/)
	})
	test('the panel and the settings page change each option through the one setter', () => {
		expect(app).toContain('plugin?.setVoiceOption(option, (e.target as HTMLInputElement).checked)')
		for (const option of OPTIONS) {
			expect(app).toContain(`['${option}', `)
			expect(read('settings.ts')).toContain(`this.plugin.setVoiceOption('${option}', value as boolean)`)
		}
		expect(read('main.ts')).toContain("new CustomEvent('teleprompter:voice-options')")
	})
})
