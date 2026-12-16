/**
 * Delivery cues: the stage cues that tell a voice how to say a line, `[warm]`, `[thoughtful, unhurried]`.
 *
 * ElevenLabs v4 performs a bracket it understands and reads the others aloud: sent `[STAR: Situation]`
 * it said "Situation" (tested 2026-12-16). So a cue is sent only when every word in it is on this list.
 * Anything else stays what it always was, a note for the reader's eyes.
 */

const WORDS = [
	// English
	'warm', 'warmly', 'calm', 'calmly', 'curious', 'curiously', 'thoughtful', 'thoughtfully', 'confident',
	'confidently', 'excited', 'excitedly', 'enthusiastic', 'happy', 'cheerful', 'friendly', 'proud', 'grateful',
	'serious', 'seriously', 'quiet', 'quietly', 'soft', 'softly', 'gentle', 'gently', 'whisper', 'whispers',
	'whispering', 'loud', 'loudly', 'firm', 'firmly', 'determined', 'energetic', 'playful', 'dry', 'surprised',
	'concerned', 'reassuring', 'sincere', 'relaxed', 'unhurried', 'slow', 'slowly', 'fast', 'quickly',
	'emphatic', 'dramatic', 'smiling', 'smile', 'laughs', 'laughing', 'chuckles', 'sighs', 'picking up energy',
	// Portuguese
	'acolhedor', 'calmo', 'curioso', 'pensativo', 'confiante', 'animado', 'empolgado', 'feliz', 'alegre',
	'orgulhoso', 'sério', 'baixinho', 'suave', 'sussurrando', 'firme', 'surpreso', 'sincero', 'tranquilo',
	'sem pressa', 'devagar', 'rápido', 'sorrindo', 'rindo', 'suspira',
	// French
	'chaleureux', 'calme', 'curieux', 'pensif', 'confiant', 'enthousiaste', 'heureux', 'joyeux', 'fier',
	'sérieux', 'doux', 'doucement', 'chuchotant', 'ferme', 'surpris', 'sincère', 'détendu', 'lentement',
	'souriant', 'en souriant', 'en riant', 'soupire',
]

const BUILT_IN: ReadonlySet<string> = new Set(WORDS)

function normalized(word: string): string {
	return word.normalize('NFC').trim().toLowerCase()
}

/** The reader's own words from Settings: commas or lines. */
export function parseDeliveryWords(list: string): Set<string> {
	return new Set((list || '').split(/[,\n]/).map(normalized).filter(Boolean))
}

/** True when every comma-separated word of the cue is a delivery word. The brackets are optional. */
export function isDeliveryCue(cue: string, extra: ReadonlySet<string> = new Set()): boolean {
	const words = cue.trim().replace(/^\[|\]$/g, '').split(',').map(normalized)
	return words.every(word => BUILT_IN.has(word) || extra.has(word))
}

/** The voices that perform a cue. Every other one would read it aloud. */
export function performsDeliveryCues(engineName: string, modelId: string): boolean {
	return engineName === 'ElevenLabs' && modelId.startsWith('eleven_v4')
}

/** A piece that holds cues and no words has nothing to say by itself. */
export function isOnlyCues(text: string): boolean {
	return /^(?:\s*\[[^\]]*\]\s*)+[.,;:!?…]*$/.test(text)
}
