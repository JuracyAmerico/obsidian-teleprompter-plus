/**
 * The bullets each section of the Jump to Section list can open. Pure, so the rules are testable
 * without the Svelte component.
 *
 * Bullets stay out of the section list itself: section numbers are shared with the phone, the Stream
 * Deck, the takes and the progress markers, and a bullet among them would shift every one.
 */

/** One heading or list item, in page order. */
export type OutlineItem =
	| { kind: 'heading'; id: string }
	| { kind: 'bullet'; text: string; lead: string }

/** The longest label before it is cut at a word. */
const MAX_LABEL = 60

/**
 * What a bullet is called in the list: its bold opening words when it starts with them
 * ("Customer health and monitoring"), else its first words. Cues in brackets are left out.
 */
export function bulletLabel(text: string, lead = ''): string {
	const clean = (value: string) => value.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim()
	const whole = clean(text)
	const bold = clean(lead).replace(/[:.,;]+$/, '')
	const label = bold && whole.startsWith(bold) ? bold : whole
	if (label.length <= MAX_LABEL) return label
	const cut = label.slice(0, MAX_LABEL)
	const space = cut.lastIndexOf(' ')
	return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[:.,;]+$/, '')}…`
}

/**
 * Labels by section id. A label's place in its array is the bullet's place in its section on the
 * page, so a bullet with no words keeps its place with an empty label. Bullets above the first
 * section belong to none.
 */
export function bulletsBySection(outline: readonly OutlineItem[]): Map<string, string[]> {
	const found = new Map<string, string[]>()
	let section: string | null = null
	for (const item of outline) {
		if (item.kind === 'heading') section = item.id
		else if (section !== null) {
			const labels = found.get(section) ?? []
			labels.push(bulletLabel(item.text, item.lead))
			found.set(section, labels)
		}
	}
	for (const [id, labels] of found) if (labels.every(label => label === '')) found.delete(id)
	return found
}

/** The open sections after the all-bullets button: every one, or none when all are open already. */
export function toggleAllBullets(sections: Iterable<string>, open: ReadonlySet<string>): Set<string> {
	const all = [...sections]
	return all.every(id => open.has(id)) ? new Set() : new Set(all)
}
