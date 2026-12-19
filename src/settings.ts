import { DEFAULT_PRACTICE_FACTOR, isReadingStyle } from './tts/reading-style'
import type { ReadingStyle } from './tts/reading-style'
import { PluginSettingTab, Setting, setIcon, Notice } from 'obsidian'
import type { App } from 'obsidian'
import type TeleprompterPlusPlugin from './main'
import { ConfirmModal } from './confirm-modal'
import { PromptModal } from './prompt-modal'
import { resolveControlIcon, type IconStyle } from './icon-vocabulary'
import { CONTROL_ICONS } from './action-icons'
import { redactSecrets } from './settings-secrets'
import { describeNetworkChanges, pickImportableSettings, readImportedProfile, type ImportedProfile } from './settings-import'
import { PRACTICE_WORDS_FILE } from './voice/practice-words'
import { VOICE_TRACE_FILE, VOICE_TRACE_MAX_BYTES } from './voice/trace-file'
import { showsMobileInterface } from './platform/device'
import { DESKTOP_ONLY_ENGINES, DESKTOP_ONLY_SETTINGS_TABS, PHONE_OPTIONAL_CONTROLS, forPhone } from './platform/mobile-surface'
import type { NotePositions } from './position-memory'
import { formatClock, parseTargetTime } from './timing/speech-timer'
import type { SectionStopMode } from './takes'

/** Settings-field text for a stored target: empty when there is no default. */
function formatTargetSetting(seconds: number): string {
	return seconds > 0 ? formatClock(seconds) : ''
}

// Hotkey action names
export type HotkeyAction =
	| 'togglePlay'
	| 'speedUp'
	| 'speedDown'
	| 'scrollUp'
	| 'scrollDown'
	| 'pageDown'
	| 'pageUp'
	| 'resetToTop'
	| 'toggleNavigation'
	| 'nextSection'
	| 'prevSection'
	| 'cycleSpeedPreset'
	| 'toggleFullscreen'
	| 'toggleEyeline'
	| 'toggleVoiceTracking'
	| 'toggleTTS'

// Hotkey configuration (key -> action)
/** The voice switches that apply while the microphone is on. */
export type VoiceOption = 'voiceTrackingShowWordHighlight' | 'voiceCommands' | 'practiceWords'

export interface HotkeyConfig {
	[key: string]: HotkeyAction
}

// Voice tracking pace presets
export type VoiceTrackingPacePreset = 'conservative' | 'balanced' | 'responsive' | 'rehearsal' | 'custom'

export interface VoiceTrackingPresetConfig {
	confidenceThreshold: number
	maxJumpDistance: number
	minJumpDistance: number
	windowSize: number
	updateFrequencyMs: number
	animationBaseMs: number
	description: string
}

// Preset configurations for different speaking paces
export const VOICE_TRACKING_PRESETS: Record<Exclude<VoiceTrackingPacePreset, 'custom'>, VoiceTrackingPresetConfig> = {
	conservative: {
		confidenceThreshold: 0.20,   // Same as Balanced: the new matcher is careful by itself, and 0.25 trailed more (ISC-161)
		maxJumpDistance: 2,          // Smaller jumps
		minJumpDistance: 1,          // Respond to small matches
		windowSize: 4,               // Smaller look-ahead
		updateFrequencyMs: 600,      // Less frequent updates
		animationBaseMs: 500,        // Slower, smoother animation
		description: 'Best for non-native speakers or careful reading. Follows closely, small smooth movements.'
	},
	balanced: {
		confidenceThreshold: 0.20,   // Balanced confidence
		maxJumpDistance: 3,          // Moderate jumps
		minJumpDistance: 2,          // Balanced responsiveness
		windowSize: 6,               // Moderate look-ahead
		updateFrequencyMs: 500,      // Balanced updates
		animationBaseMs: 400,        // Balanced animation
		description: 'Default setting. Works well for most speakers at normal pace.'
	},
	responsive: {
		confidenceThreshold: 0.15,   // Lower threshold = more responsive
		maxJumpDistance: 5,          // Larger jumps allowed
		minJumpDistance: 2,          // Quick response
		windowSize: 8,               // Larger look-ahead
		updateFrequencyMs: 400,      // More frequent updates
		animationBaseMs: 300,        // Faster animation
		description: 'For experienced speakers or fast pace. More responsive, larger movements.'
	},
	rehearsal: {
		confidenceThreshold: 0.15,   // Loose — paraphrased speech rarely matches verbatim
		maxJumpDistance: 6,          // Allow catching up after skipped/ad-libbed passages
		minJumpDistance: 1,          // Respond to small confirmations
		windowSize: 10,              // Wide look-ahead absorbs reordering and filler
		updateFrequencyMs: 450,      // Responsive without thrash
		animationBaseMs: 350,        // Smooth catch-up
		description: 'Ad-lib / interview practice. Follows paraphrasing instead of exact words; pairs with the anti-jump guard so losing your place freezes rather than leaps.'
	}
}

export interface TeleprompterSettings {
	wsPort: number
	wsHost: string
	remoteKey: string // phones and other computers must present it; generated on first start (ISC-158)
	autoStartWebSocket: boolean
	showConnectionNotifications: boolean
	// Network Broadcast (multi-device sync)
	networkBroadcastEnabled: boolean
	networkBroadcastInterval: number // ms between broadcasts during playback
	// OBS Integration settings
	obsEnabled: boolean
	obsHost: string
	obsPort: number
	obsPassword: string
	obsAutoConnect: boolean
	obsSyncRecording: boolean // Start/stop streaming software recording with teleprompter play/pause
	obsSyncStreaming: boolean // Start/stop streaming software streaming with teleprompter play/pause
	fontSize: number
	minFontSize: number
	maxFontSize: number
	lineHeight: number
	paddingVertical: number
	paddingHorizontal: number
	textColor: string
	backgroundColor: string
	fontFamily: string
	flipHorizontal: boolean
	flipVertical: boolean
	scrollSyncEnabled: boolean
	showMinimap: boolean
	keepAwake: boolean // Hold the screen awake while reading
	keepAwakeAutoMigrated: boolean // The setting did nothing before 0.12.0, so a saved "off" was never a choice
	notePositions: NotePositions // Where each note was left
	stageCueDisplay: 'hide' | 'dim' | 'show' // How cues such as [pause] show on screen
	hideCallouts: boolean // Leave callouts (legends, reference notes) out of the read script
	pedalArrowKeys: boolean // Arrow keys turn pages, for pedals in arrow mode
	defaultCountdown: number
	showEyeline: boolean
	eyelinePosition: number
	// Focus mode settings
	focusMode: boolean
	focusModeOpacity: number // 0.1-0.5 opacity for dimmed text
	focusModeRange: number // Lines above/below eyeline to keep bright (1-10)
	autoFullScreen: boolean
	// Advanced playback settings
	defaultScrollSpeed: number
	minScrollSpeed: number
	maxScrollSpeed: number
	speedIncrement: number
	// Advanced UI settings
	defaultNavigationWidth: number
	rememberNavigationState: boolean
	autoStartPlaying: boolean
	// Time estimation settings
	speakingPaceWPM: number // Words per minute (default 150)
	showTimeEstimation: boolean
	showElapsedTime: boolean
	timeDisplayStyle: 'compact' | 'full' // compact = toggle, full = both times
	// Rehearsal target: fallback when a note has no `target-time:` in its frontmatter.
	// 0 = no default target (the clock still counts up).
	defaultTargetSeconds: number
	largeTimeDisplay: boolean // Bigger clock, readable from presenting distance
	showTimeOverlay: boolean // Clock over the script itself, not only in the toolbar
	// Where playback pauses when a section's take ends: see SectionStopMode in takes.ts
	sectionStopMode: SectionStopMode
	// Diagnostics, off by default: writes the script and everything heard to voice-trace.jsonl
	// (capped, src/voice/trace-file.ts). Never taken from an imported file or profile.
	voiceTrace: boolean
	// Off by default: counts the script words heard as another word, kept in practice-words.json.
	// Never taken from an imported file or profile.
	practiceWords: boolean
	voiceCommands: boolean // "Prompter, pause" while rehearsing in English
	voiceCorrections: string // "pablo = tableau", one a line: what is heard for a script word
	// Transparency settings
	backgroundOpacity: number // 0-100 (0 = fully transparent, 100 = opaque)
	enableBackgroundTransparency: boolean
	// Custom hotkeys
	customHotkeys: HotkeyConfig
	// Double-click to edit
	doubleClickToEdit: boolean
	// Auto-pause when clicking outside teleprompter (to edit source note)
	autoPauseOnEdit: boolean
	// Developer settings
	debugMode: boolean
	// Voice tracking settings
	voiceTrackingEnabled: boolean
	voiceTrackingLanguage: string
	voiceLanguageAutoMigrated: boolean // en-US was the only choice before 0.12.0, so nobody chose it
	voiceTrackingShowIndicator: boolean
	voiceTrackingScrollBehavior: 'instant' | 'smooth'
	voiceTrackingPacePreset: VoiceTrackingPacePreset  // Preset for speaking pace
	voiceTrackingConfidenceThreshold: number
	voiceTrackingWindowSize: number          // Look-ahead window size (default: 6)
	// Voice tracking tuning parameters (for adjusting to speaking pace)
	voiceTrackingMaxJumpDistance: number     // Max words to scroll at once (default: 3)
	voiceTrackingMinJumpDistance: number     // Min words before scrolling (default: 2)
	voiceTrackingUpdateFrequencyMs: number   // How often to check matches (default: 500ms)
	voiceTrackingAnimationBaseMs: number     // Base scroll animation time (default: 350ms)
	voiceTrackingAnimationPerWordMs: number  // Extra ms per word jumped (default: 50ms)
	voiceTrackingPauseDetection: boolean     // Enable pause detection (default: true)
	voiceTrackingPauseThresholdMs: number    // Time without speech to pause scrolling (default: 1500ms)
	voiceTrackingScrollPosition: number      // Where current word appears on screen (0-100%, default: 30)
	voiceTrackingReadTrail: number           // Words to keep the scroll behind your voice (anti "runs ahead")
	voiceTrackingSmoothness: number          // Scroll-follow smoothness ×100 (e.g. 16 = 0.16)
	voiceTrackingHighlightLead: number       // Highlight offset in words vs voice (+ ahead, - behind)
	voiceTrackingShowWordHighlight: boolean   // Show per-word karaoke highlight (off = smooth follow only)
	// TTS (Text-to-Speech) settings
	ttsEngine: 'auto' | 'mac-say' | 'web-speech' | 'kokoro' | 'elevenlabs'
	ttsVoice: string                   // Voice ID (engine-specific)
	ttsLanguage: string                // 'auto', or a language code (e.g., 'en', 'pt', 'fr')
	ttsLanguageAutoMigrated: boolean   // en was the default before there was a choice, so nobody chose it
	ttsPronunciations: string          // "Word = how to say it", one a line
	ttsRate: number                    // Speech rate (0.5 - 2.0)
	ttsBibPath: string                 // Default bibliography file path
	ttsResolveCitations: boolean       // Convert [@key] to APA format
	ttsSkipCodeBlocks: boolean         // Don't read code aloud
	ttsSkipTables: boolean             // Don't read tables aloud
	ttsReadHeadings: boolean           // Say each section's heading before its text
	ttsLineGapMs: number               // Silence between lines when reading aloud (ms)
	ttsReadingStyle: ReadingStyle      // off, practice (silence to repeat each sentence) or flow (whole passages)
	ttsPracticeFactor: number          // Practice: silence after a sentence, as a multiple of its spoken length
	ttsDeliveryWords: string           // Extra cue words ElevenLabs v4 may perform, beyond the built-in list
	ttsPythonPath: string              // Python path for Kokoro engine
	// ElevenLabs cloud TTS (bring-your-own-key — paid, sends script text to ElevenLabs)
	elevenLabsApiKey: string           // User's own ElevenLabs API key
	elevenLabsVoiceId: string          // ElevenLabs voice ID
	elevenLabsModelId: string          // ElevenLabs model (flash/turbo/multilingual)
	elevenLabsStability: number        // 0 = more expressive, 1 = steadier
	elevenLabsSimilarity: number       // How closely to hold to the original voice
	elevenLabsAudioCacheMb: number     // Size cap of the saved read-aloud audio (oldest-used dropped first)
	// Floating window: how opaque it is, and where it was last
	floatingSeeThrough: number         // 30-100 percent
	floatingPrompterSeeThrough: number // 30-100 percent on the Prompter; 100 = solid
	floatingHideFromShare: boolean     // Ask macOS to keep the floating window out of screen capture
	floatingBounds: { x: number; y: number; width: number; height: number } | null
	floatingPrompterSize: { width: number; height: number } | null  // kept size on the Prompter, centred; null fills it
	floatingPreferPrompter: boolean    // Open on an Elgato Prompter when one is connected
	// Progress indicator style
	progressIndicatorStyle: 'progress-bar' | 'scrollbar' | 'none'
	/** Phone bar buttons the reader turned off; separate from the desktop toolbar */
	phoneToolbarHidden: string[]
	// NEW: Toolbar configuration
	toolbarLayout: {
		primary: string[]    // Button IDs in order
		secondary: string[]  // Overflow menu items
		hidden: string[]     // Disabled buttons
	}
	// NEW: Toolbar density — 'comfortable' shows a text label under each icon
	toolbarDensity: 'compact' | 'comfortable'
	// NEW: Show small uppercase zone sub-labels above each main-bar zone
	toolbarShowZoneLabels: boolean
	// Icon style for the toolbar: 'native' = Lucide (default, consistent w/ Obsidian + Stream Deck),
	// 'custom' = the bespoke tp-* set.
	iconStyle: IconStyle
	// NEW: Profiles
	profiles: {
		active: string       // Active profile ID
		custom: Profile[]    // User-created profiles
	}
	// NEW: UI preferences
	settingsUI: {
		expandedCards: string[]  // Which feature cards are expanded
		recentSettings: string[] // Last 5 changed settings
	}
	// What's New modal
	lastSeenVersion: string
	showReleaseNotes: boolean
}

// Profile interface
export interface Profile {
	id: string
	name: string
	icon: string
	description: string
	settings: Partial<TeleprompterSettings>
	createdAt: number
	isBuiltIn: boolean
}

