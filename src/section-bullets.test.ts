import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { parseCommand } from './commands'
import { bulletLabel, bulletsBySection, toggleAllBullets } from './section-bullets'
import type { OutlineItem } from './section-bullets'

const bullet = (text: string, lead = ''): OutlineItem => ({ kind: 'bullet', text, lead })
const heading = (id: string): OutlineItem => ({ kind: 'heading', id })

describe('ISC-249: a section opens to its bullets', () => {
	test('a bullet is named by its bold opening words, else by its first words', () => {
		expect(bulletLabel('Health and monitoring: built alerts for the team.', 'Health and monitoring:')).toBe('Health and monitoring')
		expect(bulletLabel('[warm] Built   alerts\nfor the team.')).toBe('Built alerts for the team.')
		// Bold in the middle is emphasis, not a name
		expect(bulletLabel('Built alerts for the team.', 'alerts')).toBe('Built alerts for the team.')
		const long = bulletLabel('word '.repeat(40))
		expect(long.length).toBeLessThanOrEqual(61)
		expect(long.endsWith('word…')).toBe(true)
	})

	test('each bullet goes to the section above it, and keeps its place on the page', () => {
		const found = bulletsBySection([bullet('Loose'), heading('a'), bullet('One'), bullet('[pause]'), bullet('Three'), heading('b'), heading('c'), bullet('')])
		expect([...found]).toEqual([['a', ['One', '', 'Three']]])
	})

	test('the all-bullets button opens every section, then closes every one', () => {
		expect(toggleAllBullets(['a', 'b'], new Set(['a']))).toEqual(new Set(['a', 'b']))
		expect(toggleAllBullets(['a', 'b'], new Set(['a', 'b']))).toEqual(new Set())
	})
})

describe('ISC-249: wiring', () => {
	const app = readFileSync(join(import.meta.dir, 'TeleprompterApp.svelte'), 'utf8')

	test('closed until asked, and never part of the section list', () => {
		expect(app).toContain('let openBullets = $state<Set<string>>(new Set())')
		const list = app.slice(app.indexOf('function extractHeadersFromDOM('), app.indexOf('function scriptOutline('))
		expect(list).not.toContain("'li'")
	})

	test('another note starts closed', () => {
		expect(app).toContain('if (bulletsPath !== openBulletsPath) openBullets = new Set()')
	})

	test('a bullet travels to the floating window with its section', () => {
		const section = { line: 4, text: 'Opening', occurrence: 0 }
		for (const name of ['jump-to-header-by-id', 'tts-from-section']) {
			const command = parseCommand(`teleprompter:${name}`, { headerId: 'header-1', section, bullet: 2 })
			expect(command).toMatchObject({ target: { headerId: 'header-1', section, bullet: 2 } })
			for (const bad of [-1, 1.5, '2', null]) {
				expect(parseCommand(`teleprompter:${name}`, { headerId: 'header-1', bullet: bad })).toMatchObject({ target: { headerId: 'header-1' } })
				expect(JSON.stringify(parseCommand(`teleprompter:${name}`, { headerId: 'header-1', bullet: bad }))).not.toContain('bullet')
			}
		}
		expect(app).toContain('if (id) jumpToHeader(id, target.bullet)')
		expect(app).toContain('if (id) void startTTSFromSection(id, target.bullet)')
	})
})
