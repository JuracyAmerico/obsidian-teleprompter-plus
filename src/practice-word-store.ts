/** Reads and writes the words to practise (voice/practice-words.ts), one change after another, like the take log. */

import type { TakeFileAdapter } from './take-store'
import { parsePracticeWords, serializePracticeWords, type PracticeWord } from './voice/practice-words'

export class PracticeWordStore {
	private queue: Promise<unknown> = Promise.resolve()

	constructor(
		private readonly adapter: TakeFileAdapter,
		private readonly path: string,
	) {}

	async load(): Promise<PracticeWord[]> {
		return parsePracticeWords(await this.text()) ?? []
	}

	private async text(): Promise<string | null> {
		return (await this.adapter.exists(this.path)) ? this.adapter.read(this.path) : null
	}

	/** A damaged file is copied to "<name>.damaged" before a new list replaces it. Rejects when the file cannot be read or written; the next change still runs. */
	update(change: (words: PracticeWord[]) => PracticeWord[]): Promise<void> {
		const run = this.queue.then(async () => {
			const text = await this.text()
			const read = parsePracticeWords(text)
			const before = read ?? []
			const after = serializePracticeWords(change(before))
			if (after === serializePracticeWords(before)) return
			if (read === null && text !== null) await this.adapter.write(`${this.path}.damaged`, text)
			await this.adapter.write(this.path, after)
		})
		this.queue = run.catch(() => undefined)
		return run
	}
}
