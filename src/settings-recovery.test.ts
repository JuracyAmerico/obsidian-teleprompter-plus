import { describe, expect, mock, test } from 'bun:test'
import { obsidianStub } from './test-support/obsidian-stub'
import { preserveUnreadableSettings, validSettingsUI, validToolbarLayout, type SettingsAdapter } from './settings-recovery'
import { pickImportableSettings } from './settings-import'

void mock.module('obsidian', () => obsidianStub)
const { DEFAULT_SETTINGS } = await import('./settings')

function fakeAdapter(files: Record<string, string>, failWrite = false): SettingsAdapter & { files: Record<string, string> } {
	return {
		files,
		exists: async (p) => p in files,
		read: async (p) => {
			if (!(p in files)) throw new Error('ENOENT')
			return files[p]
		},
		write: async (p, d) => {
			if (failWrite) throw new Error('EACCES')
			files[p] = d
		},
	}
}

const DIR = '.obsidian/plugins/teleprompter-plus'
const NOW = new Date('2026-12-13T21:40:05Z')

// ISC-234 (audit PRIV-02): a data.json Obsidian cannot parse is kept before anything saves.
describe('preserveUnreadableSettings', () => {
	test('a fresh install (no data.json) is fine', async () => {
		expect(await preserveUnreadableSettings(fakeAdapter({}), DIR, NOW)).toEqual({ kind: 'fine' })
	})
	test('an unreadable data.json is copied byte for byte', async () => {
		const bad = '{"elevenLabsApiKey":"k","fontSize":3'
		const a = fakeAdapter({ [`${DIR}/data.json`]: bad })
		const r = await preserveUnreadableSettings(a, DIR, NOW)
		expect(r).toEqual({ kind: 'saved-copy', copyPath: `${DIR}/data.json.corrupt-2026-12-13T21-40-05` })
		expect(a.files[`${DIR}/data.json.corrupt-2026-12-13T21-40-05`]).toBe(bad)
		expect(a.files[`${DIR}/data.json`]).toBe(bad)
	})
	test('a failed copy blocks saving', async () => {
		const r = await preserveUnreadableSettings(fakeAdapter({ [`${DIR}/data.json`]: '{' }, true), DIR, NOW)
		expect(r.kind).toBe('unsaved')
	})
	test('main.ts backs up before it saves, and a blocked session never saves', async () => {
		const src = await Bun.file(new URL('./main.ts', import.meta.url)).text()
		const load = src.slice(src.indexOf('async loadSettings'), src.indexOf('private saveBlocked'))
		expect(load).toContain('preserveUnreadableSettings(')
		expect(load.indexOf('preserveUnreadableSettings(')).toBeLessThan(load.indexOf('this.validateSettings()'))
		const save = src.slice(src.indexOf('async saveSettings'), src.indexOf('async saveSettings') + 200)
		expect(save).toContain('if (this.saveBlocked) return')
	})
})

// ISC-235 (audit PRIV-03): a bad imported toolbarLayout stopped the plugin loading at every start.
describe('nested settings shapes', () => {
	test('an imported toolbarLayout {} survives the import narrowing, so validation must catch it', () => {
		const picked = pickImportableSettings({ toolbarLayout: {} }, DEFAULT_SETTINGS)
		expect(picked).toHaveProperty('toolbarLayout')
	})
	test('a broken toolbarLayout falls back to a copy of the default', () => {
		for (const bad of [{}, null, 'x', { primary: [], secondary: [] }, { primary: [1], secondary: [], hidden: [] }]) {
			const fixed = validToolbarLayout(bad, DEFAULT_SETTINGS.toolbarLayout)
			expect(fixed).toEqual(DEFAULT_SETTINGS.toolbarLayout)
			expect(fixed).not.toBe(DEFAULT_SETTINGS.toolbarLayout)
			expect(() => [...fixed.primary, ...fixed.secondary, ...fixed.hidden]).not.toThrow()
		}
		const good = { primary: ['play'], secondary: [], hidden: ['tts'] }
		expect(validToolbarLayout(good, DEFAULT_SETTINGS.toolbarLayout)).toBe(good)
	})
	test('a broken settingsUI falls back to the default', () => {
		expect(validSettingsUI({ expandedCards: 'x' }, DEFAULT_SETTINGS.settingsUI)).toEqual(DEFAULT_SETTINGS.settingsUI)
	})
	test('validateSettings checks both, and the migration cannot stop the load', async () => {
		const src = await Bun.file(new URL('./main.ts', import.meta.url)).text()
		expect(src).toContain('s.toolbarLayout = validToolbarLayout(s.toolbarLayout, d.toolbarLayout)')
		expect(src).toContain('s.settingsUI = validSettingsUI(s.settingsUI, d.settingsUI)')
		expect(src).toMatch(/try \{\s*this\.migrateToolbarControls\(\)/)
	})
})
