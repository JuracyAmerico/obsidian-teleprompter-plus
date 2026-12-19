import { describe, expect, mock, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { PracticeWordStore } from './practice-word-store'
import { pickImportableSettings } from './settings-import'
import { obsidianStub } from './test-support/obsidian-stub'
import type { PracticeWord } from './voice/practice-words'

void mock.module('obsidian', () => obsidianStub)
const { DEFAULT_SETTINGS } = await import('./settings')
const read = (file: string): string => readFileSync(join(import.meta.dir, file), 'utf8')
const app = read('TeleprompterApp.svelte')

describe('ISC-254: nothing is collected unless the reader turned it on', () => {
	test('off by default, and only the settings tab turns it on', () => {
		expect(DEFAULT_SETTINGS.practiceWords).toBe(false)
		expect(DEFAULT_SETTINGS.voiceCorrections).toBe('')
		expect(read('main.ts')).toContain('s.practiceWords = s.practiceWords === true')
		expect(pickImportableSettings({ practiceWords: true }, DEFAULT_SETTINGS)).toEqual({})
	})
	test('the one place that counts checks the setting first', () => {
		const count = app.slice(app.indexOf('function countPracticeWords('), app.indexOf('async function toggleVoiceTracking('))
		expect(count.indexOf('if (!settings.practiceWords')).toBeGreaterThan(-1)
		expect(count.indexOf('if (!settings.practiceWords')).toBeLessThan(count.indexOf('plugin.recordHeardWords('))
		expect(app.split('recordHeardWords(').length).toBe(2)
	})
	test('corrections reach a running service and a new one', () => {
		expect(app.split('corrections: parseCorrections(settings.voiceCorrections)').length).toBe(3)
	})
})

describe('the file', () => {
	const entry = (word: string): PracticeWord => ({ word, heardAs: { x: 1 }, rehearsals: [], sentence: '', notePath: 'a.md' })
	test('changes queue, an unchanged list is not written, a failure does not block the next', async () => {
		let text: string | null = null
		let writes = 0
		let fail = false
		const store = new PracticeWordStore({
			exists: async () => text !== null,
			read: async () => text ?? '',
			write: async (_path, data) => { if (fail) throw new Error('disk'); writes++; text = data },
		}, 'p.json')
		await Promise.all([store.update(words => [...words, entry('one')]), store.update(words => [...words, entry('two')])])
		expect((await store.load()).map(item => item.word)).toEqual(['one', 'two'])
		await store.update(words => words)
		expect(writes).toBe(2)
		fail = true
		expect(store.update(() => [])).rejects.toThrow('disk')
		fail = false
		await store.update(words => [...words, entry('three')])
		expect((await store.load()).length).toBe(3)
	})
})