export const DEFAULT_SETTINGS: TeleprompterSettings = {
	wsPort: 8765,
	wsHost: '127.0.0.1',
	remoteKey: '',
	autoStartWebSocket: true,
	showConnectionNotifications: true,
	// Floating window defaults
	floatingSeeThrough: 85,
	floatingPrompterSeeThrough: 100,
	floatingHideFromShare: false,
	floatingBounds: null,
	floatingPrompterSize: null,
	floatingPreferPrompter: true,
	// Network Broadcast defaults
	networkBroadcastEnabled: false,
	networkBroadcastInterval: 100, // 100ms = 10 updates per second
	// OBS Integration defaults
	obsEnabled: false,
	obsHost: '127.0.0.1',
	obsPort: 4455, // streaming software websocket v5 default port
	obsPassword: '',
	obsAutoConnect: false,
	obsSyncRecording: false,
	obsSyncStreaming: false,
	fontSize: 24,
	minFontSize: 12,
	maxFontSize: 72,
	lineHeight: 1.8,
	paddingVertical: 20,
	paddingHorizontal: 40,
	textColor: '#e0e0e0',
	backgroundColor: '#1e1e1e',
	fontFamily: 'inherit',
	flipHorizontal: false,
	flipVertical: false,
	scrollSyncEnabled: false,
	showMinimap: false,
	keepAwake: true,
	keepAwakeAutoMigrated: false,
	notePositions: {},
	stageCueDisplay: 'hide',
	hideCallouts: false,
	pedalArrowKeys: false,
	defaultCountdown: 5,
	showEyeline: true,
	eyelinePosition: 50,
	// Focus mode defaults
	focusMode: false,
	focusModeOpacity: 0.3, // 30% opacity for dimmed text
	focusModeRange: 3, // 3 lines above/below eyeline stay bright
	autoFullScreen: false,
	// Advanced playback settings
	defaultScrollSpeed: 2,
	minScrollSpeed: 0.5,
	maxScrollSpeed: 10,
	speedIncrement: 0.5,
	// Advanced UI settings
	defaultNavigationWidth: 250,
	rememberNavigationState: true,
	autoStartPlaying: false,
	// Time estimation settings
	speakingPaceWPM: 150, // Average speaking pace
	showTimeEstimation: true,
	showElapsedTime: true,
	timeDisplayStyle: 'compact', // compact = toggle between elapsed/remaining, full = show both
	defaultTargetSeconds: 0, // No target unless the note declares one
	largeTimeDisplay: false,
	showTimeOverlay: true,
	sectionStopMode: 'targeted', // Pause at the end of a section only when it has a {1:30} target
	voiceTrace: false,
	practiceWords: false,
	voiceCommands: false,
	voiceCorrections: '',
	// Transparency settings
	backgroundOpacity: 100, // Fully opaque by default
	enableBackgroundTransparency: false,
	// Custom hotkeys (key -> action mapping)
	customHotkeys: {
		' ': 'togglePlay',           // Space
		'ArrowUp': 'speedUp',
		'ArrowDown': 'speedDown',
		'ArrowLeft': 'scrollUp',
		'ArrowRight': 'scrollDown',
		'PageDown': 'pageDown',       // Pedals and presenter clickers
		'PageUp': 'pageUp',
		'Home': 'resetToTop',
		'n': 'toggleNavigation',
		'N': 'toggleNavigation',
		'j': 'nextSection',
		'k': 'prevSection',
		'p': 'cycleSpeedPreset',
		'f': 'toggleFullscreen',
		'e': 'toggleEyeline',
		'v': 'toggleVoiceTracking',
		'V': 'toggleVoiceTracking',
		't': 'toggleTTS',
		'T': 'toggleTTS',
	},
	// Double-click to edit
	doubleClickToEdit: true,
	// Auto-pause when clicking outside teleprompter (to edit source note)
	autoPauseOnEdit: true, // Default: enabled
	// Developer settings
	debugMode: false,
	// Voice tracking settings
	voiceTrackingEnabled: false,
	voiceTrackingLanguage: 'auto',
	voiceLanguageAutoMigrated: false,
	voiceTrackingShowIndicator: true,
	voiceTrackingScrollBehavior: 'smooth',
	voiceTrackingPacePreset: 'balanced',    // Default to balanced preset
	voiceTrackingConfidenceThreshold: 0.20, // From balanced preset
	voiceTrackingWindowSize: 6,             // From balanced preset
	// Voice tracking tuning parameters - use balanced preset defaults
	voiceTrackingMaxJumpDistance: 3,        // From balanced preset
	voiceTrackingMinJumpDistance: 2,        // From balanced preset
	voiceTrackingUpdateFrequencyMs: 500,    // From balanced preset
	voiceTrackingAnimationBaseMs: 400,      // From balanced preset
	voiceTrackingAnimationPerWordMs: 60,    // Extra time for longer jumps
	voiceTrackingPauseDetection: true,      // Pause when user stops speaking
	voiceTrackingPauseThresholdMs: 1200,    // Faster pause detection (1.2 seconds)
	voiceTrackingScrollPosition: 20,        // Current word at 20% from top (more runway below)
	voiceTrackingReadTrail: 8,              // anchor 8 words behind your voice by default
	voiceTrackingSmoothness: 16,            // 0.16 follow factor
	voiceTrackingHighlightLead: 0,          // highlight sits exactly on the recognized word
	voiceTrackingShowWordHighlight: false,  // off by default: smooth voice-follow scroll, no per-word marker
	// TTS (Text-to-Speech) defaults
	ttsEngine: 'auto' as const,
	ttsVoice: '',
	ttsLanguage: 'auto',
	ttsLanguageAutoMigrated: false,
	ttsPronunciations: '',
	ttsRate: 1.0,
	ttsBibPath: '',
	ttsResolveCitations: true,
	ttsSkipCodeBlocks: true,
	ttsSkipTables: true,
	ttsReadHeadings: true,
	ttsLineGapMs: 400,
	ttsReadingStyle: 'off' as const,
	ttsPracticeFactor: DEFAULT_PRACTICE_FACTOR,
	ttsDeliveryWords: '',
	ttsPythonPath: 'python3',
	// ElevenLabs cloud TTS defaults (empty key = engine unavailable, never auto-selected)
	elevenLabsApiKey: '',
	elevenLabsVoiceId: '21m00Tcm4TlvDq8ikWAM', // Rachel (ElevenLabs default public voice)
	elevenLabsModelId: 'eleven_flash_v2_5',
	elevenLabsStability: 0.5,
	elevenLabsSimilarity: 0.75,
	elevenLabsAudioCacheMb: 200,
	// Progress indicator style
	progressIndicatorStyle: 'progress-bar' as const,
	phoneToolbarHidden: [] as string[],
	// NEW: Toolbar configuration
	toolbarLayout: {
		primary: ['play-pause', 'speed', 'countdown', 'reset', 'font-size', 'line-height', 'letter-spacing', 'font-family', 'opacity', 'padding', 'text-color', 'bg-color'],
		secondary: ['eyeline', 'focus-mode', 'navigation', 'fullscreen', 'flip-h', 'flip-v', 'minimap', 'auto-pause', 'progress-indicator', 'alignment', 'keep-awake', 'pin', 'detach', 'float', 'quick-presets', 'time-display', 'tts'],
		hidden: []
	},
	// NEW: Toolbar density (default compact — labels off)
	toolbarDensity: 'compact' as const,
	// NEW: Zone sub-labels off by default (they add height to the bar)
	toolbarShowZoneLabels: false,
	// Toolbar icons default to native Lucide (consistent with Obsidian + Stream Deck)
	iconStyle: 'native' as const,
	// NEW: Profiles
	profiles: {
		active: 'professional',
		custom: []
	},
	// NEW: UI preferences
	settingsUI: {
		expandedCards: ['playback'],  // Start with Playback expanded
		recentSettings: []
	},
	// What's New modal
	lastSeenVersion: '',
	showReleaseNotes: true
}

// Built-in profile presets
const BUILT_IN_PROFILES: Profile[] = [
	{
		id: 'professional',
		name: 'Professional',
		icon: 'monitor',
		description: 'Corporate presentations, clean look',
		settings: {
			fontSize: 24,
			textColor: '#e0e0e0',
			backgroundColor: '#1e1e1e',
			fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
			lineHeight: 1.8,
			paddingVertical: 20,
			paddingHorizontal: 40,
			defaultScrollSpeed: 2,
		},
		createdAt: 0,
		isBuiltIn: true
	},
	{
		id: 'broadcast',
		name: 'Broadcast',
		icon: 'radio-tower',
		description: 'News anchor, professional video',
		settings: {
			fontSize: 36,
			textColor: '#ffffff',
			backgroundColor: '#000000',
			fontFamily: 'Verdana, Tahoma, "DejaVu Sans", sans-serif',
			lineHeight: 2.0,
			paddingVertical: 30,
			paddingHorizontal: 60,
			defaultScrollSpeed: 1.5,
		},
		createdAt: 0,
		isBuiltIn: true
	},
	{
		id: 'stream',
		name: 'Stream',
		icon: 'wifi',
		description: 'Twitch/YouTube streaming',
		settings: {
			fontSize: 28,
			textColor: '#ffffff',
			backgroundColor: '#000000',
			fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
			lineHeight: 1.7,
			paddingVertical: 20,
			paddingHorizontal: 40,
			defaultScrollSpeed: 2.5,
		},
		createdAt: 0,
		isBuiltIn: true
	},
	{
		id: 'practice',
		name: 'Practice',
		icon: 'timer',
		description: 'Rehearsal, easy on eyes',
		settings: {
			fontSize: 20,
			textColor: '#5c4a2f',
			backgroundColor: '#f4ecd8',
			fontFamily: 'inherit',
			lineHeight: 1.6,
			paddingVertical: 15,
			paddingHorizontal: 30,
			defaultScrollSpeed: 1,
		},
		createdAt: 0,
		isBuiltIn: true
	},
	{
		id: 'accessibility',
		name: 'Accessibility',
		icon: 'accessibility',
		description: 'High contrast, large text',
		settings: {
			fontSize: 40,
			textColor: '#ffffff',
			backgroundColor: '#000000',
			fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
			lineHeight: 2.2,
			paddingVertical: 35,
			paddingHorizontal: 70,
			defaultScrollSpeed: 1,
		},
		createdAt: 0,
		isBuiltIn: true
	},
	{
		id: 'cinema',
		name: 'Cinema',
		icon: 'film',
		description: 'Film credits, dramatic reading',
		settings: {
			fontSize: 32,
			textColor: '#ffffff',
			backgroundColor: '#000000',
			fontFamily: 'Georgia, "Times New Roman", Times, serif',
			lineHeight: 1.9,
			paddingVertical: 25,
			paddingHorizontal: 50,
			defaultScrollSpeed: 0.5,
		},
		createdAt: 0,
		isBuiltIn: true
	}
]

// Toolbar control definitions
// Toolbar control catalog (settings side). `defaultMore` mirrors
// TOOLBAR_CONTROL_DEFS in TeleprompterApp.svelte: controls flagged here are the
// low-frequency ones the "Recommended layout" action collapses into ⋯ More.
interface ToolbarControlMeta {
	id: string
	name: string
	icon: string
	defaultMore?: boolean
}

const TOOLBAR_CONTROLS: ToolbarControlMeta[] = [
	// Core playback controls
	{ id: 'play-pause', name: 'Play/pause', icon: 'tp-play' },
	{ id: 'speed', name: 'Speed controls', icon: 'tp-speed-up' },
	{ id: 'countdown', name: 'Countdown', icon: 'tp-countdown-up' },
	{ id: 'reset', name: 'Reset position', icon: 'tp-reset-top' },
	// Display controls
	{ id: 'font-size', name: 'Font size', icon: 'tp-font-up' },
	{ id: 'line-height', name: 'Line height', icon: 'tp-line-height' },
	{ id: 'letter-spacing', name: 'Letter spacing', icon: 'tp-letter-spacing' },
	{ id: 'font-family', name: 'Font family', icon: 'tp-font-system' },
	{ id: 'opacity', name: 'Opacity', icon: 'tp-opacity' },
	{ id: 'padding', name: 'Padding', icon: 'tp-padding' },
	{ id: 'text-color', name: 'Text color', icon: 'tp-text-color' },
	{ id: 'bg-color', name: 'Background color', icon: 'tp-bg-color' },
	// Feature toggles
	{ id: 'eyeline', name: 'Eyeline', icon: 'tp-eyeline' },
	{ id: 'focus-mode', name: 'Focus mode', icon: CONTROL_ICONS.focusMode.lucide },
	{ id: 'navigation', name: 'Navigation panel', icon: 'tp-navigation', defaultMore: true },
	{ id: 'fullscreen', name: 'Fullscreen', icon: 'tp-fullscreen' },
	{ id: 'flip-h', name: 'Flip horizontal', icon: 'tp-flip-h' },
	{ id: 'flip-v', name: 'Flip vertical', icon: 'tp-flip-v' },
	{ id: 'minimap', name: 'Minimap', icon: 'tp-minimap', defaultMore: true },
	// Utility controls
	{ id: 'auto-pause', name: 'Auto-pause on edit', icon: 'tp-auto-pause', defaultMore: true },
	{ id: 'progress-indicator', name: 'Progress indicator', icon: 'tp-progress-bar', defaultMore: true },
	{ id: 'alignment', name: 'Text alignment', icon: 'tp-align-center', defaultMore: true },
	{ id: 'keep-awake', name: 'Keep awake', icon: 'tp-keep-awake', defaultMore: true },
	{ id: 'pin', name: 'Pin note', icon: 'tp-pin', defaultMore: true },
	{ id: 'detach', name: 'Open in window', icon: 'tp-detach', defaultMore: true },
	{ id: 'float', name: 'Float over other apps', icon: 'tp-float', defaultMore: true },
	{ id: 'quick-presets', name: 'Quick presets', icon: 'tp-quick-presets' },
	// Info displays
	{ id: 'time-display', name: 'Time display', icon: CONTROL_ICONS.timeDisplay.lucide },
	// Voice tracking
	{ id: 'voice-tracking', name: 'Voice tracking', icon: CONTROL_ICONS.voice.on },
	// TTS
	{ id: 'tts', name: 'Text-to-speech', icon: 'volume-2' },
]

export class TeleprompterSettingTab extends PluginSettingTab {
	plugin: TeleprompterPlusPlugin
	private statusInterval: ReturnType<typeof setInterval> | null = null
	private obsStatusInterval: ReturnType<typeof setInterval> | null = null
	private activeTab: string = 'dashboard'

	/** Cards shown open: a closed card hides its switches behind its name. */
	private readonly openCards = new Set<string>()

	/** Open on the voice tracking cards the next time the page is shown. */
	showVoiceTracking(): void {
		this.activeTab = 'features'
		this.openCards.add('voice-tracking').add('voice-scroll-position')
		const ui = this.plugin.settings.settingsUI
		if (!ui.expandedCards.includes('voice')) ui.expandedCards.push('voice')
	}
	private searchQuery: string = ''

	constructor(app: App, plugin: TeleprompterPlusPlugin) {
		super(app, plugin)
		this.plugin = plugin
	}

	/**
	 * Applies settings that came from a file or a profile. Only known keys of the right type and no
	 * secrets get through, the plugin's validator runs on them, and a change to how the plugin uses
	 * the network is listed for the reader to accept first, as the settings fields warn. Declining
	 * applies nothing.
	 */
	private applyFromOutside(raw: unknown, what: string, onApplied: () => void): void {
		const changes = pickImportableSettings(raw, DEFAULT_SETTINGS)
		const apply = () => {
			void this.plugin.applyExternalSettings(changes).then(() => {
				onApplied()
				this.display()
			})
		}
		const network = describeNetworkChanges(this.plugin.settings, changes)
		if (network.length === 0) {
			apply()
			return
		}
		new ConfirmModal(
			this.app,
			`${what} changes how Teleprompter Plus uses the network. Apply it?`,
			apply,
			() => new Notice(`${what} was not applied`),
			network,
		).open()
	}

	/** Applies a built-in or custom profile and marks it active. */
	private applyProfile(profile: Profile): void {
		this.applyFromOutside(profile.settings, `The "${profile.name}" profile`, () => {
			this.plugin.settings.profiles.active = profile.id
			void this.plugin.saveSettings()
			new Notice(`Applied "${profile.name}" profile`)
		})
	}

