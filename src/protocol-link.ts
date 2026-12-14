/**
 * Rules for the `obsidian://teleprompter-plus` link (ISC-232, audit PRIV-01, 2026-12-13).
 *
 * Any web page can fire this link, so it is an outside surface: it may open a note the user
 * names exactly, and it may only start playback after the user says yes, because playback can
 * start OBS recording or streaming.
 */

export interface LinkableFile {
	path: string
	basename: string
}

/**
 * The note a link names, or null. Exact vault path first, then the same path with `.md`, then a
 * basename that matches exactly one note. Never a substring: before, `note=a` opened the first
 * note whose path contained an "a".
 */
export function findLinkedNote<T extends LinkableFile>(files: readonly T[], notePath: string): T | null {
	const wanted = notePath.trim()
	if (!wanted) return null
	const withMd = wanted.toLowerCase().endsWith('.md') ? wanted : `${wanted}.md`
	const exact = files.find((f) => f.path === wanted) ?? files.find((f) => f.path === withMd)
	if (exact) return exact
	if (wanted.includes('/')) return null
	const name = wanted.replace(/\.md$/i, '').toLowerCase()
	const byName = files.filter((f) => f.basename.toLowerCase() === name)
	return byName.length === 1 ? byName[0] : null
}

/**
 * Is this a plain CSS font list ("Helvetica Neue", Arial, sans-serif)? Letters, digits, spaces,
 * commas, dots, hyphens, underscores and quotes only, at most 200 characters (ISC-233, audit
 * SEC-02). Kept here with the other outside-input rules.
 */
export function isFontFamilyList(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && value.length <= 200 && /^[\w\s,.\-"']+$/.test(value)
}

/** What starting playback from a link will also do, one line each, for the confirmation. */
export function linkPlayConsequences(settings: {
	obsSyncRecording?: boolean
	obsSyncStreaming?: boolean
}): string[] {
	const lines: string[] = []
	if (settings.obsSyncRecording) lines.push('OBS starts recording, if it is connected')
	if (settings.obsSyncStreaming) lines.push('OBS starts streaming, if it is connected')
	return lines
}
