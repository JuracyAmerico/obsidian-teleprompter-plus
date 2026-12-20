import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { paneToScroll } from './note-pane'

describe('the pane a section jump scrolls (ISC-271)', () => {
	test('the note open twice: the tab on screen wins over a hidden one before it', () => {
		expect(paneToScroll([{ view: 'pinned', shown: false }, { view: 'visible', shown: true }])).toBe('visible')
	})

	test('only a hidden tab: it is still kept in place', () => {
		expect(paneToScroll([{ view: 'hidden', shown: false }])).toBe('hidden')
	})

	test('no pane shows the note', () => {
		expect(paneToScroll([])).toBeNull()
	})

	test('the app asks every open pane whether it is on screen', () => {
		const app = readFileSync(join(import.meta.dir, 'TeleprompterApp.svelte'), 'utf8')
		const start = app.indexOf('function resolveMarkdownViewForCurrentNote(')
		const body = app.slice(start, app.indexOf('const EDITOR_TOP_MARGIN_PX', start))
		expect(body).toContain('shown: view.containerEl.isShown()')
		expect(body).toContain('return paneToScroll(panes)')
	})
})