	display(): void {
		const { containerEl } = this

		containerEl.empty()

		// Header with search
		const header = containerEl.createDiv('tp-settings-header')
		new Setting(header).setName('Configuration').setHeading()

		// Search box
		const searchContainer = header.createDiv('tp-search-container')
		const searchIcon = searchContainer.createDiv('tp-search-icon')
		setIcon(searchIcon, 'search')
		const searchInput = searchContainer.createEl('input', {
			cls: 'tp-search-input',
			type: 'text',
			placeholder: 'Search settings...'
		})
		searchInput.value = this.searchQuery
		searchInput.addEventListener('input', (e) => {
			this.searchQuery = (e.target as HTMLInputElement).value
			// TODO: Implement search filtering
		})

		// Tab navigation - 7 tabs
		const tabContainer = containerEl.createDiv('tp-tabs')
		const tabs = [
			{ id: 'dashboard', name: 'Dashboard', icon: 'layout-dashboard' },
			{ id: 'toolbar', name: 'Toolbar', icon: 'panel-top' },
			{ id: 'features', name: 'Features', icon: 'sliders-horizontal' },
			{ id: 'profiles', name: 'Profiles', icon: 'user-cog' },
			{ id: 'connection', name: 'Connection', icon: 'wifi' },
			{ id: 'obs', name: 'Streaming', icon: 'video' },
			{ id: 'about', name: 'About', icon: 'info' },
		]

		if (DESKTOP_ONLY_SETTINGS_TABS.includes(this.activeTab) && showsMobileInterface()) this.activeTab = 'dashboard'
		forPhone(tabs, tab => tab.id, DESKTOP_ONLY_SETTINGS_TABS, showsMobileInterface()).forEach((tab) => {
			const tabButton = tabContainer.createEl('button', {
				cls: this.activeTab === tab.id ? 'tp-tab active' : 'tp-tab',
			})
			const tabIcon = tabButton.createDiv('tp-tab-icon')
			setIcon(tabIcon, tab.icon)
			tabButton.createSpan({ text: tab.name })
			tabButton.addEventListener('click', () => {
				this.activeTab = tab.id
				this.display()
			})
		})

		// Tab content container
		const contentContainer = containerEl.createDiv('tp-tab-content')

		// Render active tab content
		switch (this.activeTab) {
			case 'dashboard':
				this.displayDashboardTab(contentContainer)
				break
			case 'toolbar':
				this.displayToolbarTab(contentContainer)
				break
			case 'features':
				this.displayFeaturesTab(contentContainer)
				break
			case 'profiles':
				this.displayProfilesTab(contentContainer)
				break
			case 'connection':
				this.displayConnectionTab(contentContainer)
				break
			case 'obs':
				this.displayOBSTab(contentContainer)
				break
			case 'about':
				this.displayAboutTab(contentContainer)
				break
		}
	}

	// ========================================
	// Dashboard Tab - Live preview & quick profiles
	// ========================================
	private displayDashboardTab(containerEl: HTMLElement): void {
		// Live Preview Panel
		const livePreview = containerEl.createDiv('tp-live-preview')

		// Preview frame
		const previewFrame = livePreview.createDiv('tp-preview-frame')
		const previewContent = previewFrame.createDiv('tp-preview-content')
		previewContent.setCssStyles({
			backgroundColor: this.plugin.settings.backgroundColor,
			color: this.plugin.settings.textColor,
			fontFamily: this.plugin.settings.fontFamily,
			lineHeight: String(this.plugin.settings.lineHeight),
		})
		previewContent.setText('Sample teleprompter text that shows your current settings in real-time as you make changes...')

		// Eyeline indicator in preview
		if (this.plugin.settings.showEyeline) {
			const eyeline = previewFrame.createDiv('tp-preview-eyeline')
			eyeline.setCssStyles({ top: `${this.plugin.settings.eyelinePosition}%` })
		}

		// Preview info
		const previewInfo = livePreview.createDiv('tp-preview-info')
		previewInfo.createDiv({ text: 'Live preview', cls: 'tp-preview-label' })
		previewInfo.createDiv({ text: 'Current settings', cls: 'tp-preview-title' })

		// Quick profiles
		const quickProfiles = previewInfo.createDiv('tp-quick-profiles')
		const allProfiles = [...BUILT_IN_PROFILES, ...this.plugin.settings.profiles.custom]

		allProfiles.slice(0, 4).forEach(profile => {
			const chip = quickProfiles.createEl('button', {
				cls: this.plugin.settings.profiles.active === profile.id ? 'tp-profile-chip active' : 'tp-profile-chip'
			})
			const chipIcon = chip.createDiv('tp-profile-chip-icon')
			setIcon(chipIcon, profile.icon)
			chip.createSpan({ text: profile.name })

			chip.addEventListener('click', () => this.applyProfile(profile))
		})

		// Health Check Grid
		const healthSection = containerEl.createDiv('tp-section-header')
		const healthIcon = healthSection.createDiv('tp-section-header-icon')
		setIcon(healthIcon, 'activity')
		healthSection.createSpan({ text: 'System status', cls: 'tp-section-header-title' })

		const healthGrid = containerEl.createDiv('tp-health-grid')

		// WebSocket status card
		const wsInfo = this.plugin.getWebSocketInfo()
		const wsCard = healthGrid.createDiv('tp-health-card')
		const wsCardIcon = wsCard.createDiv('tp-health-card-icon')
		setIcon(wsCardIcon, wsInfo.running ? 'wifi' : 'wifi-off')
		wsCard.createDiv({ text: wsInfo.running ? 'Connected' : 'Offline', cls: 'tp-health-card-value' })
		wsCard.createDiv({ text: 'Server', cls: 'tp-health-card-label' })

		// Clients card
		const clientsCard = healthGrid.createDiv('tp-health-card')
		const clientsIcon = clientsCard.createDiv('tp-health-card-icon')
		setIcon(clientsIcon, 'users')
		clientsCard.createDiv({ text: String(wsInfo.clientCount), cls: 'tp-health-card-value' })
		clientsCard.createDiv({ text: 'Clients', cls: 'tp-health-card-label' })

		// Speed card
		const speedCard = healthGrid.createDiv('tp-health-card')
		const speedIcon = speedCard.createDiv('tp-health-card-icon')
		setIcon(speedIcon, 'gauge')
		speedCard.createDiv({ text: `${this.plugin.settings.defaultScrollSpeed}x`, cls: 'tp-health-card-value' })
		speedCard.createDiv({ text: 'Default speed', cls: 'tp-health-card-label' })

		// Font size card
		const fontCard = healthGrid.createDiv('tp-health-card')
		const fontIcon = fontCard.createDiv('tp-health-card-icon')
		setIcon(fontIcon, 'type')
		fontCard.createDiv({ text: `${this.plugin.settings.fontSize}px`, cls: 'tp-health-card-value' })
		fontCard.createDiv({ text: 'Font size', cls: 'tp-health-card-label' })

		// Quick Actions Section
		const actionsSection = containerEl.createDiv('tp-section-header')
		const actionsIcon = actionsSection.createDiv('tp-section-header-icon')
		setIcon(actionsIcon, 'zap')
		actionsSection.createSpan({ text: 'Quick actions', cls: 'tp-section-header-title' })

		const actionsContainer = containerEl.createDiv('tp-flex-container')

		// Reset all settings button
		const resetBtn = actionsContainer.createEl('button', { cls: 'tp-btn' })
		const resetBtnIcon = resetBtn.createDiv('tp-btn-icon')
		setIcon(resetBtnIcon, 'rotate-ccw')
		resetBtn.createSpan({ text: 'Reset all' })
		resetBtn.addEventListener('click', () => {
			new ConfirmModal(
				this.app,
				'Reset all settings to defaults?',
				() => {
					Object.assign(this.plugin.settings, DEFAULT_SETTINGS)
					void this.plugin.saveSettings().then(() => {
						this.plugin.applyAllSettings()
						new Notice('Settings reset to defaults')
						this.display()
					})
				}
			).open()
		})

		// Export settings button
		const exportBtn = actionsContainer.createEl('button', { cls: 'tp-btn' })
		const exportBtnIcon = exportBtn.createDiv('tp-btn-icon')
		setIcon(exportBtnIcon, 'download')
		exportBtn.createSpan({ text: 'Export' })
		exportBtn.addEventListener('click', () => {
			const settingsJSON = JSON.stringify(redactSecrets(this.plugin.settings), null, 2)
			const blob = new Blob([settingsJSON], { type: 'application/json' })
			const url = URL.createObjectURL(blob)
			const a = document.createElement('a')
			a.href = url
			a.download = `teleprompter-settings-${Date.now()}.json`
			a.click()
			URL.revokeObjectURL(url)
			new Notice('Settings exported without saved passwords or API keys')
		})

		// Import settings button
		const importBtn = actionsContainer.createEl('button', { cls: 'tp-btn' })
		const importBtnIcon = importBtn.createDiv('tp-btn-icon')
		setIcon(importBtnIcon, 'upload')
		importBtn.createSpan({ text: 'Import' })
		importBtn.addEventListener('click', () => {
			const input = document.createElement('input')
			input.type = 'file'
			input.accept = '.json'
			input.onchange = (e) => {
				const file = (e.target as HTMLInputElement).files?.[0]
				if (!file) return
				const reader = new FileReader()
				reader.onload = (event) => {
					try {
						const imported = JSON.parse(event.target?.result as string) as unknown
						const customProfiles = (imported as { profiles?: { custom?: unknown } } | null)?.profiles?.custom
						this.applyFromOutside(imported, 'This settings file', () => {
							// An exported file carries its custom profiles; each is narrowed like a profile file
							if (Array.isArray(customProfiles)) {
								const stamp = Date.now()
								this.plugin.settings.profiles.custom = customProfiles
									.map((raw, i) => readImportedProfile(raw, DEFAULT_SETTINGS, `custom-${stamp}-${i}`))
									.filter((profile): profile is Profile & ImportedProfile<TeleprompterSettings> => profile !== null)
								void this.plugin.saveSettings()
							}
							new Notice('Settings imported')
						})
					} catch {
						new Notice('Failed to import settings')
					}
				}
				reader.readAsText(file)
			}
			input.click()
		})
	}

	// Reset toolbarLayout so every `defaultMore` control collapses into the
	// ⋯ More menu and the essentials stay on the main bar in catalog (zone) order.
	// Hidden controls are left untouched; nothing is destroyed (re-pin to reverse).
	private applyRecommendedToolbarLayout(): void {
		const hidden = this.plugin.settings.toolbarLayout.hidden
		const onBar: string[] = []
		const inMore: string[] = []

		TOOLBAR_CONTROLS.forEach(control => {
			if (hidden.includes(control.id)) return
			if (control.defaultMore) {
				inMore.push(control.id)
			} else {
				onBar.push(control.id)
			}
		})

		this.plugin.settings.toolbarLayout.primary = onBar
		this.plugin.settings.toolbarLayout.secondary = inMore

		void this.plugin.saveSettings().then(() => {
			// Notify the live teleprompter view to rebuild its toolbar
			activeDocument.dispatchEvent(new CustomEvent('teleprompter:toolbar-changed'))
			new Notice('Recommended toolbar layout applied')
			this.display()
		})
	}

