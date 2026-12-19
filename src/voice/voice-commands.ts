/**
 * Voice commands for rehearsing: "Prompter, pause". Only the separate word "prompter" counts, so
 * "teleprompter" never starts one, and the words of a command are never matched against the script.
 */

import { foldWord, tokenizeWords } from './word-tokenizer'

export type VoiceCommand = 'pause' | 'resume' | 'next' | 'back' | 'again' | 'findMe'

const WAKE_WORD = 'prompter'

const PHRASES: ReadonlyArray<[VoiceCommand, readonly string[]]> = [
	['pause', ['pause']],
	['resume', ['resume']],
	['resume', ['continue']],
	['next', ['next']],
	['back', ['back']],
	['again', ['again']],
	['findMe', ['find', 'me']],
]

/** Given to the recognizer with the script's own rare words, or it writes "promoter" and "prompt her". */
export const COMMAND_HINTS: readonly string[] = ['Prompter', ...PHRASES.map(([, words]) => words.join(' '))]

/** The same command again this soon is the recognizer revising its text, not the reader repeating it. */
const SAME_COMMAND_MS = 1000

interface Found {
	command: VoiceCommand
	/** The word after the command's last one. */
	end: number
}

function commandsIn(words: readonly string[]): Found[] {
	const found: Found[] = []
	words.forEach((word, i) => {
		if (word !== WAKE_WORD) return
		const phrase = PHRASES.find(([, said]) => said.every((part, k) => words[i + 1 + k] === part))
		if (phrase) found.push({ command: phrase[0], end: i + 1 + phrase[1].length })
	})
	return found
}

/** The text ends in "prompter" or in the start of a command: the next word decides. */
function isPending(words: readonly string[]): boolean {
	const wake = words.lastIndexOf(WAKE_WORD)
	if (wake < 0) return false
	const said = words.slice(wake + 1)
	return PHRASES.some(([, phrase]) => said.length < phrase.length && said.every((part, k) => part === phrase[k]))
}

/** The commands a script spells out itself ("Prompter, next"): reading them must not run them. */
export function commandsWrittenIn(script: readonly string[]): Set<VoiceCommand> {
	return new Set(commandsIn(script.map(foldWord)).map(item => item.command))
}

export interface HeardCommands {
	commands: VoiceCommand[]
	/** The words meant for the script, or null while a command may be under way. */
	said: string | null
}

/** Finds each command once in a recognizer's growing, sometimes revised, text. */
export class CommandListener {
	private taken = 0
	private last: VoiceCommand | null = null
	private lastAt = -Infinity

	next(text: string, isFinal: boolean, ignored: ReadonlySet<VoiceCommand>, now = Date.now()): HeardCommands {
		const tokens = tokenizeWords(text).map(token => token.value)
		const words = tokens.map(foldWord)
		const found = commandsIn(words).filter(item => !ignored.has(item.command))
		// Fewer than before: a new utterance has started
		const commands = found.slice(Math.min(this.taken, found.length)).map(item => item.command).filter(command => {
			const again = command === this.last && now - this.lastAt < SAME_COMMAND_MS
			this.last = command
			this.lastAt = now
			return !again
		})
		this.taken = isFinal ? 0 : found.length
		if (!isFinal && isPending(words)) return { commands, said: null }
		const after = found.at(-1)?.end
		return { commands, said: after === undefined ? text : tokens.slice(after).join(' ') || null }
	}

	reset(): void {
		this.taken = 0
		this.last = null
	}
}
