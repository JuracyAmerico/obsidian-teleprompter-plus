/** One open editor showing the prompted note. */
export interface NotePane<V> {
	view: V
	/** False for a tab behind another one. */
	shown: boolean
}

/**
 * The pane a section jump scrolls. The same note can be open twice, and the first tab found may be
 * the hidden one: the jump then moved a pane nobody could see. A pane on screen wins.
 */
export function paneToScroll<V>(panes: readonly NotePane<V>[]): V | null {
	return (panes.find(pane => pane.shown) ?? panes[0])?.view ?? null
}