	// ========================================
	// Toolbar Tab - Configure visible controls
	// ========================================
	private displayToolbarTab(containerEl: HTMLElement): void {
		containerEl.createEl('p', {
			text: 'Configure which controls appear in the teleprompter toolbar',
			cls: 'setting-item-description',
		})

		// The phone has its own short bar; these choices never touch the desktop toolbar
		new Setting(containerEl).setName('Phone toolbar').setHeading()
		containerEl.createEl('p', {
			text: 'Buttons on the bar at the bottom of the screen on a phone or tablet. Play/pause and the clock always stay. These choices do not change the desktop toolbar.',
			cls: 'setting-item-description',
		})
		for (const control of PHONE_OPTIONAL_CONTROLS) {
			new Setting(containerEl)
				.setName(control.name)
				.addToggle(toggle => toggle
					.setValue(!this.plugin.settings.phoneToolbarHidden.includes(control.id))
					.onChange(async (shown) => {
						const others = this.plugin.settings.phoneToolbarHidden.filter(id => id !== control.id)
						this.plugin.settings.phoneToolbarHidden = shown ? others : [...others, control.id]
						await this.plugin.saveSettings()
						activeDocument.dispatchEvent(new CustomEvent('teleprompter:toolbar-changed'))
					}))
		}

		// ── Toolbar options: density, zone labels, recommended layout ──────────
		this.createFeatureGroup(containerEl, 'toolbar-options', 'Toolbar options', 'sliders-horizontal', [
			{
				id: 'toolbar-density',
				name: 'Density',
				icon: 'rows-3',
				hasToggle: false,
				settings: [
					{
						name: 'Button density',
						desc: 'Comfortable shows a text label under each icon (easier to hit live); compact is icon-only.',
						type: 'dropdown',
						value: this.plugin.settings.toolbarDensity,
						options: [
							{ value: 'compact', label: 'Compact (icons only)' },
							{ value: 'comfortable', label: 'Comfortable (icons + labels)' },
						],
						onChange: (value) => {
							this.plugin.settings.toolbarDensity =
								value === 'comfortable' ? 'comfortable' : 'compact'
							void this.plugin.saveSettings()
							activeDocument.dispatchEvent(new CustomEvent('teleprompter:toolbar-changed'))
						},
					},
				],
			},
			{
				id: 'toolbar-icon-style',
				name: 'Icon style',
				icon: 'palette',
				hasToggle: false,
				settings: [
					{
						name: 'Toolbar icons',
						desc: 'Native uses Obsidian’s Lucide icons (consistent with the rest of Obsidian and your Stream Deck keys). Custom uses the bespoke Teleprompter Plus icon set.',
						type: 'dropdown',
						value: this.plugin.settings.iconStyle,
						options: [
							{ value: 'native', label: 'Native (Lucide)' },
							{ value: 'custom', label: 'Custom (Teleprompter Plus)' },
						],
						onChange: (value) => {
							this.plugin.settings.iconStyle = value === 'custom' ? 'custom' : 'native'
							void this.plugin.saveSettings()
							activeDocument.dispatchEvent(new CustomEvent('teleprompter:toolbar-changed'))
						},
					},
				],
			},
			{
				id: 'toolbar-zone-labels',
				name: 'Zone labels',
				icon: 'tag',
				hasToggle: true,
				toggleValue: this.plugin.settings.toolbarShowZoneLabels,
				onToggle: (value) => {
					this.plugin.settings.toolbarShowZoneLabels = value
					void this.plugin.saveSettings()
					activeDocument.dispatchEvent(new CustomEvent('teleprompter:toolbar-changed'))
				},
				settings: [],
			},
		])

		// Recommended layout action — collapse low-frequency controls into ⋯ More
		const recommendedSetting = new Setting(containerEl)
			.setName('Recommended layout')
			.setDesc('Move rarely used controls into the ⋯ overflow menu and keep the essentials on the bar. Reversible — re-pin anything below.')
		recommendedSetting.addButton(btn => btn
			.setButtonText('Apply recommended layout')
			.setIcon('wand-2')
			.onClick(() => {
				new ConfirmModal(
					this.app,
					'Apply the recommended toolbar layout? Low-frequency controls move into the ⋯ More menu. You can re-pin or show any control afterward.',
					() => {
						this.applyRecommendedToolbarLayout()
					}
				).open()
			}))

		// Toolbar preview
		const previewSection = containerEl.createDiv('tp-section-header')
		const previewIcon = previewSection.createDiv('tp-section-header-icon')
		setIcon(previewIcon, 'eye')
		previewSection.createSpan({ text: 'Toolbar preview', cls: 'tp-section-header-title' })

		const toolbarPreview = containerEl.createDiv('tp-toolbar-preview')

		// Build ordered list of enabled controls for the preview
		const enabledControls: typeof TOOLBAR_CONTROLS = []
		const shownIds = new Set<string>()

		// First add controls in primary order
		this.plugin.settings.toolbarLayout.primary.forEach(controlId => {
			if (this.plugin.settings.toolbarLayout.hidden.includes(controlId)) return
			const control = TOOLBAR_CONTROLS.find(c => c.id === controlId)
			if (control && !shownIds.has(controlId)) {
				enabledControls.push(control)
				shownIds.add(controlId)
			}
		})

		// Then add secondary controls
		this.plugin.settings.toolbarLayout.secondary.forEach(controlId => {
			if (this.plugin.settings.toolbarLayout.hidden.includes(controlId)) return
			const control = TOOLBAR_CONTROLS.find(c => c.id === controlId)
			if (control && !shownIds.has(controlId)) {
				enabledControls.push(control)
				shownIds.add(controlId)
			}
		})

		// Finally add any remaining enabled controls
		TOOLBAR_CONTROLS.forEach(control => {
			if (this.plugin.settings.toolbarLayout.hidden.includes(control.id)) return
			if (!shownIds.has(control.id)) {
				enabledControls.push(control)
			}
		})

		// Track drag state
		let draggedId: string | null = null

		// Render draggable preview items
		enabledControls.forEach((control, index) => {
			const item = toolbarPreview.createDiv('tp-toolbar-item')
			item.setAttribute('draggable', 'true')
			item.dataset.controlId = control.id
			item.dataset.index = String(index)

			const itemIcon = item.createDiv('tp-toolbar-item-icon')
			setIcon(itemIcon, resolveControlIcon(control.icon, this.plugin.settings.iconStyle))
			item.title = `${control.name} (drag to reorder)`

			// Drag events
			item.addEventListener('dragstart', (e) => {
				draggedId = control.id
				item.classList.add('dragging')
				if (e.dataTransfer) {
					e.dataTransfer.effectAllowed = 'move'
				}
			})

			item.addEventListener('dragend', () => {
				draggedId = null
				item.classList.remove('dragging')
				toolbarPreview.querySelectorAll('.tp-toolbar-item').forEach(el => {
					el.classList.remove('drag-over')
				})
			})

			item.addEventListener('dragover', (e) => {
				e.preventDefault()
				if (e.dataTransfer) {
					e.dataTransfer.dropEffect = 'move'
				}
				if (draggedId && draggedId !== control.id) {
					item.classList.add('drag-over')
				}
			})

			item.addEventListener('dragleave', () => {
				item.classList.remove('drag-over')
			})

			item.addEventListener('drop', (e) => {
				e.preventDefault()
				item.classList.remove('drag-over')

				if (!draggedId || draggedId === control.id) return

				// Reorder the controls
				const allEnabled = [...enabledControls.map(c => c.id)]
				const draggedIndex = allEnabled.indexOf(draggedId)
				const dropIndex = allEnabled.indexOf(control.id)

				if (draggedIndex !== -1 && dropIndex !== -1) {
					// Remove from old position
					allEnabled.splice(draggedIndex, 1)
					// Insert at new position
					allEnabled.splice(dropIndex, 0, draggedId)

					// Update settings - all enabled controls go to primary in new order
					this.plugin.settings.toolbarLayout.primary = allEnabled
					this.plugin.settings.toolbarLayout.secondary = []

					void this.plugin.saveSettings()
					// Notify teleprompter view to update toolbar
					activeDocument.dispatchEvent(new CustomEvent('teleprompter:toolbar-changed'))
					this.display()
				}
			})
		})

		// Primary Controls Section
		const primarySection = containerEl.createDiv('tp-section-header')
		const primaryIcon = primarySection.createDiv('tp-section-header-icon')
		setIcon(primaryIcon, 'layout-grid')
		primarySection.createSpan({ text: 'Primary controls', cls: 'tp-section-header-title' })

		containerEl.createEl('p', {
			text: 'Always visible in the main toolbar',
			cls: 'setting-item-description',
		})

		const primaryControls = containerEl.createDiv('tp-toolbar-controls')

		TOOLBAR_CONTROLS.forEach(control => {
			const isHidden = this.plugin.settings.toolbarLayout.hidden.includes(control.id)

			const controlEl = primaryControls.createDiv('tp-toolbar-control')

			const dragHandle = controlEl.createDiv('tp-toolbar-control-drag')
			setIcon(dragHandle, 'grip-vertical')

			const controlIcon = controlEl.createDiv('tp-toolbar-control-icon')
			setIcon(controlIcon, resolveControlIcon(control.icon, this.plugin.settings.iconStyle))

			controlEl.createSpan({ text: control.name, cls: 'tp-toolbar-control-name' })

			// Toggle for visibility
			const toggleContainer = controlEl.createDiv('tp-toolbar-control-toggle')
			const toggle = new Setting(toggleContainer)
				.addToggle(t => t
					.setValue(!isHidden)
					.onChange((value) => {
						if (value) {
							// Remove from hidden
							this.plugin.settings.toolbarLayout.hidden =
								this.plugin.settings.toolbarLayout.hidden.filter(id => id !== control.id)
							// Add to primary if not there
							if (!this.plugin.settings.toolbarLayout.primary.includes(control.id)) {
								this.plugin.settings.toolbarLayout.primary.push(control.id)
							}
						} else {
							// Add to hidden
							if (!this.plugin.settings.toolbarLayout.hidden.includes(control.id)) {
								this.plugin.settings.toolbarLayout.hidden.push(control.id)
							}
							// Remove from primary
							this.plugin.settings.toolbarLayout.primary =
								this.plugin.settings.toolbarLayout.primary.filter(id => id !== control.id)
						}
						void this.plugin.saveSettings()
						// Notify teleprompter view to update toolbar
						activeDocument.dispatchEvent(new CustomEvent('teleprompter:toolbar-changed'))
						this.display()
					})
				)
			toggle.settingEl.addClass('tp-setting-no-border')
		})
	}

