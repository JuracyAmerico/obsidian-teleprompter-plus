import { describe, expect, test } from 'bun:test'
import { cleanDocument } from './text-cleaner'

// Américo, 2026-12-09: read-aloud said "Chris — AWS intro." before every section; the reader can turn that off.
describe('read headings aloud', () => {
	const note = '## Chris — AWS intro\n\nThanks for making the time.\n\n## Chris — closing\n\n[Assignment] Who else should I talk to?\n'

	test('on by default: each heading is the first sentence of its section', () => {
		const doc = cleanDocument(note)
		expect(doc.allSentences[0]).toContain('AWS intro')
		expect(doc.sections.map(s => s.heading)).toEqual(['Chris — AWS intro', 'Chris — closing'])
	})

	test('off: only the script is spoken, and the sections stay', () => {
		const doc = cleanDocument(note, { readHeadings: false })
		expect(doc.allSentences.join(' ')).not.toContain('AWS intro')
		expect(doc.allSentences.join(' ')).not.toContain('closing')
		expect(doc.allSentences).toEqual(['Thanks for making the time.', 'Who else should I talk to?'])
		expect(doc.sections.map(s => s.headingId)).toEqual(['header-0', 'header-1'])
	})
})
