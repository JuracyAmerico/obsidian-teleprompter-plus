/**
 * Where a spoken sentence sits on the page (ISC-248).
 *
 * Read aloud speaks sentence by sentence but knows only the block each one came from, so a long
 * paragraph lit up whole. The spoken text differs from the rendered text in spaces, punctuation and
 * cues, never in its letters, so the two are matched on letters and digits alone. The place is kept as
 * a count of letters from the start of the block, not as a DOM position: voice tracking rewraps the
 * words while the script is open, and a count survives that.
 */

/** A sentence's first letter, counted from the start of its block, and how many letters it has. */
export interface SentencePlace {
	at: number
	length: number
}

/** A stretch of text across several text nodes, as piece indexes and offsets in them. */
export interface TextSpan {
	startPiece: number
	startOffset: number
	endPiece: number
	endOffset: number
}

const LETTER = /[\p{L}\p{N}]/u

export function lettersOf(text: string): string {
	return text.replace(/[^\p{L}\p{N}]+/gu, '')
}

/**
 * The place of each sentence, or null where the spoken words are not the words on the page (the
 * introduction to a table). `blocks` gives each sentence's block as a stretch of `stream`, the letters
 * of the whole script without its cues; a sentence starts in its block and may end in the next one.
 */
export function placeSentences(
	stream: string,
	sentences: string[],
	blocks: Array<{ start: number; end: number } | null>
): Array<SentencePlace | null> {
	let cursor = 0
	return sentences.map((sentence, i) => {
		const block = blocks[i]
		if (!block) return null
		const find = (words: string, from: number): number => {
			if (!words) return -1
			const found = stream.indexOf(words, from)
			return found >= 0 && found < block.end ? found : -1
		}
		// A performed cue is in the spoken text and never in the stream
		for (const words of new Set([lettersOf(sentence), lettersOf(sentence.replace(/\[[^\]]*\]/g, ''))])) {
			// After the sentence before it, so a sentence said twice in a block lights up in turn
			let found = find(words, Math.max(block.start, cursor))
			if (found < 0) found = find(words, block.start)
			if (found < 0) continue
			cursor = found + words.length
			return { at: found - block.start, length: words.length }
		}
		return null
	})
}

/** The stretch holding a place, with the quotes and full stop that touch it. Null past the text. */
export function spanOf(pieces: string[], place: SentencePlace): TextSpan | null {
	let seen = 0
	let start: { piece: number; offset: number } | null = null
	for (let piece = 0; piece < pieces.length; piece++) {
		const text = pieces[piece]
		let offset = 0
		for (const character of text) {
			const next = offset + character.length
			if (LETTER.test(character)) {
				if (!start && seen >= place.at) start = { piece, offset }
				seen += character.length
				if (start && seen >= place.at + place.length) {
					return {
						startPiece: start.piece,
						startOffset: start.offset - (/\S*$/.exec(pieces[start.piece].slice(0, start.offset))?.[0].length ?? 0),
						endPiece: piece,
						endOffset: next + (/^\S*/.exec(text.slice(next))?.[0].length ?? 0),
					}
				}
			}
			offset = next
		}
	}
	return null
}

/** Above this many comparisons a rewrite is matched by its order alone. */
const MATCH_LIMIT = 4_000_000

/**
 * The note was saved while it was being read (ISC-250): for each sentence of the reading, the sentence
 * of the new page that stands in its place. The same words match first; a reworded sentence takes the
 * place between its neighbours, and a deleted one the nearest line before it. Empty when the new page
 * has no sentences.
 */
export function followSentences(spoken: string[], page: string[]): number[] {
	if (!page.length) return []
	const a = spoken.map(lettersOf)
	const b = page.map(lettersOf)
	const match: number[] = a.map(() => -1)
	let head = 0
	while (head < a.length && head < b.length && a[head] === b[head]) { match[head] = head; head++ }
	let tail = 0
	while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
		match[a.length - 1 - tail] = b.length - 1 - tail
		tail++
	}
	const rows = a.length - tail - head
	const cols = b.length - tail - head
	if (rows * cols <= MATCH_LIMIT) {
		// Longest run of sentences in common between the two edited middles
		const best = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1))
		for (let i = rows - 1; i >= 0; i--) {
			for (let j = cols - 1; j >= 0; j--) {
				best[i][j] = a[head + i] === b[head + j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1])
			}
		}
		for (let i = 0, j = 0; i < rows && j < cols;) {
			if (a[head + i] === b[head + j]) { match[head + i] = head + j; i++; j++ }
			else if (best[i + 1][j] >= best[i][j + 1]) i++
			else j++
		}
	}
	let next = b.length
	const limit = match.map(() => 0)
	for (let i = match.length - 1; i >= 0; i--) { limit[i] = next; if (match[i] >= 0) next = match[i] }
	let previous = -1
	return match.map((found, i) => {
		previous = found >= 0 ? found : Math.max(0, Math.min(previous + 1, limit[i] - 1))
		return previous
	})
}

const CUE = '.tp-stage-cue'

function textNodes(root: HTMLElement, from?: HTMLElement): Text[] {
	const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode: node => node.parentElement?.closest(CUE) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
	})
	if (from) walker.currentNode = from
	const nodes: Text[] = []
	while (walker.nextNode()) nodes.push(walker.currentNode as Text)
	return nodes
}

/** Places for a whole script: each sentence with the element it was read from. */
export function placesIn(root: HTMLElement, sentences: string[], owners: HTMLElement[]): Array<SentencePlace | null> {
	const wanted = new Set(owners)
	const extents = new Map<HTMLElement, { start: number; end: number }>()
	let stream = ''
	for (const node of textNodes(root)) {
		const letters = lettersOf(node.data)
		const start = stream.length
		stream += letters
		for (let el = node.parentElement; el && el !== root; el = el.parentElement) {
			if (!wanted.has(el)) continue
			const extent = extents.get(el)
			if (extent) extent.end = stream.length
			else extents.set(el, { start, end: stream.length })
		}
	}
	return placeSentences(stream, sentences, owners.map(owner => extents.get(owner) ?? null))
}

/** The sentence as a range on the page as it is now. Null when the block has gone or has changed. */
export function rangeOf(root: HTMLElement, owner: HTMLElement, place: SentencePlace): Range | null {
	if (!root.contains(owner)) return null
	const nodes = textNodes(root, owner)
	const span = spanOf(nodes.map(node => node.data), place)
	if (!span) return null
	const range = root.ownerDocument.createRange()
	range.setStart(nodes[span.startPiece], span.startOffset)
	range.setEnd(nodes[span.endPiece], span.endOffset)
	return range
}

/** Its name in the page's highlight registry, and in the styles as `::highlight(tp-read-aloud)`. */
export const READ_ALOUD_HIGHLIGHT = 'tp-read-aloud'

/** Paints a range without touching the page. Each window has its own registry. False if it has none. */
export function paintRange(range: Range): boolean {
	const view = range.startContainer.ownerDocument?.defaultView
	if (!view?.CSS?.highlights || typeof view.Highlight === 'undefined') return false
	view.CSS.highlights.set(READ_ALOUD_HIGHLIGHT, new view.Highlight(range))
	return true
}

export function clearPaint(root: HTMLElement): void {
	const view = root.ownerDocument.defaultView
	view?.CSS?.highlights?.delete(READ_ALOUD_HIGHLIGHT)
}
