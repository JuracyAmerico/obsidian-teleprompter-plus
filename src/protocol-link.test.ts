import { describe, expect, test } from 'bun:test'
import { findLinkedNote, isFontFamilyList, linkPlayConsequences } from './protocol-link'

// ISC-233 (audit SEC-02): an imported profile could add CSS through fontFamily.
describe('fontFamily', () => {
	test('a payload with ; : or ( is refused', () => {
		expect(isFontFamilyList('x;background:url(https://e.example/p)')).toBe(false)
		expect(isFontFamilyList('Arial; position: fixed')).toBe(false)
		expect(isFontFamilyList('')).toBe(false)
		expect(isFontFamilyList(42)).toBe(false)
	})
	test('every built-in font list passes, quotes kept', async () => {
		const sources = [
			await Bun.file(new URL('./settings.ts', import.meta.url)).text(),
			await Bun.file(new URL('./TeleprompterApp.svelte', import.meta.url)).text(),
		]
		const lists = sources.flatMap((s) => [...s.matchAll(/fontFamily: '([^']+)'/g)].map((m) => m[1]))
		expect(lists.length).toBeGreaterThan(5)
		for (const l of lists) expect(isFontFamilyList(l)).toBe(true)
		expect(isFontFamilyList('inherit')).toBe(true)
	})
	test('the prompter sets font-family as one property, not inside a style string', async () => {
		const src = await Bun.file(new URL('./TeleprompterApp.svelte', import.meta.url)).text()
		expect(src).not.toContain('font-family: {fontFamily}')
		expect(src).toContain('style:font-family={fontFamily}')
		const main = await Bun.file(new URL('./main.ts', import.meta.url)).text()
		expect(main).toContain('if (!isFontFamilyList(s.fontFamily)) s.fontFamily = d.fontFamily')
	})
})

// ISC-232 (audit PRIV-01, 2026-12-13): any web page can fire obsidian://teleprompter-plus.
const files = [
	{ path: 'Scripts/Intro.md', basename: 'Intro' },
	{ path: 'Private/Bank answers.md', basename: 'Bank answers' },
	{ path: 'A/Notes.md', basename: 'Notes' },
	{ path: 'B/Notes.md', basename: 'Notes' },
]

describe('findLinkedNote', () => {
	test('exact path, with or without .md', () => {
		expect(findLinkedNote(files, 'Scripts/Intro.md')?.path).toBe('Scripts/Intro.md')
		expect(findLinkedNote(files, 'Scripts/Intro')?.path).toBe('Scripts/Intro.md')
	})
	test('a basename only one note has', () => {
		expect(findLinkedNote(files, 'intro')?.path).toBe('Scripts/Intro.md')
	})
	test('never a substring', () => {
		expect(findLinkedNote(files, 'a')).toBeNull()
		expect(findLinkedNote(files, 'Bank')).toBeNull()
		expect(findLinkedNote(files, 'Scripts/Int')).toBeNull()
	})
	test('an ambiguous basename opens nothing', () => {
		expect(findLinkedNote(files, 'Notes')).toBeNull()
	})
})

describe('play from a link', () => {
	test('the confirmation names what OBS will do', () => {
		expect(linkPlayConsequences({})).toEqual([])
		expect(linkPlayConsequences({ obsSyncRecording: true, obsSyncStreaming: true })).toHaveLength(2)
	})
	test('main.ts asks before play and matches no substring', async () => {
		const src = await Bun.file(new URL('./main.ts', import.meta.url)).text()
		const start = src.indexOf('private async handleProtocolAction')
		const body = src.slice(start, src.indexOf('\n\t}\n', start))
		expect(body).toContain('findLinkedNote(')
		expect(body).not.toContain('.includes(searchName)')
		const play = body.slice(body.indexOf("params.play === 'true'"))
		expect(play.indexOf('new ConfirmModal(')).toBeGreaterThan(-1)
		expect(play.indexOf('new ConfirmModal(')).toBeLessThan(play.indexOf("'teleprompter:play'"))
	})
})
