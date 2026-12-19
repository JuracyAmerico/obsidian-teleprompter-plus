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
		return (await this.adapter.exists(this.path)) ? parsePracticeWords(await this.adapter.read(this.path)) : []
	}

	/** Rejects when the file cannot be read or written; the next change still runs. */
	update(change: (words: PracticeWord[]) => PracticeWord[]): Promise<void> {
		const run = this.queue.then(async () => {
			const before = await this.load()
			const after = serializePracticeWords(change(before))
			if (after !== serializePracticeWords(before)) await this.adapter.write(this.path, after)
		})
		this.queue = run.catch(() => undefined)
		return run
	}
}
