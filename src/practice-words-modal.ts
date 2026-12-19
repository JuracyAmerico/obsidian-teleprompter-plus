import { Modal, Setting } from 'obsidian'
import type { App } from 'obsidian'
import { timesMissed, timesRight, wordsToPractise, writtenInstead, type PracticeWord } from './voice/practice-words'

/** "Show words to practise": the script words voice tracking keeps writing down as something else. */
export class PracticeWordsModal extends Modal {
	constructor(
		app: App,
		private readonly words: readonly PracticeWord[],
		private readonly collecting: boolean,
		/** The note open in the teleprompter: only its sentences can be read aloud. */
		private readonly openNote: string | null,
		private readonly hear: (sentence: string) => void,
	) {
		super(app)
	}

	onOpen(): void {
		const { contentEl } = this
		contentEl.empty()
		new Setting(contentEl)
			.setName('Words to practise')
			.setDesc('Written down as another word in at least two of your last ten rehearsals. It can be the microphone and not you: add those under Word corrections in the voice settings.')
			.setHeading()

		const list = wordsToPractise(this.words)
		if (list.length === 0) {
			contentEl.createEl('p', {
				cls: 'teleprompter-takes-empty',
				text: this.collecting
					? 'Nothing yet. Rehearse with voice tracking; a word shows here once it was misheard in two rehearsals.'
					: 'Turn on "Collect words to practise" in the voice tracking settings, then rehearse with voice tracking.',
			})
			return
		}
		for (const entry of list) {
			const row = new Setting(contentEl)
				.setName(entry.word)
				.setDesc(`Written as ${writtenInstead(entry).slice(0, 3).join(', ')}. Missed ${timesMissed(entry)}, right ${timesRight(entry)}.`)
			row.descEl.createDiv({ cls: 'teleprompter-practice-sentence', text: entry.sentence })
			if (entry.notePath === this.openNote) {
				row.addButton(button => button.setButtonText('Hear it').onClick(() => this.hear(entry.sentence)))
			} else {
				row.descEl.createDiv({ text: `In ${entry.notePath.split('/').pop()?.replace(/\.md$/i, '') ?? entry.notePath}. Open it in the teleprompter to hear this sentence.` })
			}
		}
	}

	onClose(): void {
		this.contentEl.empty()
	}
}