	// ========================================
	// Features Tab - Collapsible feature cards
	// ========================================
	private displayFeaturesTab(containerEl: HTMLElement): void {
		containerEl.createEl('p', {
			text: 'Configure all teleprompter features and their settings',
			cls: 'setting-item-description',
		})

		// Playback Feature Group
		this.createFeatureGroup(containerEl, 'playback', 'Playback', 'play', [
			{
				id: 'countdown',
				name: 'Countdown timer',
				icon: CONTROL_ICONS.countdown.lucide,
				hasToggle: true,
				toggleValue: this.plugin.settings.defaultCountdown > 0,
				settings: [
					{
						name: 'Default countdown duration',
						desc: 'Seconds before auto-scroll starts (0-30)',
						type: 'slider',
						min: 0, max: 30, step: 1,
						value: this.plugin.settings.defaultCountdown,
						onChange: (value) => {
							this.plugin.settings.defaultCountdown = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Auto-start playback',
						desc: 'Start playing when teleprompter opens',
						type: 'toggle',
						value: this.plugin.settings.autoStartPlaying,
						onChange: (value) => {
							this.plugin.settings.autoStartPlaying = value as boolean
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'speed',
				name: 'Speed control',
				icon: CONTROL_ICONS.speed.lucide,
				hasToggle: false,
				settings: [
					{
						name: 'Default scroll speed',
						desc: 'Initial speed (0.5-10)',
						type: 'slider',
						min: 0.5, max: 10, step: 0.5,
						value: this.plugin.settings.defaultScrollSpeed,
						onChange: (value) => {
							this.plugin.settings.defaultScrollSpeed = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Speed increment',
						desc: 'Amount per +/- press (0.1-2)',
						type: 'slider',
						min: 0.1, max: 2, step: 0.1,
						value: this.plugin.settings.speedIncrement,
						onChange: (value) => {
							this.plugin.settings.speedIncrement = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			}
		])

		// Display Feature Group
		this.createFeatureGroup(containerEl, 'display', 'Display', 'monitor', [
			{
				id: 'eyeline',
				name: 'Eyeline indicator',
				icon: CONTROL_ICONS.eyeline.lucide,
				hasToggle: true,
				toggleValue: this.plugin.settings.showEyeline,
				onToggle: (value: boolean) => {
					this.plugin.settings.showEyeline = value
					void this.plugin.saveSettings()
				},
				settings: [
					{
						name: 'Position',
						desc: 'Vertical position (0-100%)',
						type: 'slider',
						min: 0, max: 100, step: 5,
						value: this.plugin.settings.eyelinePosition,
						onChange: (value) => {
							this.plugin.settings.eyelinePosition = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'focus-mode',
				name: 'Focus mode',
				icon: CONTROL_ICONS.focusMode.lucide,
				hasToggle: true,
				toggleValue: this.plugin.settings.focusMode,
				onToggle: (value: boolean) => {
					this.plugin.settings.focusMode = value
					void this.plugin.saveSettings()
				},
				settings: [
					{
						name: 'Dim opacity',
						desc: 'How much to dim text outside the focus area (0.1-0.5)',
						type: 'slider',
						min: 0.1, max: 0.5, step: 0.05,
						value: this.plugin.settings.focusModeOpacity,
						onChange: (value) => {
							this.plugin.settings.focusModeOpacity = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Focus range',
						desc: 'Lines above/below eyeline to keep bright (1-10)',
						type: 'slider',
						min: 1, max: 10, step: 1,
						value: this.plugin.settings.focusModeRange,
						onChange: (value) => {
							this.plugin.settings.focusModeRange = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'minimap',
				name: 'Minimap',
				icon: CONTROL_ICONS.minimap.lucide,
				hasToggle: true,
				toggleValue: this.plugin.settings.showMinimap,
				onToggle: (value: boolean) => {
					this.plugin.settings.showMinimap = value
					void this.plugin.saveSettings()
				},
				settings: []
			},
			{
				id: 'fullscreen',
				name: 'Fullscreen',
				icon: CONTROL_ICONS.fullscreen.lucide,
				hasToggle: true,
				toggleValue: this.plugin.settings.autoFullScreen,
				onToggle: (value: boolean) => {
					this.plugin.settings.autoFullScreen = value
					void this.plugin.saveSettings()
				},
				settings: []
			},
			{
				id: 'time',
				name: 'Time display',
				icon: CONTROL_ICONS.timeDisplay.lucide,
				hasToggle: true,
				toggleValue: this.plugin.settings.showTimeEstimation,
				onToggle: (value: boolean) => {
					this.plugin.settings.showTimeEstimation = value
					void this.plugin.saveSettings()
				},
				settings: [
					{
						name: 'Show elapsed time',
						desc: 'Display chronometer since playback started',
						type: 'toggle',
						value: this.plugin.settings.showElapsedTime,
						onChange: (value) => {
							this.plugin.settings.showElapsedTime = value as boolean
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Display style',
						desc: 'Compact: click to toggle. Full: show both times',
						type: 'dropdown',
						options: [
							{ value: 'compact', label: 'Compact (toggle)' },
							{ value: 'full', label: 'Full (both times)' }
						],
						value: this.plugin.settings.timeDisplayStyle,
						onChange: (value) => {
							this.plugin.settings.timeDisplayStyle = value as 'compact' | 'full'
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Speaking pace (WPM)',
						desc: 'Words per minute for estimation (100-250)',
						type: 'slider',
						min: 100, max: 250, step: 10,
						value: this.plugin.settings.speakingPaceWPM,
						onChange: (value) => {
							this.plugin.settings.speakingPaceWPM = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Default target duration',
						desc: 'Fallback when a note has no target-time in its frontmatter. Accepts 2:00, 90s, 45m or 1:30:00. Leave empty for no target.',
						type: 'text',
						value: formatTargetSetting(this.plugin.settings.defaultTargetSeconds),
						onChange: (value) => {
							this.plugin.settings.defaultTargetSeconds = parseTargetTime(value) ?? 0
							void this.plugin.saveSettings()
							document.dispatchEvent(new CustomEvent('teleprompter:timing-changed'))
						}
					},
					{
						name: 'Clock over the script',
						desc: 'Show the rehearsal clock on top of the text, where your eyes already are (only when a target is set)',
						type: 'toggle',
						value: this.plugin.settings.showTimeOverlay,
						onChange: (value) => {
							this.plugin.settings.showTimeOverlay = value as boolean
							void this.plugin.saveSettings()
							document.dispatchEvent(new CustomEvent('teleprompter:timing-changed'))
						}
					},
					{
						name: 'Stop at the end of a section',
						desc: 'A take of a section ends when the next heading reaches the eyeline. Give a section a target on its heading, like "## Why us {1:30}", and playback pauses there and shows the time against it.',
						type: 'dropdown',
						options: [
							{ value: 'targeted', label: 'Only sections with a target' },
							{ value: 'always', label: 'Every section' },
							{ value: 'never', label: 'Never (keep scrolling)' }
						],
						value: this.plugin.settings.sectionStopMode,
						onChange: (value) => {
							this.plugin.settings.sectionStopMode = value as SectionStopMode
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Large time display',
						desc: 'Bigger clock in the toolbar, readable from presenting distance',
						type: 'toggle',
						value: this.plugin.settings.largeTimeDisplay,
						onChange: (value) => {
							this.plugin.settings.largeTimeDisplay = value as boolean
							void this.plugin.saveSettings()
							document.dispatchEvent(new CustomEvent('teleprompter:timing-changed'))
						}
					}
				]
			}
		])

		// Typography Feature Group
		this.createFeatureGroup(containerEl, 'typography', 'Typography', 'type', [
			{
				id: 'font-size',
				name: 'Font size',
				icon: 'text',
				hasToggle: false,
				settings: [
					{
						name: 'Default font size',
						desc: 'Text size in pixels (12-72)',
						type: 'slider',
						min: 12, max: 72, step: 1,
						value: this.plugin.settings.fontSize,
						onChange: (value) => {
							this.plugin.settings.fontSize = value as number
							void this.plugin.saveSettings()
							this.plugin.updateFontSize(value as number)
						}
					}
				]
			},
			{
				id: 'line-height',
				name: 'Line height',
				icon: 'space',
				hasToggle: false,
				settings: [
					{
						name: 'Line spacing',
						desc: 'Space between lines (1.0-3.0x)',
						type: 'slider',
						min: 1.0, max: 3.0, step: 0.1,
						value: this.plugin.settings.lineHeight,
						onChange: (value) => {
							this.plugin.settings.lineHeight = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'font-family',
				name: 'Font family',
				icon: 'font',
				hasToggle: false,
				settings: [
					{
						name: 'Font',
						desc: 'Choose a font family',
						type: 'dropdown',
						options: [
							{ value: 'inherit', label: 'System default' },
							{ value: 'Arial, "Helvetica Neue", Helvetica, sans-serif', label: 'Arial' },
							{ value: '"Courier New", Courier, Monaco, "Lucida Console", monospace', label: 'Courier New' },
							{ value: 'Georgia, "Times New Roman", Times, serif', label: 'Georgia' },
							{ value: 'Helvetica, "Helvetica Neue", Arial, sans-serif', label: 'Helvetica' },
							{ value: 'Roboto, "Segoe UI", Arial, sans-serif', label: 'Roboto' },
							{ value: 'Tahoma, "Segoe UI", Geneva, sans-serif', label: 'Tahoma' },
							{ value: '"Times New Roman", Times, Georgia, serif', label: 'Times New Roman' },
							{ value: '"Trebuchet MS", "Lucida Grande", "Lucida Sans Unicode", sans-serif', label: 'Trebuchet MS' },
							{ value: 'Verdana, Geneva, Tahoma, sans-serif', label: 'Verdana' }
						],
						value: this.plugin.settings.fontFamily,
						onChange: (value) => {
							this.plugin.settings.fontFamily = value as string
							void this.plugin.saveSettings()
						}
					}
				]
			}
		])

		// Colors Feature Group
		this.createFeatureGroup(containerEl, 'colors', 'Colors & opacity', 'palette', [
			{
				id: 'colors',
				name: 'Color scheme',
				icon: 'droplet',
				hasToggle: false,
				settings: [
					{
						name: 'Text color',
						desc: 'Color for body text',
						type: 'color',
						value: this.plugin.settings.textColor,
						onChange: (value) => {
							this.plugin.settings.textColor = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Background color',
						desc: 'Background color for content',
						type: 'color',
						value: this.plugin.settings.backgroundColor,
						onChange: (value) => {
							this.plugin.settings.backgroundColor = value as string
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'transparency',
				name: 'Transparency',
				icon: 'layers',
				hasToggle: true,
				toggleValue: this.plugin.settings.enableBackgroundTransparency,
				onToggle: (value: boolean) => {
					this.plugin.settings.enableBackgroundTransparency = value
					void this.plugin.saveSettings()
					this.plugin.applyAllSettings()
				},
				settings: [
					{
						name: 'Background opacity',
						desc: 'Opacity level (0-100%)',
						type: 'slider',
						min: 0, max: 100, step: 5,
						value: this.plugin.settings.backgroundOpacity,
						onChange: (value) => {
							this.plugin.settings.backgroundOpacity = value as number
							void this.plugin.saveSettings()
							this.plugin.applyAllSettings()
						}
					}
				]
			}
		])

		// Layout Feature Group
		this.createFeatureGroup(containerEl, 'layout', 'Layout', 'layout', [
			{
				id: 'padding',
				name: 'Padding',
				icon: 'square',
				hasToggle: false,
				settings: [
					{
						name: 'Vertical padding',
						desc: 'Space above/below content (0-100px)',
						type: 'slider',
						min: 0, max: 100, step: 5,
						value: this.plugin.settings.paddingVertical,
						onChange: (value) => {
							this.plugin.settings.paddingVertical = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Horizontal padding',
						desc: 'Space on left/right sides (0-200px)',
						type: 'slider',
						min: 0, max: 200, step: 10,
						value: this.plugin.settings.paddingHorizontal,
						onChange: (value) => {
							this.plugin.settings.paddingHorizontal = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'flip',
				name: 'Mirror/flip',
				icon: 'flip-horizontal',
				hasToggle: false,
				settings: [
					{
						name: 'Horizontal flip',
						desc: 'Mirror text left-to-right',
						type: 'toggle',
						value: this.plugin.settings.flipHorizontal,
						onChange: (value) => {
							this.plugin.settings.flipHorizontal = value as boolean
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Vertical flip',
						desc: 'Flip text upside-down',
						type: 'toggle',
						value: this.plugin.settings.flipVertical,
						onChange: (value) => {
							this.plugin.settings.flipVertical = value as boolean
							void this.plugin.saveSettings()
						}
					}
				]
			}
		])

		// Advanced Feature Group
		this.createFeatureGroup(containerEl, 'advanced', 'Advanced', 'settings', [
			{
				id: 'keep-awake',
				name: 'Keep screen awake while reading',
				icon: 'sun',
				hasToggle: true,
				toggleValue: this.plugin.settings.keepAwake,
				onToggle: (value: boolean) => {
					this.plugin.settings.keepAwake = value
					void this.plugin.saveSettings()
				},
				settings: []
			},
			{
				id: 'double-click',
				name: 'Double-click to edit',
				icon: 'mouse-pointer-click',
				hasToggle: true,
				toggleValue: this.plugin.settings.doubleClickToEdit,
				onToggle: (value: boolean) => {
					this.plugin.settings.doubleClickToEdit = value
					void this.plugin.saveSettings()
				},
				settings: []
			},
			{
				id: 'stage-cues',
				name: 'Stage cues',
				icon: 'eye-off',
				hasToggle: false,
				settings: [
					{
						name: 'Cues such as [pause]',
						desc: 'Notes to yourself in square brackets. They are never read aloud or tracked by voice.',
						type: 'dropdown',
						options: [
							{ value: 'hide', label: 'Hide' },
							{ value: 'dim', label: 'Show dimmed' },
							{ value: 'show', label: 'Show normally' }
						],
						value: this.plugin.settings.stageCueDisplay,
						onChange: (value) => {
							this.plugin.settings.stageCueDisplay = value as 'hide' | 'dim' | 'show'
							void this.plugin.saveSettings()
							document.dispatchEvent(new CustomEvent('teleprompter:stage-cues-changed', { detail: { display: value } }))
						}
					},
					{
						name: 'Hide callouts on the prompter',
						desc: 'Callouts such as > [!info] stay in the note but are left out of the script: not shown, read aloud or tracked by voice.',
						type: 'toggle',
						value: this.plugin.settings.hideCallouts,
						onChange: (value) => {
							this.plugin.settings.hideCallouts = value === true
							void this.plugin.saveSettings()
							document.dispatchEvent(new CustomEvent('teleprompter:callouts-changed', { detail: { hide: value === true } }))
						}
					}
				]
			},
			{
				id: 'pedal-arrows',
				name: 'Arrow keys turn pages',
				icon: 'footprints',
				hasToggle: true,
				toggleValue: this.plugin.settings.pedalArrowKeys,
				onToggle: (value: boolean) => {
					this.plugin.settings.pedalArrowKeys = value
					void this.plugin.saveSettings()
				},
				settings: []
			},
			{
				id: 'auto-pause',
				name: 'Auto-pause on edit',
				icon: 'pause-circle',
				hasToggle: true,
				toggleValue: this.plugin.settings.autoPauseOnEdit,
				onToggle: (value: boolean) => {
					this.plugin.settings.autoPauseOnEdit = value
					void this.plugin.saveSettings()
					// Dispatch event to notify teleprompter component
					document.dispatchEvent(new CustomEvent('teleprompter:auto-pause-changed', { detail: { enabled: value } }))
				},
				settings: []
			},
			{
				id: 'scroll-sync',
				name: 'Scroll sync',
				icon: 'link',
				hasToggle: true,
				toggleValue: this.plugin.settings.scrollSyncEnabled,
				onToggle: (value: boolean) => {
					this.plugin.settings.scrollSyncEnabled = value
					void this.plugin.saveSettings()
				},
				settings: []
			},
			{
				id: 'debug',
				name: 'Debug mode',
				icon: 'bug',
				hasToggle: true,
				toggleValue: this.plugin.settings.debugMode,
				onToggle: (value: boolean) => {
					this.plugin.settings.debugMode = value
					void this.plugin.saveSettings()
				},
				settings: []
			}
		])

		// Voice Tracking Feature Group
		this.createFeatureGroup(containerEl, 'voice', 'Voice tracking', 'mic', [
			{
				id: 'voice-tracking',
				name: 'Voice-activated scrolling',
				icon: 'mic',
				hasToggle: true,
				toggleValue: this.plugin.settings.voiceTrackingEnabled,
				onToggle: (value: boolean) => {
					this.plugin.settings.voiceTrackingEnabled = value
					void this.plugin.saveSettings()
				},
				settings: [
					{
						name: 'Language',
						desc: 'Automatic follows each script. A note can also set voice-language in its properties.',
						type: 'dropdown',
						options: [
							{ value: 'auto', label: 'Automatic' },
							{ value: 'en-US', label: 'English (US)' },
							{ value: 'pt-BR', label: 'Portuguese (Brazil)' }
						],
						value: this.plugin.settings.voiceTrackingLanguage,
						onChange: (value) => {
							this.plugin.settings.voiceTrackingLanguage = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Confidence threshold',
						desc: 'Minimum match confidence (0.3-0.9)',
						type: 'slider',
						min: 0.3, max: 0.9, step: 0.1,
						value: this.plugin.settings.voiceTrackingConfidenceThreshold,
						onChange: (value) => {
							this.plugin.settings.voiceTrackingConfidenceThreshold = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Show status indicator',
						desc: 'Display recognized text overlay',
						type: 'toggle',
						value: this.plugin.settings.voiceTrackingShowIndicator,
						onChange: (value) => {
							this.plugin.settings.voiceTrackingShowIndicator = value as boolean
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Word corrections',
						desc: 'One a line, as: pablo = tableau. For a word the microphone keeps writing as another one. Voice tracking accepts both, from the next time it starts.',
						type: 'textarea',
						value: this.plugin.settings.voiceCorrections,
						onChange: (value) => {
							this.plugin.settings.voiceCorrections = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Voice commands',
						desc: 'Say "Prompter" and then pause, resume, next, back, again or find me. Next and back move by section, again returns to the start of this one. English scripts only, for rehearsing: in a real interview the other person would hear it. A command the script itself spells out is ignored.',
						type: 'toggle',
						value: this.plugin.settings.voiceCommands,
						onChange: (value) => {
							this.plugin.setVoiceOption('voiceCommands', value as boolean)
						}
					},
					{
						name: 'Collect words to practise',
						desc: `While voice tracking listens, count the script words it hears as another word. See them with the command "Show words to practise". Only those words, what was heard instead, their sentences and note names are kept, in ${PRACTICE_WORDS_FILE} in this plugin's folder.`,
						type: 'toggle',
						value: this.plugin.settings.practiceWords,
						onChange: (value) => {
							this.plugin.setVoiceOption('practiceWords', value as boolean)
						}
					},
					{
						name: 'Write a voice trace (diagnostics)',
						desc: `Off unless you turn it on. Saves the whole script and every word the recognizer hears to ${VOICE_TRACE_FILE} in this plugin's folder, which a vault sync copies like your notes. Kept to ${VOICE_TRACE_MAX_BYTES / (1024 * 1024)} MB plus one older file. Turn it on only to report a voice tracking problem, and delete the files afterwards.`,
						type: 'toggle',
						value: this.plugin.settings.voiceTrace,
						onChange: (value) => {
							this.plugin.settings.voiceTrace = value as boolean
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'voice-tuning',
				name: 'Scroll tuning',
				icon: 'sliders-horizontal',
				hasToggle: false,
				// Max/min jump distance, animation times, smooth/instant, pause detection and scroll trail
				// were removed in 0.12.0: the voice follower never read them, so the sliders did nothing.
				settings: [
					{
						name: 'Update frequency',
						desc: 'How often to match speech (lower = more responsive, 100-1000ms)',
						type: 'slider',
						min: 100, max: 1000, step: 50,
						value: this.plugin.settings.voiceTrackingUpdateFrequencyMs,
						onChange: (value) => {
							this.plugin.settings.voiceTrackingUpdateFrequencyMs = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'voice-scroll-position',
				name: 'Scroll position',
				icon: 'move-vertical',
				hasToggle: false,
				settings: [
					{
						name: 'Current word position',
						desc: 'Where current word appears on screen (10% = near top with more text below, 50% = middle)',
						type: 'slider',
						min: 10, max: 60, step: 5,
						value: this.plugin.settings.voiceTrackingScrollPosition,
						onChange: (value) => {
							this.plugin.settings.voiceTrackingScrollPosition = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Scroll smoothness',
						desc: 'Lower = calmer/slower glide, higher = snappier (value ×100, so 16 = 0.16). Re-toggle voice tracking (V) to apply.',
						type: 'slider',
						min: 5, max: 40, step: 1,
						value: this.plugin.settings.voiceTrackingSmoothness,
						onChange: (value) => {
							this.plugin.settings.voiceTrackingSmoothness = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Highlight the current word',
						desc: 'Paint a karaoke-style marker on the word you are speaking. Off (default) = the page still scrolls smoothly to follow your voice, but no per-word box jumps around — easier to keep your place.',
						type: 'toggle',
						value: this.plugin.settings.voiceTrackingShowWordHighlight,
						onChange: (value) => {
							this.plugin.setVoiceOption('voiceTrackingShowWordHighlight', value as boolean)
						}
					},
					{
						name: 'Highlight offset (words ahead/behind your voice)',
						desc: 'Only applies when "Highlight the current word" is on. Fine-tunes where the highlight sits relative to the word you are speaking. 0 = on the recognized word. If the highlight feels AHEAD of you, go negative (-1, -2). If it feels BEHIND, go positive (+1, +2). Re-toggle voice tracking (V) to apply.',
						type: 'slider',
						min: -3, max: 3, step: 1,
						value: this.plugin.settings.voiceTrackingHighlightLead,
						onChange: (value) => {
							this.plugin.settings.voiceTrackingHighlightLead = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			}
		])

		// TTS (Text-to-Speech) Feature Group
		this.createFeatureGroup(containerEl, 'tts', 'Text-to-speech', 'volume-2', [
			{
				id: 'tts-engine',
				name: 'Speech engine',
				icon: 'volume-2',
				hasToggle: false,
				settings: [
					{
						name: 'Engine',
						desc: 'Speech engine to use (auto-detect recommended)',
						type: 'dropdown',
						options: forPhone([
							{ value: 'auto', label: showsMobileInterface() ? 'Auto-detect (system voices)' : 'Auto-detect (Kokoro > macOS Say > Web Speech)' },
							{ value: 'kokoro', label: 'Kokoro (neural, best quality)' },
							{ value: 'mac-say', label: 'macOS Say (native, good quality)' },
							{ value: 'web-speech', label: 'Web Speech API (basic fallback)' },
							{ value: 'elevenlabs', label: 'ElevenLabs (cloud, paid — needs API key)' },
						], option => option.value, DESKTOP_ONLY_ENGINES, showsMobileInterface()),
						value: this.plugin.settings.ttsEngine,
						onChange: (value) => {
							this.plugin.settings.ttsEngine = value as 'auto' | 'mac-say' | 'web-speech' | 'kokoro' | 'elevenlabs'
							if (value === 'elevenlabs') {
								new Notice('This engine is a paid cloud service. Your script text is sent to its servers, playback uses your account credits, and you must supply your own API key from elevenlabs.io. For free offline speech, choose one of the local engines instead.', 12000)
							}
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Voice',
						desc: 'Kokoro voices only. ElevenLabs uses its own voice ID below, or the voice picked in the read-aloud panel.',
						type: 'dropdown',
						options: [
							{ value: '', label: 'Default' },
							{ value: 'af_heart', label: 'Heart (Female)' },
							{ value: 'af_alloy', label: 'Alloy (Female)' },
							{ value: 'af_aoede', label: 'Aoede (Female)' },
							{ value: 'af_bella', label: 'Bella (Female)' },
							{ value: 'af_jessica', label: 'Jessica (Female)' },
							{ value: 'af_kore', label: 'Kore (Female)' },
							{ value: 'af_nicole', label: 'Nicole (Female)' },
							{ value: 'af_nova', label: 'Nova (Female)' },
							{ value: 'af_river', label: 'River (Female)' },
							{ value: 'af_sarah', label: 'Sarah (Female)' },
							{ value: 'af_sky', label: 'Sky (Female)' },
							{ value: 'am_adam', label: 'Adam (Male)' },
							{ value: 'am_echo', label: 'Echo (Male)' },
							{ value: 'am_eric', label: 'Eric (Male)' },
							{ value: 'am_liam', label: 'Liam (Male)' },
							{ value: 'am_michael', label: 'Michael (Male)' },
							{ value: 'am_onyx', label: 'Onyx (Male)' },
							{ value: 'bf_emma', label: 'Emma (British F)' },
							{ value: 'bf_isabella', label: 'Isabella (British F)' },
							{ value: 'bm_daniel', label: 'Daniel (British M)' },
							{ value: 'bm_george', label: 'George (British M)' },
							{ value: 'bm_lewis', label: 'Lewis (British M)' },
						],
						value: this.plugin.settings.ttsVoice,
						onChange: (value) => {
							this.plugin.settings.ttsVoice = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Language',
						desc: 'Automatic follows each note. A note can also say it in its frontmatter, as lang: pt.',
						type: 'dropdown',
						options: [
							{ value: 'auto', label: 'Automatic' },
							{ value: 'en', label: 'English' },
							{ value: 'pt', label: 'Portuguese' },
							...(['auto', 'en', 'pt'].includes(this.plugin.settings.ttsLanguage)
								? []
								: [{ value: this.plugin.settings.ttsLanguage, label: this.plugin.settings.ttsLanguage }]),
						],
						value: this.plugin.settings.ttsLanguage,
						onChange: (value) => {
							this.plugin.settings.ttsLanguage = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Pronunciations',
						desc: 'One a line, as: FICO = Fye-co. Whole words, case-sensitive. Changes what is spoken, never what is on screen.',
						type: 'textarea',
						value: this.plugin.settings.ttsPronunciations,
						onChange: (value) => {
							this.plugin.settings.ttsPronunciations = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Speed',
						desc: 'Speech rate (0.5 = slow, 1.0 = normal, 2.0 = fast)',
						type: 'slider',
						min: 0.5, max: 2.0, step: 0.25,
						value: this.plugin.settings.ttsRate,
						onChange: (value) => {
							this.plugin.settings.ttsRate = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'tts-style',
				name: 'Reading style',
				icon: 'repeat',
				hasToggle: false,
				settings: [
					{
						name: 'Style',
						desc: 'Practice works with every engine. Flow needs ElevenLabs; with another engine it reads like Off. Also in the read-aloud panel: right-click the speaker button.',
						type: 'dropdown',
						options: [
							{ value: 'off', label: 'Off: one sentence after another' },
							{ value: 'practice', label: 'Practice: silence after each sentence, to say it back' },
							{ value: 'flow', label: 'Flow: whole passages in one performance' },
						],
						value: this.plugin.settings.ttsReadingStyle,
						onChange: (value) => {
							if (isReadingStyle(value)) this.plugin.setReadingStyle(value)
						}
					},
					{
						name: 'Practice time',
						desc: 'How long you get to repeat a sentence: this many times as long as the voice took, plus a moment to start. Play moves on sooner.',
						type: 'slider',
						min: 1, max: 3, step: 0.1,
						value: this.plugin.settings.ttsPracticeFactor,
						onChange: (value) => {
							this.plugin.settings.ttsPracticeFactor = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'tts-elevenlabs',
				name: 'ElevenLabs (cloud, paid)',
				icon: 'cloud',
				hasToggle: false,
				settings: [
					{
						name: 'API key',
						desc: 'Cloud, PAID service. Your script text is sent to ElevenLabs and playback uses your account credits. Bring your own key from elevenlabs.io. Used only when the engine above is set to ElevenLabs; offline engines stay available.',
						type: 'password',
						value: this.plugin.settings.elevenLabsApiKey,
						onChange: (value) => {
							this.plugin.settings.elevenLabsApiKey = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Model',
						desc: 'v4 is the most expressive and performs delivery cues such as [warm]. Flash and Turbo cost half as much.',
						type: 'dropdown',
						options: [
							{ value: 'eleven_flash_v2_5', label: 'Flash v2.5 (fastest ~75ms)' },
							{ value: 'eleven_turbo_v2_5', label: 'Turbo v2.5 (low latency)' },
							{ value: 'eleven_multilingual_v2', label: 'Multilingual v2 (steady, 29 languages)' },
							{ value: 'eleven_v4', label: 'v4 (most expressive)' },
							{ value: 'eleven_v4_turbo', label: 'v4 Turbo (expressive, half the cost)' },
						],
						value: this.plugin.settings.elevenLabsModelId,
						onChange: (value) => {
							this.plugin.settings.elevenLabsModelId = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Voice ID',
						desc: 'ElevenLabs voice ID. Default is Rachel (21m00Tcm4TlvDq8ikWAM). Find more in your ElevenLabs Voice Library; paste a cloned-voice ID here too. The read-aloud panel lists your voices and sets this for you.',
						type: 'text',
						value: this.plugin.settings.elevenLabsVoiceId,
						onChange: (value) => {
							this.plugin.settings.elevenLabsVoiceId = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Stability',
						desc: 'Lower is more expressive and varied, higher is steadier.',
						type: 'slider',
						min: 0, max: 1, step: 0.05,
						value: this.plugin.settings.elevenLabsStability,
						onChange: (value) => {
							this.plugin.settings.elevenLabsStability = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Similarity',
						desc: 'How closely the speech holds to the original voice.',
						type: 'slider',
						min: 0, max: 1, step: 0.05,
						value: this.plugin.settings.elevenLabsSimilarity,
						onChange: (value) => {
							this.plugin.settings.elevenLabsSimilarity = value as number
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Delivery words',
						desc: 'v4 performs a cue such as [warm] or [thoughtful] when it knows the word; every other cue stays silent. Add your own words here, separated by commas.',
						type: 'text',
						value: this.plugin.settings.ttsDeliveryWords,
						onChange: (value) => {
							this.plugin.settings.ttsDeliveryWords = value as string
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Saved audio size (MB)',
						desc: 'Read-aloud audio is kept on this device so a script you rehearse again costs no credits and starts at once. When the saved audio passes this size the least recently used goes first. The command "Clear read-aloud audio cache" empties it.',
						type: 'slider',
						min: 50, max: 1000, step: 50,
						value: this.plugin.settings.elevenLabsAudioCacheMb,
						onChange: (value) => {
							this.plugin.settings.elevenLabsAudioCacheMb = value as number
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'tts-citations',
				name: 'Citation handling',
				icon: 'book-open',
				hasToggle: true,
				toggleValue: this.plugin.settings.ttsResolveCitations,
				onToggle: (value: boolean) => {
					this.plugin.settings.ttsResolveCitations = value
					void this.plugin.saveSettings()
				},
				settings: [
					{
						name: 'Default bibliography path',
						desc: 'Path to .bib file (relative to vault root)',
						type: 'text',
						value: this.plugin.settings.ttsBibPath,
						onChange: (value) => {
							this.plugin.settings.ttsBibPath = value as string
							void this.plugin.saveSettings()
						}
					}
				]
			},
			{
				id: 'tts-content',
				name: 'Content filtering',
				icon: 'filter',
				hasToggle: false,
				settings: [
					{
						name: 'Skip code blocks',
						desc: 'Skip fenced code blocks when reading',
						type: 'toggle',
						value: this.plugin.settings.ttsSkipCodeBlocks,
						onChange: (value) => {
							this.plugin.settings.ttsSkipCodeBlocks = value as boolean
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Skip tables',
						desc: 'Skip tables when reading',
						type: 'toggle',
						value: this.plugin.settings.ttsSkipTables,
						onChange: (value) => {
							this.plugin.settings.ttsSkipTables = value as boolean
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Read headings aloud',
						desc: "Say each section's heading before its text. Turn it off to hear only the script.",
						type: 'toggle',
						value: this.plugin.settings.ttsReadHeadings,
						onChange: (value) => {
							this.plugin.settings.ttsReadHeadings = value as boolean
							void this.plugin.saveSettings()
						}
					},
					{
						name: 'Pause between lines',
						desc: 'Seconds of silence after each line (0-1.5). Write [pause] or [pause 2s] in the script for a longer beat.',
						type: 'slider',
						min: 0, max: 1.5, step: 0.1,
						value: this.plugin.settings.ttsLineGapMs / 1000,
						onChange: (value) => {
							this.plugin.settings.ttsLineGapMs = Math.round((value as number) * 1000)
							void this.plugin.saveSettings()
						}
					}
				]
			}
		])
	}

	// Helper to create feature groups with collapsible cards
	private createFeatureGroup(
		containerEl: HTMLElement,
		groupId: string,
		title: string,
		icon: string,
		features: Array<{
			id: string
			name: string
			icon: string
			hasToggle: boolean
			toggleValue?: boolean
			onToggle?: (_value: boolean) => void
			settings: Array<{
				name: string
				desc: string
				type: 'slider' | 'toggle' | 'text' | 'textarea' | 'password' | 'color' | 'dropdown'
				min?: number
				max?: number
				step?: number
				value: string | number | boolean
				options?: Array<{ value: string; label: string }>
				onChange: (_value: string | number | boolean) => void
			}>
		}>
	): void {
		const isExpanded = this.plugin.settings.settingsUI.expandedCards.includes(groupId)

		const group = containerEl.createDiv(`tp-feature-group ${isExpanded ? '' : 'collapsed'}`)

		// Group header
		const groupHeader = group.createDiv('tp-feature-group-header')
		const chevron = groupHeader.createDiv('tp-feature-group-chevron')
		setIcon(chevron, 'chevron-down')
		groupHeader.createSpan({ text: title, cls: 'tp-feature-group-title' })

		groupHeader.addEventListener('click', () => {
			if (isExpanded) {
				this.plugin.settings.settingsUI.expandedCards =
					this.plugin.settings.settingsUI.expandedCards.filter(id => id !== groupId)
			} else {
				this.plugin.settings.settingsUI.expandedCards.push(groupId)
			}
			void this.plugin.saveSettings()
			this.display()
		})

		// Group content
		const groupContent = group.createDiv('tp-feature-group-content')

		features.forEach(feature => {
			const card = groupContent.createDiv('tp-feature-card')

			// Card header
			const cardHeader = card.createDiv('tp-feature-card-header')
			const cardLeft = cardHeader.createDiv('tp-feature-card-left')
			const cardIcon = cardLeft.createDiv('tp-feature-card-icon')
			setIcon(cardIcon, feature.icon)
			cardLeft.createSpan({ text: feature.name, cls: 'tp-feature-card-name' })

			// Master toggle if applicable
			if (feature.hasToggle) {
				const toggleContainer = cardHeader.createDiv('tp-feature-card-toggle')
				const toggleSetting = new Setting(toggleContainer)
					.addToggle(t => t
						.setValue(feature.toggleValue ?? false)
						.onChange((value) => {
							if (feature.onToggle) {
								feature.onToggle(value)
							}
						})
					)
				toggleSetting.settingEl.addClass('tp-setting-no-border')
			}

			// Card content (sub-settings)
			if (feature.settings.length > 0) {
				const cardContent = card.createDiv('tp-feature-card-content')
				if (this.openCards.has(feature.id)) card.addClass('expanded')

				// Click header to expand
				cardHeader.addEventListener('click', (e) => {
					if (!(e.target as HTMLElement).closest('.checkbox-container')) {
						card.classList.toggle('expanded')
					}
				})

				feature.settings.forEach(setting => {
					const settingEl = cardContent.createDiv('tp-feature-setting')
					const settingInfo = settingEl.createDiv('tp-feature-setting-info')
					settingInfo.createDiv({ text: setting.name, cls: 'tp-feature-setting-name' })
					settingInfo.createDiv({ text: setting.desc, cls: 'tp-feature-setting-desc' })

					const settingControl = settingEl.createDiv('tp-feature-setting-control')

					switch (setting.type) {
						case 'slider': {
							// Create value display element
							const valueDisplay = settingControl.createSpan({
								text: String(setting.value),
								cls: 'tp-slider-value tp-value-display'
							})

							// Add unit suffix for specific settings
							const unit = setting.name.includes('time') || setting.name.includes('frequency') ? 'ms' : ''
							valueDisplay.textContent = setting.value + unit

							new Setting(settingControl)
								.addSlider(s => s
									.setLimits(setting.min!, setting.max!, setting.step!)
									.setValue(setting.value as number)
									.setDynamicTooltip()
									.onChange((value) => {
										valueDisplay.textContent = value + unit
										setting.onChange(value)
									})
								)
								.settingEl.addClass('tp-setting-no-border')
							break
						}
						case 'toggle':
							new Setting(settingControl)
								.addToggle(t => t
									.setValue(setting.value as boolean)
									.onChange(setting.onChange)
								)
								.settingEl.addClass('tp-setting-no-border')
							break
						case 'color': {
							const colorInput = settingControl.createEl('input', {
								type: 'color',
								value: setting.value as string,
								cls: 'tp-color-input'
							})
							colorInput.addEventListener('input', (e) => {
								setting.onChange((e.target as HTMLInputElement).value)
							})
							break
						}
						case 'dropdown':
							new Setting(settingControl)
								.addDropdown(d => {
									setting.options?.forEach(opt => {
										d.addOption(opt.value, opt.label)
									})
									d.setValue(setting.value as string)
									d.onChange(setting.onChange)
								})
								.settingEl.addClass('tp-setting-no-border')
							break
						case 'textarea': {
							const textArea = settingControl.createEl('textarea', { cls: 'tp-text-input' })
							textArea.rows = 4
							textArea.value = setting.value as string
							textArea.addEventListener('change', (e) => {
								setting.onChange((e.target as HTMLTextAreaElement).value)
							})
							break
						}
						case 'text':
						case 'password': {
							const textInput = settingControl.createEl('input', {
								type: setting.type === 'password' ? 'password' : 'text',
								value: setting.value as string,
								cls: 'tp-text-input'
							})
							textInput.addEventListener('change', (e) => {
								setting.onChange((e.target as HTMLInputElement).value)
							})
							break
						}
					}
				})
			}
		})
	}

	// ========================================
	// Profiles Tab - Save/load configurations
	// ========================================
	private displayProfilesTab(containerEl: HTMLElement): void {
		containerEl.createEl('p', {
			text: 'Save and manage complete configuration profiles',
			cls: 'setting-item-description',
		})

		// Built-in profiles section
		const builtInSection = containerEl.createDiv('tp-section-header')
		const builtInIcon = builtInSection.createDiv('tp-section-header-icon')
		setIcon(builtInIcon, 'bookmark')
		builtInSection.createSpan({ text: 'Built-in profiles', cls: 'tp-section-header-title' })

		const builtInList = containerEl.createDiv('tp-profiles-list')

		BUILT_IN_PROFILES.forEach(profile => {
			const isActive = this.plugin.settings.profiles.active === profile.id
			const profileEl = builtInList.createDiv(`tp-profile-item ${isActive ? 'active' : ''}`)

			const profileIcon = profileEl.createDiv('tp-profile-icon')
			setIcon(profileIcon, profile.icon)

			const profileInfo = profileEl.createDiv('tp-profile-info')
			profileInfo.createDiv({ text: profile.name, cls: 'tp-profile-name' })
			profileInfo.createDiv({ text: profile.description, cls: 'tp-profile-desc' })

			if (isActive) {
				profileEl.createDiv({ text: 'ACTIVE', cls: 'tp-profile-badge' })
			}

			const actions = profileEl.createDiv('tp-profile-actions')
			const applyBtn = actions.createEl('button', { cls: 'tp-profile-action' })
			setIcon(applyBtn, 'check')
			applyBtn.title = 'Apply profile'
			applyBtn.addEventListener('click', () => this.applyProfile(profile))
		})

		// Custom profiles section
		const customSection = containerEl.createDiv('tp-section-header')
		const customIcon = customSection.createDiv('tp-section-header-icon')
		setIcon(customIcon, 'folder')
		customSection.createSpan({ text: 'Custom profiles', cls: 'tp-section-header-title' })

		const customList = containerEl.createDiv('tp-profiles-list')

		if (this.plugin.settings.profiles.custom.length === 0) {
			const emptyState = customList.createDiv('tp-empty-state')
			const emptyIcon = emptyState.createDiv('tp-empty-state-icon')
			setIcon(emptyIcon, 'folder-plus')
			emptyState.createDiv({ text: 'No custom profiles yet', cls: 'tp-empty-state-title' })
			emptyState.createDiv({ text: 'Save your current settings as a profile', cls: 'tp-empty-state-desc' })
		} else {
			this.plugin.settings.profiles.custom.forEach(profile => {
				const isActive = this.plugin.settings.profiles.active === profile.id
				const profileEl = customList.createDiv(`tp-profile-item ${isActive ? 'active' : ''}`)

				const profileIcon = profileEl.createDiv('tp-profile-icon')
				setIcon(profileIcon, profile.icon)

				const profileInfo = profileEl.createDiv('tp-profile-info')
				profileInfo.createDiv({ text: profile.name, cls: 'tp-profile-name' })
				profileInfo.createDiv({ text: profile.description || 'Custom profile', cls: 'tp-profile-desc' })

				if (isActive) {
					profileEl.createDiv({ text: 'ACTIVE', cls: 'tp-profile-badge' })
				}

				const actions = profileEl.createDiv('tp-profile-actions')

				// Apply button
				const applyBtn = actions.createEl('button', { cls: 'tp-profile-action' })
				setIcon(applyBtn, 'check')
				applyBtn.title = 'Apply profile'
				applyBtn.addEventListener('click', () => this.applyProfile(profile))

				// Delete button
				const deleteBtn = actions.createEl('button', { cls: 'tp-profile-action danger' })
				setIcon(deleteBtn, 'trash-2')
				deleteBtn.title = 'Delete profile'
				deleteBtn.addEventListener('click', () => {
					new ConfirmModal(
						this.app,
						`Delete profile "${profile.name}"?`,
						() => {
							this.plugin.settings.profiles.custom =
								this.plugin.settings.profiles.custom.filter(p => p.id !== profile.id)
							if (this.plugin.settings.profiles.active === profile.id) {
								this.plugin.settings.profiles.active = 'professional'
							}
							void this.plugin.saveSettings().then(() => {
								new Notice('Profile deleted')
								this.display()
							})
						}
					).open()
				})
			})
		}

		// Actions
		const actionsContainer = containerEl.createDiv('tp-flex-container tp-flex-container--mt')

		// Save current as new profile
		const saveBtn = actionsContainer.createEl('button', { cls: 'tp-btn tp-btn-primary' })
		const saveBtnIcon = saveBtn.createDiv('tp-btn-icon')
		setIcon(saveBtnIcon, 'plus')
		saveBtn.createSpan({ text: 'Save current as profile' })
		saveBtn.addEventListener('click', () => {
			new PromptModal(
				this.app,
				'Enter profile name',
				(name) => {
					const newProfile: Profile = {
						id: `custom-${Date.now()}`,
						name,
						icon: 'user',
						description: 'Custom profile',
						settings: redactSecrets(this.plugin.settings),
						createdAt: Date.now(),
						isBuiltIn: false
					}
					// Remove circular references (secrets already stripped by redactSecrets)
					const profileSettings: Partial<TeleprompterSettings> = newProfile.settings
					delete profileSettings.profiles
					delete profileSettings.settingsUI
					delete profileSettings.toolbarLayout

					this.plugin.settings.profiles.custom.push(newProfile)
					void this.plugin.saveSettings()
					new Notice(`Profile "${name}" saved`)
					this.display()
				},
				'My profile'
			).open()
		})

		// Import profile
		const importBtn = actionsContainer.createEl('button', { cls: 'tp-btn' })
		const importBtnIcon = importBtn.createDiv('tp-btn-icon')
		setIcon(importBtnIcon, 'upload')
		importBtn.createSpan({ text: 'Import profile' })
		importBtn.addEventListener('click', () => {
			const input = document.createElement('input')
			input.type = 'file'
			input.accept = '.json'
			input.onchange = (e) => {
				const file = (e.target as HTMLInputElement).files?.[0]
				if (!file) return
				const reader = new FileReader()
				reader.onload = (event) => {
					try {
						// Stored narrowed to known settings without secrets; applying it validates again
						// and asks before any network change (applyProfile)
						const profile = readImportedProfile(
							JSON.parse(event.target?.result as string) as unknown, DEFAULT_SETTINGS, `custom-${Date.now()}`,
						)
						if (profile) {
							this.plugin.settings.profiles.custom.push(profile)
							void this.plugin.saveSettings()
							new Notice(`Profile "${profile.name}" imported`)
							this.display()
						} else {
							new Notice('Invalid profile file')
						}
					} catch {
						new Notice('Failed to import profile')
					}
				}
				reader.readAsText(file)
			}
			input.click()
		})
	}

	// ========================================
	// Connection Tab - WebSocket settings
	// ========================================
	private displayConnectionTab(containerEl: HTMLElement): void {
		containerEl.createEl('p', {
			text: 'Configure server for external devices and remote control',
			cls: 'setting-item-description',
		})

		// Connection status
		const wsInfo = this.plugin.getWebSocketInfo()
		const statusEl = containerEl.createDiv('tp-connection-status')

		const indicator = statusEl.createDiv(`tp-connection-indicator ${wsInfo.running ? 'connected' : 'disconnected'}`)

		const statusInfo = statusEl.createDiv('tp-connection-info')
		statusInfo.createDiv({
			text: wsInfo.running ? 'Server running' : 'Server stopped',
			cls: 'tp-connection-title'
		})
		statusInfo.createDiv({
			text: wsInfo.running
				? `ws://${wsInfo.host}:${wsInfo.port} • ${wsInfo.clientCount} client(s)`
				: 'Not accepting connections',
			cls: 'tp-connection-detail'
		})

		// Control buttons
		const controlBtn = statusEl.createEl('button', {
			cls: 'tp-btn tp-btn-primary',
			text: wsInfo.running ? 'Restart' : 'Start'
		})
		controlBtn.addEventListener('click', () => {
			controlBtn.disabled = true
			controlBtn.textContent = 'Restarting...'
			void this.plugin.restartWebSocketServer().then(() => this.display())
		})

		// Auto-refresh status
		if (this.statusInterval) {
			clearInterval(this.statusInterval)
		}
		this.statusInterval = setInterval(() => {
			const newInfo = this.plugin.getWebSocketInfo()
			indicator.className = `tp-connection-indicator ${newInfo.running ? 'connected' : 'disconnected'}`
		}, 2000)

		// Server Settings
		const serverSection = containerEl.createDiv('tp-section-header')
		const serverIcon = serverSection.createDiv('tp-section-header-icon')
		setIcon(serverIcon, 'server')
		serverSection.createSpan({ text: 'Server', cls: 'tp-section-header-title' })

		new Setting(containerEl)
			.setName('Auto-start server')
			.setDesc('Start websocket server when Obsidian loads')
			.addToggle(t => t
				.setValue(this.plugin.settings.autoStartWebSocket)
				.onChange(async (value) => {
					this.plugin.settings.autoStartWebSocket = value
					await this.plugin.saveSettings()
					if (value) {
						await this.plugin.restartWebSocketServer()
					} else {
						await this.plugin.stopWebSocketServerPublic()
					}
				})
			)

		new Setting(containerEl)
			.setName('Port')
			.setDesc('Server port (requires restart)')
			.addText(t => t
				.setPlaceholder('8765')
				.setValue(this.plugin.settings.wsPort.toString())
				.onChange((value) => {
					const port = parseInt(value)
					if (port >= 1024 && port <= 65535) {
						this.plugin.settings.wsPort = port
						void this.plugin.saveSettings()
					}
				})
			)

		new Setting(containerEl)
			.setName('Host')
			.setDesc('Server host address (127.0.0.1 recommended for security)')
			.addText(t => t
				.setPlaceholder('127.0.0.1')
				.setValue(this.plugin.settings.wsHost)
				.onChange((value) => {
					// Validate host - only allow valid IP addresses or localhost
					const hostPattern = /^(127\.0\.0\.1|localhost|0\.0\.0\.0|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/
					if (hostPattern.test(value.trim())) {
						this.plugin.settings.wsHost = value.trim()
						void this.plugin.saveSettings()
						// Warn if not localhost
						if (value !== '127.0.0.1' && value !== 'localhost') {
							new Notice('Non-localhost binding exposes the server to the network')
						}
					}
				})
			)

		new Setting(containerEl)
			.setName('Connection notifications')
			.setDesc('Show notifications when clients connect/disconnect')
			.addToggle(t => t
				.setValue(this.plugin.settings.showConnectionNotifications)
				.onChange((value) => {
					this.plugin.settings.showConnectionNotifications = value
					void this.plugin.saveSettings()
				})
			)

		// Network Broadcast Section
		const broadcastSection = containerEl.createDiv('tp-section-header')
		const broadcastIcon = broadcastSection.createDiv('tp-section-header-icon')
		setIcon(broadcastIcon, 'radio')
		broadcastSection.createSpan({ text: 'Network broadcast', cls: 'tp-section-header-title' })

		new Setting(containerEl)
			.setName('Enable network broadcast')
			.setDesc('Broadcast scroll position to connected devices for multi-device sync. Other devices can follow this teleprompter.')
			.addToggle(t => t
				.setValue(this.plugin.settings.networkBroadcastEnabled)
				.onChange((value) => {
					this.plugin.settings.networkBroadcastEnabled = value
					void this.plugin.saveSettings()
				})
			)

		new Setting(containerEl)
			.setName('Broadcast interval (ms)')
			.setDesc('How often to broadcast scroll position during playback. Lower = smoother sync but more network traffic. (50-500ms)')
			.addSlider(s => s
				.setLimits(50, 500, 50)
				.setValue(this.plugin.settings.networkBroadcastInterval)
				.setDynamicTooltip()
				.onChange((value) => {
					this.plugin.settings.networkBroadcastInterval = value
					void this.plugin.saveSettings()
				})
			)

		const broadcastInfo = containerEl.createDiv()
		broadcastInfo.createEl('p', {
			text: 'When enabled, this teleprompter becomes the "master" and broadcasts its scroll position. Other devices can connect via websocket and follow along in sync.',
			cls: 'setting-item-description'
		})
		broadcastInfo.createEl('p', {
			text: `Connect other devices to: ws://${this.plugin.settings.wsHost}:${this.plugin.settings.wsPort}`,
			cls: 'setting-item-description'
		})

		// Remote Web Interface Section
		const remoteSection = containerEl.createDiv('tp-section-header')
		const remoteIcon = remoteSection.createDiv('tp-section-header-icon')
		setIcon(remoteIcon, 'smartphone')
		remoteSection.createSpan({ text: 'Remote interface', cls: 'tp-section-header-title' })

		const remoteStatus = containerEl.createDiv('tp-connection-status tp-flex-container--mb')

		remoteStatus.createDiv(`tp-connection-indicator ${wsInfo.running ? 'connected' : 'disconnected'}`)

		const remoteInfo = remoteStatus.createDiv('tp-connection-info')
		remoteInfo.createDiv({
			text: wsInfo.running ? 'Remote interface available' : 'Server not running',
			cls: 'tp-connection-title'
		})

		// Get local network URL for phone access
		let localUrl = `http://${this.plugin.settings.wsHost}:${this.plugin.settings.wsPort}/`
		const wsServerInfo = this.plugin.getWebSocketInfo()
		if (wsServerInfo.remoteUrl) {
			localUrl = wsServerInfo.remoteUrl
		}

		remoteInfo.createDiv({
			text: wsInfo.running ? localUrl : 'Start the server to enable remote access',
			cls: 'tp-connection-detail'
		})

		// Open Remote button
		const openRemoteBtn = remoteStatus.createEl('button', {
			cls: 'tp-btn tp-btn-primary',
			text: 'Open remote'
		})
		openRemoteBtn.disabled = !wsInfo.running
		openRemoteBtn.addEventListener('click', () => {
			if (wsInfo.running) {
				window.open(localUrl, '_blank')
			}
		})

		// Remote usage instructions
		const remoteGuide = containerEl.createDiv()
		remoteGuide.createEl('p', {
			text: 'Control the teleprompter from your phone or tablet:',
			cls: 'setting-item-description'
		})

		const remoteSteps = remoteGuide.createEl('ol')
		remoteSteps.createEl('li', { text: 'Ensure your phone is on the same network as this computer' })
		remoteSteps.createEl('li', { text: 'Open the address above in your phone\'s browser' })
		remoteSteps.createEl('li', { text: 'Use the play/pause button to control playback' })
		remoteSteps.createEl('li', { text: 'Adjust speed, jump to sections, and more from your phone' })

		// Show local network IP hint
		if (this.plugin.settings.wsHost === '127.0.0.1' || this.plugin.settings.wsHost === 'localhost') {
			const ipHint = remoteGuide.createEl('p', {
				cls: 'setting-item-description'
			})
			ipHint.createEl('strong', { text: 'Tip: ' })
			ipHint.appendText('To access from your phone, change the host setting above to ')
			ipHint.createEl('code', { text: '0.0.0.0' })
			ipHint.appendText(' and use your computer\'s local IP address. On macOS: System Settings → Network → Details → TCP/IP → IP address. Or run ')
			ipHint.createEl('code', { text: ['ipconfig', 'getifaddr', 'en0'].join(' ') })
			ipHint.appendText(' in terminal.')
		}

		// External Control Guide
		const guideSection = containerEl.createDiv('tp-section-header')
		const guideIcon = guideSection.createDiv('tp-section-header-icon')
		setIcon(guideIcon, 'help-circle')
		guideSection.createSpan({ text: 'External control', cls: 'tp-section-header-title' })

		const guideEl = containerEl.createDiv()
		guideEl.createEl('p', {
			text: 'To control the teleprompter from external devices:',
			cls: 'setting-item-description'
		})

		const steps = guideEl.createEl('ol')
		steps.createEl('li', { text: 'Ensure the server is running (see status above)' })
		steps.createEl('li', { text: 'Install the plugin for your control device' })
		steps.createEl('li', { text: `Configure the plugin to connect to ws://${this.plugin.settings.wsHost}:${this.plugin.settings.wsPort}` })
		steps.createEl('li', { text: 'Add actions to your device buttons' })

		guideEl.createEl('p', {
			text: 'By default, the server only accepts local connections for security.',
			cls: 'setting-item-description'
		})
	}

	// ========================================
	// OBS Tab - OBS Studio integration settings
	// ========================================
	private displayOBSTab(containerEl: HTMLElement): void {
			containerEl.createEl('p', {
			text: 'Integrate with streaming software for recording and streaming sync',
			cls: 'setting-item-description',
		})

		// OBS Connection Status
		const obsInfo = this.plugin.getOBSInfo()
		const statusEl = containerEl.createDiv('tp-connection-status')

		const indicator = statusEl.createDiv(`tp-connection-indicator ${obsInfo.status === 'connected' ? 'connected' : 'disconnected'}`)

		const statusInfo = statusEl.createDiv('tp-connection-info')
		statusInfo.createDiv({
			text: obsInfo.status === 'connected' ? 'Connected' : obsInfo.status === 'connecting' ? 'Connecting...' : 'Not connected',
			cls: 'tp-connection-title'
		})

		let statusDetail = 'Click Connect to link with streaming software'
		if (obsInfo.status === 'connected') {
			statusDetail = `ws://${this.plugin.settings.obsHost}:${this.plugin.settings.obsPort}`
			if (obsInfo.isRecording) statusDetail += ' • Recording'
			if (obsInfo.isStreaming) statusDetail += ' • Streaming'
		} else if (obsInfo.status === 'error' && obsInfo.error) {
			statusDetail = obsInfo.error
		}
		statusInfo.createDiv({
			text: statusDetail,
			cls: 'tp-connection-detail'
		})

		// Connect/Disconnect button
		const controlBtn = statusEl.createEl('button', {
			cls: 'tp-btn tp-btn-primary',
			text: obsInfo.status === 'connected' ? 'Disconnect' : 'Connect'
		})
		controlBtn.addEventListener('click', () => {
			controlBtn.disabled = true
			if (obsInfo.status === 'connected') {
				controlBtn.textContent = 'Disconnecting...'
				void this.plugin.disconnectOBS().then(() => this.display())
			} else {
				controlBtn.textContent = 'Connecting...'
				void this.plugin.connectOBS().then(() => this.display())
			}
		})

		// Auto-refresh OBS status
		if (this.obsStatusInterval) {
			clearInterval(this.obsStatusInterval)
		}
		this.obsStatusInterval = setInterval(() => {
			const newInfo = this.plugin.getOBSInfo()
			// Update connection indicator
			indicator.className = `tp-connection-indicator ${newInfo.status === 'connected' ? 'connected' : 'disconnected'}`
			// Update status title
			const titleEl = statusInfo.querySelector('.tp-connection-title')
			if (titleEl) {
				titleEl.textContent = newInfo.status === 'connected' ? 'Connected' : newInfo.status === 'connecting' ? 'Connecting...' : 'Not connected'
			}
			// Update status detail
			const detailEl = statusInfo.querySelector('.tp-connection-detail')
			if (detailEl) {
				let detail = 'Click Connect to link with streaming software'
				if (newInfo.status === 'connected') {
					detail = `ws://${this.plugin.settings.obsHost}:${this.plugin.settings.obsPort}`
					if (newInfo.isRecording) detail += ' • Recording'
					if (newInfo.isStreaming) detail += ' • Streaming'
				} else if (newInfo.status === 'error' && newInfo.error) {
					detail = newInfo.error
				}
				detailEl.textContent = detail
			}
		}, 2000)

		// Enable Integration Section
		const enableSection = containerEl.createDiv('tp-section-header')
		const enableIcon = enableSection.createDiv('tp-section-header-icon')
		setIcon(enableIcon, 'power')
		enableSection.createSpan({ text: 'Integration', cls: 'tp-section-header-title' })

		new Setting(containerEl)
			.setName('Enable streaming integration')
			.setDesc('Allow the plugin to connect to the streaming software')
			.addToggle(t => t
				.setValue(this.plugin.settings.obsEnabled)
				.onChange((value) => {
					this.plugin.settings.obsEnabled = value
					void this.plugin.saveSettings()
					if (!value) {
						void this.plugin.disconnectOBS()
					}
					this.display()
				})
			)

		new Setting(containerEl)
			.setName('Auto-connect on startup')
			.setDesc('Automatically connect to streaming software when the plugin loads')
			.addToggle(t => t
				.setValue(this.plugin.settings.obsAutoConnect)
				.onChange((value) => {
					this.plugin.settings.obsAutoConnect = value
					void this.plugin.saveSettings()
				})
			)

		// Connection Settings Section
		const connectionSection = containerEl.createDiv('tp-section-header')
		const connectionIcon = connectionSection.createDiv('tp-section-header-icon')
		setIcon(connectionIcon, 'server')
		connectionSection.createSpan({ text: 'Connection', cls: 'tp-section-header-title' })

		new Setting(containerEl)
			.setName('Host')
			.setDesc('Server host (usually 127.0.0.1)')
			.addText(t => t
				.setPlaceholder('127.0.0.1')
				.setValue(this.plugin.settings.obsHost)
				.onChange((value) => {
					this.plugin.settings.obsHost = value.trim() || '127.0.0.1'
					void this.plugin.saveSettings()
				})
			)

		new Setting(containerEl)
			.setName('Port')
			.setDesc('Server port (default: 4455)')
			.addText(t => t
				.setPlaceholder('4455')
				.setValue(this.plugin.settings.obsPort.toString())
				.onChange((value) => {
					const port = parseInt(value)
					if (port >= 1024 && port <= 65535) {
						this.plugin.settings.obsPort = port
						void this.plugin.saveSettings()
					}
				})
			)

		new Setting(containerEl)
			.setName('Password')
			.setDesc('Server password (leave empty if not set)')
			.addText(t => {
				t.inputEl.type = 'password'
				t.setPlaceholder('••••••••')
				t.setValue(this.plugin.settings.obsPassword)
				t.onChange((value) => {
					this.plugin.settings.obsPassword = value
					void this.plugin.saveSettings()
				})
				return t
			})

		// Sync Settings Section
		const syncSection = containerEl.createDiv('tp-section-header')
		const syncIcon = syncSection.createDiv('tp-section-header-icon')
		setIcon(syncIcon, 'link')
		syncSection.createSpan({ text: 'Sync', cls: 'tp-section-header-title' })

		new Setting(containerEl)
			.setName('Sync recording')
			.setDesc('Start streaming software recording when teleprompter plays, stop when reset')
			.addToggle(t => t
				.setValue(this.plugin.settings.obsSyncRecording)
				.onChange((value) => {
					this.plugin.settings.obsSyncRecording = value
					void this.plugin.saveSettings()
				})
			)

		new Setting(containerEl)
			.setName('Sync streaming')
			.setDesc('Start streaming software streaming when teleprompter plays, stop when reset')
			.addToggle(t => t
				.setValue(this.plugin.settings.obsSyncStreaming)
				.onChange((value) => {
					this.plugin.settings.obsSyncStreaming = value
					void this.plugin.saveSettings()
				})
			)

		// Manual Controls Section (only show when connected)
		if (obsInfo.status === 'connected') {
			const controlsSection = containerEl.createDiv('tp-section-header')
			const controlsIcon = controlsSection.createDiv('tp-section-header-icon')
			setIcon(controlsIcon, 'sliders-horizontal')
			controlsSection.createSpan({ text: 'Controls', cls: 'tp-section-header-title' })

			const controlsContainer = containerEl.createDiv('tp-flex-container')

			// Toggle Recording button
			const recordBtn = controlsContainer.createEl('button', {
				cls: `tp-btn ${obsInfo.isRecording ? 'tp-btn-danger' : ''}`,
			})
			const recordBtnIcon = recordBtn.createDiv('tp-btn-icon')
			setIcon(recordBtnIcon, obsInfo.isRecording ? 'square' : 'circle')
			recordBtn.createSpan({ text: obsInfo.isRecording ? 'Stop recording' : 'Start recording' })
			recordBtn.addEventListener('click', () => {
				void this.plugin.toggleOBSRecording()
				// Brief delay then refresh
				setTimeout(() => this.display(), 500)
			})

			// Toggle Streaming button
			const streamBtn = controlsContainer.createEl('button', {
				cls: `tp-btn ${obsInfo.isStreaming ? 'tp-btn-danger' : ''}`,
			})
			const streamBtnIcon = streamBtn.createDiv('tp-btn-icon')
			setIcon(streamBtnIcon, obsInfo.isStreaming ? 'wifi-off' : 'wifi')
			streamBtn.createSpan({ text: obsInfo.isStreaming ? 'Stop streaming' : 'Start streaming' })
			streamBtn.addEventListener('click', () => {
				void this.plugin.toggleOBSStreaming()
				// Brief delay then refresh
				setTimeout(() => this.display(), 500)
			})

			// Current scene info
			if (obsInfo.currentScene) {
				const sceneInfo = containerEl.createDiv('tp-flex-container--mt')
				sceneInfo.createEl('p', {
					text: `Current Scene: ${obsInfo.currentScene}`,
					cls: 'setting-item-description'
				})
			}
		}

		// Setup Guide Section
		const guideSection = containerEl.createDiv('tp-section-header')
		const guideIcon = guideSection.createDiv('tp-section-header-icon')
		setIcon(guideIcon, 'help-circle')
		guideSection.createSpan({ text: 'Setup', cls: 'tp-section-header-title' })

		const guideEl = containerEl.createDiv()
		guideEl.createEl('p', {
			text: 'To enable streaming integration, follow these steps:',
			cls: 'setting-item-description'
		})

		const steps = guideEl.createEl('ol')
		steps.createEl('li', { text: 'Open the streaming software (version 28 or later)' })
		steps.createEl('li', { text: 'Go to tools menu, then websocket server settings' })
		steps.createEl('li', { text: 'Enable the websocket server' })
		steps.createEl('li', { text: 'Set a password if desired (optional)' })
		steps.createEl('li', { text: 'Note the port number (default: 4455)' })
		steps.createEl('li', { text: 'Apply the settings and close the dialog' })
		steps.createEl('li', { text: 'Enter the same settings above and click connect' })

		guideEl.createEl('p', {
			text: 'Version 28 and later has the websocket server built-in.',
			cls: 'setting-item-description'
		})
	}

	// Old appearance tab body removed

	private displayAboutTab(containerEl: HTMLElement): void {
		// About Header
		const aboutHeader = containerEl.createDiv('tp-about-header')
		const aboutLogo = aboutHeader.createDiv('tp-about-logo')
		setIcon(aboutLogo, 'teleprompter-plus')  // the Teleprompter Plus brand mark (ribbon icon)
		aboutHeader.createDiv({ text: 'Teleprompter Plus', cls: 'tp-about-name' })  // Proper noun - keep title case
		aboutHeader.createDiv({ text: `Version ${this.plugin.manifest.version}`, cls: 'tp-about-version' })  // read from manifest so it never drifts

		// Links row
		const linksRow = aboutHeader.createDiv('tp-about-links')

		const docsLink = linksRow.createEl('a', { cls: 'tp-about-link', href: '#' })
		const docsIcon = docsLink.createDiv()
		setIcon(docsIcon, 'book-open')
		docsLink.createSpan({ text: 'Docs' })
		docsLink.addEventListener('click', (e) => {
			e.preventDefault()
			window.open('https://github.com/JuracyAmerico/obsidian-teleprompter-plus#readme')
		})

		const issuesLink = linksRow.createEl('a', { cls: 'tp-about-link', href: '#' })
		const issuesIcon = issuesLink.createDiv()
		setIcon(issuesIcon, 'message-circle')
		issuesLink.createSpan({ text: 'Support' })
		issuesLink.addEventListener('click', (e) => {
			e.preventDefault()
			window.open('https://github.com/JuracyAmerico/obsidian-teleprompter-plus/issues')
		})

		// The What's New dialog's "Don't show on updates" points here to turn it back on
		new Setting(containerEl)
			.setName("Show what's new after updates")
			.setDesc('Open the release notes dialog the first time a new version runs.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.showReleaseNotes)
				.onChange(async (value) => {
					this.plugin.settings.showReleaseNotes = value
					await this.plugin.saveSettings()
				})
			)

		// Features Section
		const featuresSection = containerEl.createDiv('tp-section-header')
		const featuresIcon = featuresSection.createDiv('tp-section-header-icon')
		setIcon(featuresIcon, 'sparkles')
		featuresSection.createSpan({ text: 'Features', cls: 'tp-section-header-title' })

		const featuresGrid = containerEl.createDiv('tp-health-grid')

		const features = [
			{ icon: 'play', label: 'Auto-scroll', desc: 'Adjustable speed' },
			{ icon: 'palette', label: 'Native icons', desc: 'Lucide + custom set' },
			{ icon: 'maximize', label: 'Fullscreen', desc: 'Persistent toolbar' },
			{ icon: 'map', label: 'Navigation', desc: 'Minimap & sections' },
			{ icon: 'wifi', label: 'External control', desc: 'Remote API' },
			{ icon: 'user-cog', label: 'Profiles', desc: 'Save configurations' },
		]

		features.forEach(feature => {
			const card = featuresGrid.createDiv('tp-health-card')
			const cardIcon = card.createDiv('tp-health-card-icon')
			setIcon(cardIcon, feature.icon)
			card.createDiv({ text: feature.label, cls: 'tp-health-card-value' })
			card.createDiv({ text: feature.desc, cls: 'tp-health-card-label' })
		})

		// Keyboard Shortcuts Section
		const shortcutsSection = containerEl.createDiv('tp-section-header')
		const shortcutsIcon = shortcutsSection.createDiv('tp-section-header-icon')
		setIcon(shortcutsIcon, 'keyboard')
		shortcutsSection.createSpan({ text: 'Shortcuts', cls: 'tp-section-header-title' })

		const shortcutsTable = containerEl.createEl('table', { cls: 'tp-shortcuts-table' })
		const shortcutsHead = shortcutsTable.createEl('thead')
		const headRow = shortcutsHead.createEl('tr')
		headRow.createEl('th', { text: 'Key' })
		headRow.createEl('th', { text: 'Action' })

		const shortcutsBody = shortcutsTable.createEl('tbody')
		const shortcuts = [
			{ key: 'Space', action: 'Toggle play/pause' },
			{ key: '↑ / ↓', action: 'Speed up/down' },
			{ key: '← / →', action: 'Manual scroll' },
			{ key: 'Home', action: 'Reset to top' },
			{ key: 'N', action: 'Toggle navigation' },
			{ key: 'J / K', action: 'Next/prev section' },
			{ key: 'F', action: 'Toggle fullscreen' },
			{ key: 'E', action: 'Toggle eyeline' },
			{ key: 'P', action: 'Cycle speed preset' },
			{ key: 'V', action: 'Toggle voice tracking' },
		]

		shortcuts.forEach(shortcut => {
			const row = shortcutsBody.createEl('tr')
			const keyCell = row.createEl('td')
			keyCell.createEl('span', { text: shortcut.key, cls: 'tp-shortcut-key' })
			row.createEl('td', { text: shortcut.action })
		})

		// Credits Section
		const creditsSection = containerEl.createDiv('tp-section-header')
		const creditsIcon = creditsSection.createDiv('tp-section-header-icon')
		setIcon(creditsIcon, 'heart')
		creditsSection.createSpan({ text: 'Credits', cls: 'tp-section-header-title' })

		const creditsEl = containerEl.createDiv('tp-credits')

		creditsEl.createEl('p', { text: 'Built for the Obsidian community.' })
		creditsEl.createEl('p', { text: 'Built with modern web technologies.' })
	}

	/**
	 * Called when the settings tab is hidden
	 */
	hide(): void {
		// Clean up the status intervals
		if (this.statusInterval) {
			clearInterval(this.statusInterval)
			this.statusInterval = null
		}
		if (this.obsStatusInterval) {
			clearInterval(this.obsStatusInterval)
			this.obsStatusInterval = null
		}
	}

	/**
	 * Update the server status display
	 */
	private updateServerStatus(statusEl: HTMLElement): void {
		const info = this.plugin.getWebSocketInfo()

		statusEl.empty()

		if (info.running) {
			statusEl.createEl('span', {
				text: '● running',
				cls: 'teleprompter-status-running',
			})
			statusEl.createEl('br')
			statusEl.createEl('span', {
				text: `${info.clientCount} client(s) connected`,
				cls: 'teleprompter-status-detail',
			})
			statusEl.createEl('br')
			statusEl.createEl('span', {
				text: `ws://${info.host}:${info.port}`,
				cls: 'teleprompter-status-detail',
			})
		} else {
			statusEl.createEl('span', {
				text: '● stopped',
				cls: 'teleprompter-status-stopped',
			})
		}
	}
}
