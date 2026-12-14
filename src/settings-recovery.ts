/**
 * Keeping a user's settings when something is wrong with them (ISC-234, ISC-235; audit PRIV-02 and
 * PRIV-03, 2026-12-13).
 *
 * Obsidian's loadData() returns undefined for a data.json it cannot parse, and the plugin used to
 * start on defaults and save them within a second (a remote key is generated at server start),
 * so one bad byte lost the API key, OBS password, profiles and reading positions. A settings file
 * whose nested shapes were wrong (toolbarLayout: {}) stopped the plugin loading at every start.
 */

/** The parts of Obsidian's DataAdapter this needs, so tests can pass a fake. */
export interface SettingsAdapter {
	exists(path: string): Promise<boolean>
	read(path: string): Promise<string>
	write(path: string, data: string): Promise<void>
}

export type RecoveryResult =
	| { kind: 'fine' }
	| { kind: 'saved-copy'; copyPath: string }
	| { kind: 'unsaved'; reason: string }

/** `2026-12-13T21-40-05` from a Date, safe in a file name. */
export function stamp(now: Date): string {
	return now.toISOString().slice(0, 19).replace(/:/g, '-')
}

/**
 * Called when loadData() gave nothing. If data.json exists all the same, it could not be read:
 * copy it to data.json.corrupt-<time> before anything saves. 'unsaved' means the copy failed and
 * the caller must not save over data.json in this session.
 */
export async function preserveUnreadableSettings(
	adapter: SettingsAdapter,
	pluginDir: string,
	now: Date = new Date(),
): Promise<RecoveryResult> {
	const dataPath = `${pluginDir}/data.json`
	let present = false
	try {
		present = await adapter.exists(dataPath)
	} catch (error) {
		return { kind: 'unsaved', reason: `could not check ${dataPath}: ${String(error)}` }
	}
	if (!present) return { kind: 'fine' }
	const copyPath = `${dataPath}.corrupt-${stamp(now)}`
	try {
		await adapter.write(copyPath, await adapter.read(dataPath))
		return { kind: 'saved-copy', copyPath }
	} catch (error) {
		return { kind: 'unsaved', reason: `could not copy ${dataPath}: ${String(error)}` }
	}
}

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

/** A toolbar layout with three string arrays, or a fresh copy of the default. */
export function validToolbarLayout<T extends { primary: string[]; secondary: string[]; hidden: string[] }>(
	value: unknown,
	fallback: T,
): T {
	const v = value as Partial<T> | null
	if (v && typeof v === 'object' && isStringArray(v.primary) && isStringArray(v.secondary) && isStringArray(v.hidden)) {
		return value as T
	}
	return structuredClone(fallback)
}

/** The settings page's remembered cards, or a fresh copy of the default. */
export function validSettingsUI<T extends { expandedCards: string[]; recentSettings: string[] }>(
	value: unknown,
	fallback: T,
): T {
	const v = value as Partial<T> | null
	if (v && typeof v === 'object' && isStringArray(v.expandedCards) && isStringArray(v.recentSettings)) {
		return value as T
	}
	return structuredClone(fallback)
}
