<script lang="ts" module>
  // Declare require for Electron/Node environment (module-level for ambient declaration)
  declare function require(_name: string): unknown

  // Module interfaces for type casting
  interface PathModule {
    join: (..._args: string[]) => string
  }

  interface PowerSaveBlocker {
    start: (_type: string) => number
    stop: (_id: number) => void
    isStarted: (_id: number) => boolean
  }

  interface ElectronModule {
    remote?: { powerSaveBlocker?: PowerSaveBlocker }
    powerSaveBlocker?: PowerSaveBlocker
  }
</script>

<script lang="ts">
  import type { App as ObsidianApp, TFile } from 'obsidian'
  import { MarkdownView, Notice, Platform, setIcon, sanitizeHTMLToDom } from 'obsidian'
  import {
    canFloat,
    clampSeeThrough,
    centeredOnPrompter,
    connectedDisplays,
    electronWindowOf,
    findPrompterDisplay,
    floatingPlacement,
    FloatingWindowController,
    MAX_SEE_THROUGH_PERCENT,
    MIN_SEE_THROUGH_PERCENT,
    DEFAULT_FLOATING_BOUNDS,
    placementAfterPrompterLost,
    type FloatRequest,
  } from './floating/floating-window'
  import { resolveControlIcon, resolveToggleIcon, toggleIcon } from './icon-vocabulary'
  import { CONTROL_ICONS } from './action-icons'
  import { solidifySvg } from './solid-icon'
  import { onMount, tick, untrack } from 'svelte'
  import { alignWords, makeAnchor, mapWordIndex, resolveAnchor, sourceLineOfWord } from './passage-anchor'
  import { lineTable, positionAtY, renderedWords, scrollTopForWord, wordAtPoint, wordAtViewportOffset, yAtPosition, type LineTable } from './passage-dom'
  import { followShare, REFERENCE_FRAME_MS } from './voice/follow-easing'
  import { rememberPosition } from './position-memory'
  import { isScriptFile, isTextScript } from './script-files'
  import { markStageCues, stripObsidianComments, stripStageCues } from './parser/stage-cues'
  import { paneToScroll, type NotePane } from './note-pane'
  import { calloutBlockquote } from './parser/callout'
  import { currentSection, findSection, holdAfterJump, scrollTopForHeading, sectionAtReadingLine, sectionRef, type JumpHold, type SectionRef } from './sections'
  import { bulletsBySection, toggleAllBullets, type OutlineItem } from './section-bullets'
  import { wakeHoldAction } from './wake-hold'
  import { PAGE_TURN_SHARE, hotkeyAction } from './pedal-keys'
  import { shortcutRows } from './shortcuts-list'
  import { LISTENED_COMMAND_EVENTS, SCRIPT_HOTKEY_ACTIONS, dispatchCommand, ownsScript, runIntent, type AppearancePatch, type CommandHandlers, type CommandView, type Direction } from './commands'
  import { AutoScroller, Countdown, clampSpeed, countWords, countdownPress, isAtScriptEnd, maxScrollOf, scrollFraction, shouldCountDown, speedLimits, stepSection, stepSpeed, wordsRemaining as wordsAhead } from './playback'
  import { Marked } from 'marked'
  import { VOICE_TRACKING_PRESETS, type VoiceOption, type VoiceTrackingPacePreset } from './settings'
  import type { VoiceReadingMove, VoiceTrackingService } from './voice'
  import { applyPresetLive } from './voice/preset-apply'
  import { appendCappedLine, VOICE_TRACE_FILE, VOICE_TRACE_PREVIOUS_FILE, type TraceFs } from './voice/trace-file'
  import { isVoiceEngaged, nextVoiceUiState, voiceFailureText } from './voice/voice-ui-state'
  import { resolveReadAloudLanguage, resolveVoiceLanguage } from './voice/voice-language'
  import { showsMobileInterface } from './platform/device'
  import { ScreenHold } from './platform/screen-hold'
  import { phoneLog } from './platform/phone-log'
  import { DESKTOP_ONLY_TOOLBAR_CONTROLS, PHONE_MORE_CONTROLS, forPhone, phoneBarControls } from './platform/mobile-surface'
  import { engineSignature } from './tts/elevenlabs-request'
  import { createRateMemory } from './tts/rate-memory'
  import { TTSService } from './tts'
  import { parseCorrections } from './voice/corrections'
  import type { VoiceCommand } from './voice/voice-commands'
  import { heardInScript, wordsOf } from './voice/practice-words'
  import type { TTSState, TTSPlaybackState, TTSVoice } from './tts'
  import { resolveCitations, loadBibliography } from './parser/citation-resolver'
  import { extractBibPath, extractTargetTime, splitSentences, stripRawLatexCommands, stripFencedDivs, stripBareUrls } from './parser/text-cleaner'
  import { pauseCueMs, endsSentence } from './tts/pauses'
  import { isDeliveryCue, isOnlyCues, parseDeliveryWords, performsDeliveryCues } from './parser/delivery-cues'
  import { READING_STYLES, READING_STYLE_LABELS } from './tts/reading-style'
  import { clearPaint, followSentences, paintRange, placesIn, rangeOf, type SentencePlace } from './tts/sentence-place'
  import type { ReadingPhase, ReadingStyle } from './tts/reading-style'
  import { SpeechClock, computePaceState, formatClock, resolveTarget, type ClockSnapshot, type PaceStatus, type TargetSource } from './timing/speech-timer'
  import { removeYAMLFrontmatter, createHeadingLineMapper, type HeadingLineMapper } from './parser/heading-source-map'
  import { assignSectionTargets, parseSectionTargets, stripHeadingTargets } from './parser/section-targets'
  import { TakeTracker, loggableTakes, planFit, readingFrame, scriptEndCard, speedForPlan, takeCard, voiceReachedScriptEnd, type FitPlan, type SectionEnd, type TakeCard, type TakeFrame, type TakeResult, type TakeSection } from './takes'
  import { densityOfLines, formatWordsPerMinute, speedToWordsPerMinute, wordsInDistance } from './reading-rate'
  import type { TTSDocument, TTSSection } from './tts/tts-types'
  import hljs from 'highlight.js/lib/core'
  // Import common languages for syntax highlighting
  import javascript from 'highlight.js/lib/languages/javascript'
  import typescript from 'highlight.js/lib/languages/typescript'
  import python from 'highlight.js/lib/languages/python'
  import bash from 'highlight.js/lib/languages/bash'
  import shell from 'highlight.js/lib/languages/shell'
  import json from 'highlight.js/lib/languages/json'
  import markdown from 'highlight.js/lib/languages/markdown'

  // Register languages
  hljs.registerLanguage('javascript', javascript)
  hljs.registerLanguage('typescript', typescript)
  hljs.registerLanguage('python', python)
  hljs.registerLanguage('bash', bash)
  hljs.registerLanguage('shell', shell)
  hljs.registerLanguage('json', json)
  hljs.registerLanguage('markdown', markdown)

  // Each view (main and floating) gets its own Marked instance, renderer and heading counter. With the
  // shared global `marked`, the last view to mount owned the renderer: the other view numbered its headings
  // from that view's counter and filled that view's line map, so its note-pane sync found no source line.
  // Closing the floating window left the main view on a dead view's renderer (2026-11-26, list item #2).
  const md = new Marked()
  const renderer = new md.Renderer()
  let headerCounter = 0 // Counter for generating header IDs

  // Heading ordinal -> 0-based line in `content`. -1 means unresolvable.
  // `headerId` is only an ordinal; it carries no positional information. Anything that
  // needs a source line reads it from here, never by parsing the id.
  // Mapping logic lives in parser/heading-source-map.ts so it can be tested directly.
  let headerSourceLines: number[] = []
  let headingMapper: HeadingLineMapper | null = null
  let lineMapActive = false

  function resetHeadingLineMap(source: string) {
    headerCounter = 0
    headerSourceLines = []
    headingMapper = createHeadingLineMapper(source)
    lineMapActive = true
  }

  // Override heading renderer to add IDs and data attributes
  // New marked.js API uses an object parameter
  renderer.heading = function(token) {
    const { text, depth } = token
    const headerId = `header-${headerCounter++}`
    if (lineMapActive && headingMapper) headerSourceLines.push(headingMapper.resolve(token.raw))
    const level = depth // depth is 1, 2, 3, etc.
    return `<h${level} id="${headerId}" data-header-id="${headerId}">${text}</h${level}>\n`
  }

  // Override code block renderer to use highlight.js
  renderer.code = function({ text, lang }) {
    if (lang && hljs.getLanguage(lang)) {
      try {
        const highlighted = hljs.highlight(text, { language: lang }).value
        return `<pre><code class="hljs language-${lang}">${highlighted}</code></pre>\n`
      } catch (err) {
        console.error('Syntax highlighting error:', err)
      }
    }
    // Return unhighlighted if language not found
    return `<pre><code>${text}</code></pre>\n`
  }

  // Obsidian callouts: full markdown bodies, folded titles kept, and the "Hide callouts on the
  // prompter" switch (parser/callout.ts). Read at render time; the render effect re-runs on a change.
  let hideCalloutsInRender = false
  renderer.blockquote = calloutBlockquote(md, () => hideCalloutsInRender)

  // Configure this view's own Marked instance with its renderer
  md.setOptions({
    renderer: renderer,
    breaks: true, // Convert \n to <br>
    gfm: true // Enable GitHub Flavored Markdown
  })

  import type TeleprompterPlusPlugin from './main'
  import { expandToReveal, followScrollTop, mayFollow, progressLine, visibleActiveId } from './nav-follow'

  let { app, plugin, ownerDocument, ownerWindow }: {
    app: ObsidianApp,
    plugin: TeleprompterPlusPlugin,
    ownerDocument: Document,
    ownerWindow: Window
  } = $props()

  // Use owner document/window for popout window support
  // NOTE: Props are captured BEFORE element is in popout DOM, so for event listeners
  // we must get document/window from the actual mounted element at runtime.
  // These are fallbacks for early initialization before element is mounted.
  const activeDoc = ownerDocument
  const activeWin = ownerWindow

  // Helper functions to get actual document/window from mounted element
  // These return the correct document even in popout windows
  function getActualDocument(): Document {
    return teleprompterContainer?.ownerDocument || document
  }

  function getActualWindow(): Window {
    return teleprompterContainer?.ownerDocument?.defaultView || window
  }

  // ==========================================================================
  // BroadcastChannel for syncing state between main and popout windows
  // ==========================================================================
  const stateChannel = new BroadcastChannel('teleprompter-state-sync')
  let isReceivingBroadcast = $state(false) // Prevent echo loops (must be $state for reactivity)

  interface SyncState {
    isPlaying?: boolean
    speed?: number
    fontSize?: number
    showEyeline?: boolean
    eyelinePosition?: number
    showNavigation?: boolean
    autoPauseOnEdit?: boolean
    textColor?: string
    backgroundColor?: string
    lineHeight?: number
    letterSpacing?: number
    opacity?: number
    textAlignment?: string
    scrollPosition?: number
    countdownSeconds?: number
    isPinned?: boolean
    isKeepAwake?: boolean
    flipHorizontal?: boolean
    flipVertical?: boolean
    viewMode?: string
    progressIndicatorStyle?: string
    fontFamily?: string
    paddingTop?: number
    paddingRight?: number
    paddingBottom?: number
    paddingLeft?: number
    showMinimap?: boolean
    isFullScreen?: boolean
    focusMode?: boolean
    ttsPlaybackState?: TTSPlaybackState
    ttsCurrentSentence?: number
    ttsTotalSentences?: number
    ttsRate?: number
    ttsVoice?: string
    ttsLoop?: boolean
    ttsStyle?: ReadingStyle
    ttsPhase?: ReadingPhase
    // Why read-aloud stopped; '' once it reads again
    ttsError?: string
    // Rehearsal clock: the anchor, not the ticks (see broadcastClockState).
    sessionState?: 'idle' | 'running' | 'paused' | 'finished'
    clockSnapshot?: ClockSnapshot
    targetSeconds?: number | null
    targetSource?: TargetSource
    voiceTrackingActive?: boolean
    // The take that just ended, shown on both windows; null once reading moves on
    takeCard?: TakeCard | null
  }

  function broadcastState(partialState: SyncState) {
    if (isReceivingBroadcast) return // Don't echo back
    stateChannel.postMessage({ type: 'state-update', data: partialState })
  }

  // Image file extensions
  const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'ico', 'tiff', 'tif'])

  /**
   * Check if a filename has an image extension
   */
  function isImageFile(filename: string): boolean {
    const ext = filename.split('.').pop()?.toLowerCase() || ''
    return IMAGE_EXTENSIONS.has(ext)
  }

  /**
   * Diagram types that should be replaced with placeholders
   * These are code blocks that render as diagrams in Obsidian but would show as raw code in teleprompter
   */
  const DIAGRAM_LANGUAGES = new Set(['mermaid', 'plantuml', 'graphviz', 'dot', 'ditaa', 'tikz'])

  /**
   * Extract the diagram type from mermaid content (flowchart, sequence, etc.)
   */
  function getMermaidDiagramType(content: string): string {
    const firstLine = content.trim().split('\n')[0].toLowerCase()

    const typeMap: Record<string, string> = {
      'flowchart': 'Flowchart',
      'graph': 'Graph',
      'sequencediagram': 'Sequence Diagram',
      'sequence': 'Sequence Diagram',
      'classDiagram': 'Class Diagram',
      'class': 'Class Diagram',
      'statediagram': 'State Diagram',
      'state': 'State Diagram',
      'erdiagram': 'ER Diagram',
      'er': 'ER Diagram',
      'journey': 'User Journey',
      'gantt': 'Gantt Chart',
      'pie': 'Pie Chart',
      'quadrantchart': 'Quadrant Chart',
      'requirementdiagram': 'Requirement Diagram',
      'gitgraph': 'Git Graph',
      'mindmap': 'Mind Map',
      'timeline': 'Timeline',
      'zenuml': 'ZenUML Diagram',
      'sankey': 'Sankey Diagram',
      'xy': 'XY Chart',
      'block': 'Block Diagram',
    }

    for (const [key, label] of Object.entries(typeMap)) {
      if (firstLine.startsWith(key.toLowerCase())) {
        return label
      }
    }

    return 'Diagram'
  }

  /**
   * Replace diagram code blocks (mermaid, plantuml, etc.) with readable placeholders
   * This keeps the teleprompter clean while indicating a diagram exists
   */
  function replaceDiagramBlocks(text: string): string {
    // Pattern matches: ```mermaid ... ``` or ```plantuml ... ``` etc.
    const codeBlockPattern = /```(\w+)\n([\s\S]*?)```/g

    return text.replace(codeBlockPattern, (match, language: string, content: string) => {
      const lang = language.toLowerCase()

      if (!DIAGRAM_LANGUAGES.has(lang)) {
        return match // Keep non-diagram code blocks as-is
      }

      // Get specific diagram type for mermaid
      let diagramType = language.charAt(0).toUpperCase() + language.slice(1)
      if (lang === 'mermaid') {
        diagramType = getMermaidDiagramType(content)
      }

      // Return a styled placeholder
      return `<div class="diagram-placeholder"><span class="diagram-type">${diagramType}</span></div>`
    })
  }

  /**
   * Resolve relative image paths in standard markdown images to Obsidian vault resource URLs.
   * Converts ![alt](images/foo.png) to ![alt](app://...) so images render in the teleprompter.
   */
  function resolveImagePaths(text: string, sourcePath: string): string {
    // Match standard markdown images: ![alt](path)
    return text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt: string, imgPath: string) => {
      // Skip absolute URLs (http/https/data URIs)
      if (/^(https?:|data:)/.test(imgPath)) return _match

      // Resolve relative path against the document's directory
      const dir = sourcePath.substring(0, sourcePath.lastIndexOf('/'))
      const fullPath = dir ? `${dir}/${imgPath}` : imgPath

      // Look up the file in the vault
      const file = app.vault.getAbstractFileByPath(fullPath)
      if (file && 'extension' in file) {
        const resourcePath = app.vault.getResourcePath(file as TFile)
        return `![${alt}](${resourcePath})`
      }

      // Try metadataCache lookup as fallback
      const linkedFile = app.metadataCache.getFirstLinkpathDest(imgPath, sourcePath)
      if (linkedFile && isImageFile(linkedFile.name)) {
        const resourcePath = app.vault.getResourcePath(linkedFile)
        return `![${alt}](${resourcePath})`
      }

      return _match
    })
  }

  /**
   * Convert Obsidian wiki-link embeds to rendered content
   * Handles: ![[image.png]], ![[note]], ![[note|heading]]
   * - Images: converts to standard markdown/HTML
   * - Notes: embeds the note content inline
   */
  function convertObsidianWikiLinks(text: string, sourcePath: string, processedPaths: Set<string> = new Set()): string {
    // Pattern matches: ![[filename]] or ![[filename|modifier]]
    const wikiLinkPattern = /!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g

    return text.replace(wikiLinkPattern, (match, filename: string, modifier: string | undefined) => {
      try {
        // Clean up filename (remove any leading/trailing whitespace)
        const cleanFilename = filename.trim()

        // Try to find the file in the vault
        const file = app.metadataCache.getFirstLinkpathDest(cleanFilename, sourcePath)

        if (!file) {
          // File not found - return original text so user sees what's missing
          console.warn(`[WikiLink] File not found: ${cleanFilename}`)
          return match
        }

        // Check if this is an image file
        if (isImageFile(file.name)) {
          // Handle as image
          const resourcePath = app.vault.getResourcePath(file)

          // Parse modifier - could be size (number), dimensions (500x300), or alt text
          let alt = cleanFilename
          let sizeAttr = ''

          if (modifier) {
            const trimmedModifier = modifier.trim()
            // Check if it's a size specification (number or NxN)
            if (/^\d+$/.test(trimmedModifier)) {
              // Single number = width
              sizeAttr = ` style="width: ${trimmedModifier}px; height: auto;"`
              alt = cleanFilename
            } else if (/^\d+[xX×]\d+$/i.test(trimmedModifier)) {
              // Dimensions like 500x300
              const [width, height] = trimmedModifier.split(/[xX×]/)
              sizeAttr = ` style="width: ${width}px; height: ${height}px;"`
              alt = cleanFilename
            } else {
              // Treat as alt text
              alt = trimmedModifier
            }
          }

          // Return HTML img tag
          if (sizeAttr) {
            return `<img src="${resourcePath}" alt="${alt}"${sizeAttr} />`
          }
          return `![${alt}](${resourcePath})`
        }

        // Handle as embedded note (markdown file)
        // Check for circular references
        if (processedPaths.has(file.path)) {
          console.warn(`[WikiLink] Circular reference detected: ${file.path}`)
          return `<blockquote class="embed-error">Circular embed: ${cleanFilename}</blockquote>`
        }

        // Read the note content synchronously from cache
        const cache = app.metadataCache.getFileCache(file)
        // Note: cachedRead requires async, this synchronous check is a placeholder
        const _hasCache = Boolean(app.metadataCache.getFileCache(file))
        void _hasCache // Mark as used

        // Use the cached content if available (stored in file metadata)
        // For now, we'll use a placeholder approach that works synchronously
        // We need to get the content from the leaf's editor or cache

        // Get content from vault cache (synchronous)
        let embeddedContent = ''

        // Note: vault.adapter is an internal Obsidian API, we access it carefully
        const _adapter = app.vault.adapter

        // For embedded notes, we'll read synchronously if possible
        // Otherwise show a placeholder
        try {
          // Check if file exists via metadata cache
          const fileCache = app.metadataCache.getFileCache(file)
          if (fileCache) {
            // File exists in cache
          }

          // Since we can't read files synchronously in Obsidian without blocking,
          // we'll embed a reference that shows the note title
          // The full embed would require async processing during content update

          // For now, show embedded note as a styled blockquote
          const noteName = file.basename
          const heading = modifier ? `#${modifier}` : ''

          return `\n\n<div class="embedded-note" data-note-path="${file.path}"><div class="embedded-note-title">${noteName}${heading ? ` › ${modifier}` : ''}</div><div class="embedded-note-content"><!-- Embedded content loaded --></div></div>\n\n`
        } catch (readErr) {
          console.error(`[WikiLink] Error reading embedded note: ${cleanFilename}`, readErr)
          return `<blockquote class="embed-error">Could not embed: ${cleanFilename}</blockquote>`
        }
      } catch (err) {
        console.error(`[WikiLink] Error converting: ${match}`, err)
        return match
      }
    })
  }

  /**
   * Process embedded notes asynchronously
   * Called after initial render to load embedded note content
   */
  async function processEmbeddedNotes(sourcePath: string, processedPaths: Set<string> = new Set()): Promise<void> {
    if (!contentArea) return

    const embeds = contentArea.querySelectorAll('.embedded-note[data-note-path]')

    for (const embed of embeds) {
      const notePath = embed.getAttribute('data-note-path')
      if (!notePath) continue

      // Check for circular references
      if (processedPaths.has(notePath)) {
        const contentDiv = embed.querySelector('.embedded-note-content')
        if (contentDiv) {
          contentDiv.replaceChildren(sanitizeHTMLToDom('<p class="embed-error">Circular reference</p>'))
        }
        continue
      }

      const newProcessedPaths = new Set(processedPaths)
      newProcessedPaths.add(notePath)

      try {
        const file = app.vault.getAbstractFileByPath(notePath)
        // An embedded PDF, audio or video keeps its title only: its bytes are not text (ISC-211).
        if (file && 'extension' in file && isTextScript((file as TFile).extension)) {
          const noteContent = await app.vault.cachedRead(file as TFile)

          // Strip YAML frontmatter from embedded content
          const contentWithoutYaml = noteContent.replace(/^---\n[\s\S]*?\n---\n?/, '')

          // Process wiki-links in embedded content (with circular reference tracking)
          const processedContent = convertObsidianWikiLinks(contentWithoutYaml, notePath, newProcessedPaths)

          // Strip HTML comments and Pandoc raw blocks
          const cleanContent = stripObsidianComments(processedContent)
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/```\{=[a-z]+\}\r?\n[\s\S]*?\r?\n```/g, '')

          // Render markdown
          const renderedContent = md.parse(cleanContent) as string

          const contentDiv = embed.querySelector('.embedded-note-content')
          if (contentDiv) {
            contentDiv.replaceChildren(sanitizeHTMLToDom(renderedContent))
          }

          // Recursively process any nested embeds
          await processEmbeddedNotes(notePath, newProcessedPaths)
        }
      } catch (err) {
        console.error(`[WikiLink] Error loading embedded note: ${notePath}`, err)
        const contentDiv = embed.querySelector('.embedded-note-content')
        if (contentDiv) {
          contentDiv.replaceChildren(sanitizeHTMLToDom('<p class="embed-error">Failed to load</p>'))
        }
      }
    }
  }

  let content = $state('# Welcome to Teleprompter Plus!\n\nOpen a note in Obsidian to see it here!')
  let renderedHTML = $state('') // Rendered markdown HTML
  let isPlaying = $state(false)
  // Get plugin settings (plugin is now passed as a prop for reliable access)
  const settings = plugin?.settings || {}
  const debugMode = settings.debugMode || false

  // Reactive trigger for toolbar layout changes
  // Incrementing this forces orderedControls to re-compute
  let toolbarLayoutVersion = $state(0)

  // Listen for toolbar settings changes from Settings UI
  $effect(() => {
    const handleToolbarChange = () => {
      toolbarLayoutVersion++
      debugLog('[Teleprompter] Toolbar layout changed, refreshing controls')
    }

    activeDoc.addEventListener('teleprompter:toolbar-changed', handleToolbarChange)

    // Listen for auto-pause setting changes from Settings UI
    function handleAutoPauseChange(event: Event) {
      const customEvent = event as CustomEvent
      if (customEvent.detail?.enabled !== undefined) {
        autoPauseOnEdit = customEvent.detail.enabled
        debugLog(`[AutoPause] Setting changed from Settings UI: ${autoPauseOnEdit ? 'ENABLED' : 'DISABLED'}`)
      }
    }
    document.addEventListener('teleprompter:auto-pause-changed', handleAutoPauseChange)

    // Timing settings are seeded once at init like every other setting, so without this the
    // default target and the large clock would only take effect after reopening the view.
    function handleTimingChange() {
      largeTimeDisplay = plugin?.settings?.largeTimeDisplay ?? false
      showTimeOverlay = plugin?.settings?.showTimeOverlay !== false
      applyResolvedTarget()
      debugLog('[Time] Timing settings changed from Settings UI')
    }
    document.addEventListener('teleprompter:timing-changed', handleTimingChange)

    return () => {
      activeDoc.removeEventListener('teleprompter:toolbar-changed', handleToolbarChange)
      document.removeEventListener('teleprompter:auto-pause-changed', handleAutoPauseChange)
      document.removeEventListener('teleprompter:timing-changed', handleTimingChange)
    }
  })

  // Helper function to check if a toolbar control is visible
  function isControlVisible(controlId: string): boolean {
    const hidden = plugin?.settings?.toolbarLayout?.hidden || []
    return !hidden.includes(controlId)
  }


  // Toolbar control definitions - maps IDs to their type for rendering
  type ToolbarControlType = 'icon-button' | 'text-button' | 'popup-slider' | 'popup-multi' | 'popup-list' | 'color-picker' | 'info-display'

  // Redesigned toolbar zones (see docs/toolbar.md). Visible controls are grouped
  // into scannable zones separated by thin dividers; `readout` is the timer's own
  // right-aligned status zone, never a button zone.
  type ToolbarZone = 'playback' | 'display' | 'view' | 'capture' | 'system' | 'readout'

  // Human-readable zone labels for the More menu's uppercase sub-labels.
  const TOOLBAR_ZONE_LABELS: Record<ToolbarZone, string> = {
    playback: 'Playback',
    display: 'Display / type',
    view: 'View',
    capture: 'Capture',
    system: 'System',
    readout: 'Readout',
  }

  // Order in which zones render on the main bar and in the More menu.
  const TOOLBAR_ZONE_ORDER: ToolbarZone[] = ['playback', 'display', 'view', 'capture', 'system', 'readout']

  interface ToolbarControlDef {
    id: string
    type: ToolbarControlType
    name: string
    // Which grouped zone this control belongs to on the redesigned bar.
    zone: ToolbarZone
    // When true, this control collapses into the "More" overflow menu by default.
    // Overridden when the user explicitly places the control in `toolbarLayout.primary`.
    defaultMore?: boolean
  }

  const TOOLBAR_CONTROL_DEFS: ToolbarControlDef[] = [
    // Playback zone - the hero (play-pause) lives here, first.
    { id: 'play-pause', type: 'icon-button', name: 'Play/pause', zone: 'playback' },
    { id: 'speed', type: 'popup-slider', name: 'Speed', zone: 'playback' },
    { id: 'countdown', type: 'popup-slider', name: 'Countdown', zone: 'playback' },
    { id: 'reset', type: 'icon-button', name: 'Reset', zone: 'playback' },
    // Display / type zone
    { id: 'font-size', type: 'popup-slider', name: 'Font size', zone: 'display' },
    { id: 'line-height', type: 'popup-slider', name: 'Line height', zone: 'display' },
    { id: 'letter-spacing', type: 'popup-slider', name: 'Letter spacing', zone: 'display' },
    { id: 'font-family', type: 'popup-list', name: 'Font family', zone: 'display' },
    { id: 'opacity', type: 'popup-slider', name: 'Opacity', zone: 'display' },
    { id: 'padding', type: 'popup-multi', name: 'Padding', zone: 'display' },
    { id: 'text-color', type: 'color-picker', name: 'Text color', zone: 'display' },
    { id: 'bg-color', type: 'color-picker', name: 'Background color', zone: 'display' },
    { id: 'alignment', type: 'icon-button', name: 'Text alignment', zone: 'display', defaultMore: true },
    // View zone
    { id: 'fullscreen', type: 'icon-button', name: 'Fullscreen', zone: 'view' },
    { id: 'flip-h', type: 'icon-button', name: 'Flip horizontal', zone: 'view' },
    { id: 'flip-v', type: 'icon-button', name: 'Flip vertical', zone: 'view' },
    { id: 'eyeline', type: 'icon-button', name: 'Eyeline', zone: 'view' },
    { id: 'focus-mode', type: 'icon-button', name: 'Focus mode', zone: 'view' },
    { id: 'minimap', type: 'icon-button', name: 'Minimap', zone: 'view', defaultMore: true },
    { id: 'navigation', type: 'icon-button', name: 'Navigation', zone: 'view', defaultMore: true },
    { id: 'progress-indicator', type: 'icon-button', name: 'Progress indicator', zone: 'view', defaultMore: true },
    // Capture zone
    { id: 'voice-tracking', type: 'icon-button', name: 'Voice tracking', zone: 'capture' },
    { id: 'tts', type: 'icon-button', name: 'Text-to-speech', zone: 'capture' },
    // System zone (low-frequency utilities, collapse into More by default)
    { id: 'auto-pause', type: 'icon-button', name: 'Auto-Pause', zone: 'system', defaultMore: true },
    { id: 'keep-awake', type: 'icon-button', name: 'Keep awake', zone: 'system', defaultMore: true },
    { id: 'pin', type: 'icon-button', name: 'Pin note', zone: 'system', defaultMore: true },
    { id: 'detach', type: 'icon-button', name: 'Open in Window', zone: 'system', defaultMore: true },
    { id: 'float', type: 'icon-button', name: 'Float over other apps', zone: 'system', defaultMore: true },
    { id: 'quick-presets', type: 'popup-list', name: 'Quick presets', zone: 'system' },
    // Readout zone - the timer is a status readout, not a button.
    { id: 'time-display', type: 'info-display', name: 'Time display', zone: 'readout' },
  ]

  // Build ordered list of visible toolbar controls from settings
  // Note: Reads fresh from plugin.settings to get latest changes
  function getOrderedToolbarControls(_version: number): ToolbarControlDef[] {
    // Read fresh settings from plugin (not cached)
    const currentSettings = plugin?.settings?.toolbarLayout || {}
    const primary = currentSettings.primary || []
    const secondary = currentSettings.secondary || []
    const hidden = currentSettings.hidden || []

    const ordered: ToolbarControlDef[] = []
    const addedIds = new Set<string>()

    // First add controls in primary order
    for (const id of primary) {
      if (hidden.includes(id)) continue
      const def = TOOLBAR_CONTROL_DEFS.find(d => d.id === id)
      if (def && !addedIds.has(id)) {
        ordered.push(def)
        addedIds.add(id)
      }
    }

    // Then add secondary controls
    for (const id of secondary) {
      if (hidden.includes(id)) continue
      const def = TOOLBAR_CONTROL_DEFS.find(d => d.id === id)
      if (def && !addedIds.has(id)) {
        ordered.push(def)
        addedIds.add(id)
      }
    }

    // Finally add any remaining enabled controls not yet added
    for (const def of TOOLBAR_CONTROL_DEFS) {
      if (hidden.includes(def.id)) continue
      if (!addedIds.has(def.id)) {
        ordered.push(def)
      }
    }

    // The phone layout drops controls that open desktop windows or need a helper process
    const shown = showsMobileInterface()
      ? ordered.filter(def => phoneBarControls(plugin?.settings?.phoneToolbarHidden).includes(def.id) || PHONE_MORE_CONTROLS.includes(def.id))
      : forPhone(ordered, def => def.id, DESKTOP_ONLY_TOOLBAR_CONTROLS, false)
    // A device with no way to hold the screen on gets no button that pretends to
    return screenHold.supported ? shown : shown.filter(def => def.id !== 'keep-awake')
  }

  // Get the ordered controls (reactive - re-computes when toolbarLayoutVersion changes)
  const orderedControls = $derived(getOrderedToolbarControls(toolbarLayoutVersion))

  // Toolbar density + zone-label visibility, read fresh from plugin settings.
  // Depend on toolbarLayoutVersion so they update live when the Settings UI
  // dispatches teleprompter:toolbar-changed (which bumps the version).
  const toolbarDensity = $derived.by(() => {
    void toolbarLayoutVersion
    return plugin?.settings?.toolbarDensity === 'comfortable' ? 'comfortable' : 'compact'
  })
  const showZoneLabels = $derived.by(() => {
    void toolbarLayoutVersion
    return plugin?.settings?.toolbarShowZoneLabels === true
  })
  // Icon style (native Lucide vs custom tp-*). Used to {#key} the toolbar so switching it re-creates
  // the buttons and re-runs use:setIconAction live (the action's string param doesn't otherwise
  // change when only the style flips).
  const iconStyle = $derived.by(() => {
    void toolbarLayoutVersion
    return plugin?.settings?.iconStyle === 'custom' ? 'custom' : 'native'
  })

  // ── Zone reconciliation (redesigned toolbar) ──────────────────────────────
  // The visible/ordered list above already honors the user's show/hide choices and
  // their reorder WITHIN a zone (toolbarLayout). Here we decide WHERE each already-
  // visible control renders: on the main bar (grouped by zone) or in the ⋯ More
  // overflow menu.
  //
  // ORDERING CONTRACT (changed by the redesign): the bar is grouped by the fixed
  // TOOLBAR_ZONE_ORDER first, and the user's `toolbarLayout` order is honored only
  // *within* each zone. So a cross-zone reorder (e.g. dragging a View control ahead
  // of a Playback control) no longer moves it across the zone boundary — zone order
  // wins. This is intentional (zones are the whole point of the redesign); it is a
  // deliberate change from the prior flat single-row render.

  // A control collapses into More only when it is flagged defaultMore AND the
  // user did not explicitly pin it to the primary (main-bar) layout. The readout
  // (time-display) is never eligible for More — it owns its own bar zone.
  // Controls that open their OWN panel (color pickers, sliders, the presets list) must NOT live in
  // the ⋯ More menu: the menu is an overflow-clipped scroll container (max-height + overflow-y:auto),
  // so a nested panel gets cut off and cramped (the "color picker looks broken / presets don't work"
  // reports). They stay on the bar where their popup floats freely. The More menu hosts one-click
  // toggles only. This OVERRIDES a saved layout that had collapsed them, so existing users are fixed
  // without re-applying anything.
  const PANEL_CONTROL_TYPES = new Set<ToolbarControlType>(['popup-slider', 'popup-multi', 'popup-list', 'color-picker'])

  function isMoreControl(def: ToolbarControlDef): boolean {
    if (def.zone === 'readout') return false
    if (showsMobileInterface()) return PHONE_MORE_CONTROLS.includes(def.id)
    if (PANEL_CONTROL_TYPES.has(def.type)) return false
    if (!def.defaultMore) return false
    const primary = plugin?.settings?.toolbarLayout?.primary || []
    return !primary.includes(def.id)
  }

  // Controls that stay on the main bar, in their original (user) order.
  const mainBarControls = $derived(
    orderedControls.filter((def) => !isMoreControl(def))
  )

  // Controls collapsed into the ⋯ More menu, in their original (user) order.
  const moreControls = $derived(
    orderedControls.filter((def) => isMoreControl(def))
  )

  // The readout control (timer), pulled out so it can render right-aligned in its
  // own zone after the flex spacer. Undefined when the user hid time-display.
  const readoutControl = $derived(
    mainBarControls.find((def) => def.zone === 'readout')
  )

  // The clock rides on the button bar while the bar has room for it, and drops to its own row when a
  // narrow window squeezes the bar (it used to be clipped off the right edge there). A whole row for
  // two items cost the script a line on a normal window (toolbar review, 2026-11-26).
  let controlsEl: HTMLElement | null = $state(null)
  let readoutSpacerEl: HTMLElement | null = $state(null)
  let readoutInBar = $state(true)
  /** Bar width at which the clock last left it, plus the clock's width: the width it needs to come back. */
  let readoutReturnWidth = 0

  function fitReadout(): void {
    if (!controlsEl || !readoutSpacerEl) return
    const barWidth = controlsEl.clientWidth
    if (readoutInBar) {
      // The spacer is the bar's free space; at its minimum the bar is full and the clock would clip.
      const free = readoutSpacerEl.getBoundingClientRect().width
      const clock = controlsEl.querySelector<HTMLElement>('.tp-readout-zone')
      if (free <= 6 && clock) {
        readoutReturnWidth = barWidth + clock.getBoundingClientRect().width + 16
        readoutInBar = false
      }
    } else if (readoutReturnWidth > 0 && barWidth >= readoutReturnWidth) {
      readoutInBar = true
    }
  }

  $effect(() => {
    const bar = controlsEl
    if (!bar) return
    const Observer = bar.ownerDocument.defaultView?.ResizeObserver
    if (!Observer) return
    const observer = new Observer(() => fitReadout())
    observer.observe(bar)
    return () => observer.disconnect()
  })

  // Button controls grouped by zone for the main bar, in canonical zone order,
  // skipping the readout zone (rendered separately) and any empty zone (so a
  // divider only ever sits between two non-empty zones).
  const mainBarZones = $derived(
    TOOLBAR_ZONE_ORDER
      .filter((zone) => zone !== 'readout')
      .map((zone) => ({
        zone,
        label: TOOLBAR_ZONE_LABELS[zone],
        controls: mainBarControls.filter((def) => def.zone === zone),
      }))
      .filter((group) => group.controls.length > 0)
  )

  // More-menu controls grouped by zone, in canonical zone order, empty zones
  // omitted — each group gets a small uppercase sub-label in the popover.
  const moreMenuGroups = $derived(
    TOOLBAR_ZONE_ORDER
      .map((zone) => ({
        zone,
        label: TOOLBAR_ZONE_LABELS[zone],
        controls: moreControls.filter((def) => def.zone === zone),
      }))
      .filter((group) => group.controls.length > 0)
  )

  // Helper function for conditional logging
  function debugLog(...args: unknown[]) {
    if (debugMode) {
      console.debug(...args)
    }
  }

  // The validator allows a default up to 100, so it is held inside the same range as every other change.
  let speed = $state(clampSpeed(settings.defaultScrollSpeed || 2, speedLimits(settings)))

  // Speed presets for quick selection
  const SPEED_PRESETS = [0.5, 1, 1.5, 2, 3, 5] as const
  let currentPresetIndex = $state(SPEED_PRESETS.indexOf(2)) // Default to 2x
  let fontSize = $state(24) // Font size in pixels
  let contentArea: HTMLElement | undefined = $state()
  // On a phone the panel would take half the width, so it starts closed there (More opens it)
  let showNavigation = $state(!showsMobileInterface() && settings.rememberNavigationState ? (app.loadLocalStorage('teleprompter-navigation-open') === 'true') : false)
  let headerElements = $state<Map<string, HTMLElement>>(new Map())
  let currentFileName = $state('')
  let collapsedHeaders = $state<Set<string>>(new Set())
  // ISC-249: the bullets of each section, and the sections whose bullets are shown
  let sectionBullets = $state.raw<Map<string, string[]>>(new Map())
  let openBullets = $state<Set<string>>(new Set())
  let openBulletsPath: string | null = null
  let navigationWidth = $state(settings.defaultNavigationWidth || 250) // Default width in pixels
  let isResizing = $state(false)
  let yamlLineOffset = $state(0) // Track how many lines the YAML took
  let currentHeaderIndex = $state(0) // Track current header for next/previous navigation
  let countdownSeconds = $state(0) // Countdown delay before auto-scrolling (0 = disabled)
  let isCountingDown = $state(false) // Whether countdown is active
  let currentCountdown = $state(0) // Current countdown value
  let hasUsedCountdown = $state(false) // Track if countdown was already used (reset only on document change or explicit reset)
  // The section at the eyeline, as an index into headers(); -1 when there are none. An index, not a
  // title: repeated titles (STAR "Situation" under every answer) all matched the first one.
  let currentVisibleIndex = $state(-1)
  // Holds a jumped-to section that the end (or the top) of the script kept off the eyeline (sections.ts).
  let jumpHold: JumpHold | null = null
  let isDraggingIndicator = $state(false) // Whether eyeline indicator is being dragged
  let eyelinePosition = $state(50) // Eyeline position as percentage of content area height (default 50% - middle)
  let showEyeline = $state(true) // Whether eyeline indicator is visible
  let eyelinePixelTop = $state(0) // Calculated pixel position for fixed positioning
  let isProgrammaticJump = $state(false) // Flag to prevent scroll handler from overriding navigation index
  let isPinned = $state(false) // Whether the current note is pinned (prevents auto-update)
  // Floating window: this view is the floating one / a floating window exists somewhere
  const floatSupported = canFloat({ isDesktopApp: Platform.isDesktopApp, isLinux: Platform.isLinux })
  let isFloating = $state(false)
  let floatingLocked = $state(false)
  let floatingOnPrompter = $state(false)
  let floatingHasPrompter = $state(false)
  let floatingSeeThrough = $state(clampSeeThrough(plugin?.settings?.floatingSeeThrough ?? 85))
  let floatingPrompterSeeThrough = $state(clampSeeThrough(plugin?.settings?.floatingPrompterSeeThrough ?? 100))
  let floatingHideFromShare = $state(plugin?.settings?.floatingHideFromShare === true)
  let floatingVoiceError = $state<string | null>(null)
  let floatingSessionActive = $state(false)
  let floatingSessionLocked = $state(false)
  let floatingController: FloatingWindowController | null = null
  let floatingBoundsTimer: { win: Window; id: number } | null = null
  let pinnedNotePath = $state<string | null>(null) // Path of the pinned note
  let isKeepAwake = $state(false) // Whether screen sleep prevention is active
  let wakeHoldIsAutomatic = false // Started by reading, so it ends with reading; a button press owns it
  let refreshAfterReadAloud = false // The note was edited while read-aloud was walking the old text
  let notePositionTimer: ReturnType<typeof setTimeout> | null = null
  let placeAfterRender: (() => void) | null = null // A remembered position waiting for its note to render
  let lastSyncedHeaderId: string | null = null // The section scroll sync last moved the editor to
  // Electron on the desktop, the browser wake lock on the phone
  const screenHold = new ScreenHold()
  let isFullScreen = $state(false) // Whether full-screen mode is active (hides controls)
  let showControlsTemporarily = $state(false) // Show controls temporarily when holding key
  let lineHeight = $state(1.8) // Line height multiplier (1.0 - 3.0)
  let paddingVertical = $state(20) // Vertical padding in pixels (0 - 100)
  let paddingHorizontal = $state(40) // Horizontal padding in pixels (0 - 200)
  let paddingTop = $state(20) // Top padding in pixels (0 - 200)
  let paddingRight = $state(40) // Right padding in pixels (0 - 200)
  let paddingBottom = $state(20) // Bottom padding in pixels (0 - 200)
  let paddingLeft = $state(40) // Left padding in pixels (0 - 200)
  let textColor = $state('#e0e0e0') // Text color (default: light gray)
  let backgroundColor = $state('#1e1e1e') // Background color (default: dark gray)
  let fontFamily = $state('inherit') // Font family (default: inherit from Obsidian)
  let flipHorizontal = $state(false) // Horizontal flip (mirror mode for teleprompter)
  let flipVertical = $state(false) // Vertical flip (upside-down display)
  let textAlignment = $state<'left' | 'center' | 'right' | 'rtl'>('left') // Text alignment
  let scrollSyncEnabled = $state(false) // Scroll synchronization (teleprompter → editor)
  let showMinimap = $state(false) // Show minimap (document overview)
  let minimapElement: HTMLElement | undefined = $state() // Reference to minimap element
  let scrollPosition = $state(0) // Track scroll position for minimap viewport indicator
  let scrollPercentage = $state(0) // Scroll percentage (0-100) for progress display
  // Per-note scroll position preservation (stores scrollTop per file path)
  let stageCueDisplay = $state<'hide' | 'dim' | 'show'>(settings.stageCueDisplay ?? 'hide')
  // Callouts (a Markup legend, reference notes) can stay out of the read script.
  let hideCallouts = $state(settings.hideCallouts === true)
  let lastRenderedHideCallouts = settings.hideCallouts === true
  let currentNotePath = $state<string | null>(null) // Track current note path for scroll position saving
  // Focus mode state
  let focusMode = $state(false) // Dim text outside eyeline area
  let focusModeOpacity = $state(0.3) // Opacity for dimmed text (0.1-0.5)
  let focusModeRange = $state(3) // Lines above/below eyeline to keep bright

  // Progress indicator style: 'progress-bar' | 'scrollbar' | 'none'
  // - progress-bar: Simple horizontal progress bar with percentage and time
  // - scrollbar: Minimal vertical scrollbar with viewport and section markers
  // - none: No progress indicator (just use Jump to Section panel)
  let progressIndicatorStyle = $state<'progress-bar' | 'scrollbar' | 'none'>(settings.progressIndicatorStyle || 'progress-bar')

  // View mode: 'rendered' (Markdown HTML) | 'plain' (raw text)
  let viewMode = $state<'rendered' | 'plain'>('rendered')

  // Focus state for keyboard shortcuts
  let isTeleprompterFocused = $state(false) // Whether teleprompter pane has focus (keyboard shortcuts only work when focused)
  let teleprompterContainer: HTMLElement | undefined = $state() // Reference to main container for focus management

  // Auto-pause on edit - pauses teleprompter when user clicks on editor
  let autoPauseOnEdit = $state(settings.autoPauseOnEdit !== false) // Default: enabled

  // Time estimation state
  let elapsedSeconds = $state(0) // Elapsed time since playback started
  let startTimestamp: number | null = null // Timestamp when playback started
  let estimatedRemainingMinutes = $state(0) // Estimated minutes remaining
  let totalWordCount = $state(0) // Total word count in document
  let wordsRemaining = $state(0) // Words remaining from current position
  let showTimeEstimation = $state(settings.showTimeEstimation ?? true) // Show time estimation
  let showElapsedTime = $state(settings.showElapsedTime ?? true) // Show elapsed time
  let speakingPaceWPM = $state(settings.speakingPaceWPM || 150) // Words per minute
  let timeDisplayMode = $state<'elapsed' | 'remaining'>('elapsed') // Toggle between elapsed/remaining display
  let timeDisplayStyle = $state<'compact' | 'full'>(settings.timeDisplayStyle ?? 'compact') // Display style

  // ===== Rehearsal clock (target duration) =====
  // A rehearsal is its own session, NOT a value derived from isPlaying/voiceTrackingActive.
  // Those flags lie for this purpose: starting voice tracking sets isPlaying=false, TTS does the
  // same, and switching the voice pace preset stops and restarts tracking (~100ms with
  // voiceTrackingActive=false) — a derived clock would reset itself mid-rehearsal.
  type SessionState = 'idle' | 'running' | 'paused' | 'finished'
  const rehearsalClock = new SpeechClock()
  // Takes (./takes): one read of a section, or of the whole script, against its target. Timed on
  // the rehearsal clock, so they share its pauses; reset whenever the clock or the position resets.
  const takeTracker = new TakeTracker()
  let takeCardShown = $state<TakeCard | null>(null)
  let sessionState = $state<SessionState>('idle')
  let targetSeconds = $state<number | null>(null)          // resolved: override > frontmatter > default
  let targetSource = $state<TargetSource>('none')
  let targetOverrideSeconds = $state<number | null>(null)  // set from the toolbar, cleared on note change
  let noteTargetValue = $state<string | null>(null)        // raw frontmatter value for the prompted note
  let paceStatus = $state<PaceStatus>('unknown')
  let remainingSeconds = $state(0)
  let isTimeWarning = $state(false)                        // inside the end-of-target warning band
  let isOvertime = $state(false)
  let showTargetPopup = $state(false)
  let largeTimeDisplay = $state(settings.largeTimeDisplay ?? false)
  let showTimeOverlay = $state(settings.showTimeOverlay !== false) // on by default when a target exists
  // Voice diagnostics: writes the script, every recognizer result and every matcher decision to
  // <configDir>/plugins/teleprompter-plus/voice-trace.jsonl. Off unless the reader turns on
  // Settings → Voice tracking → Write a voice trace; read on every line, so the switch acts at once.
  const voiceTraceEnabled = () => settings.voiceTrace === true
  const viewId = Math.random().toString(36).slice(2, 7)
  let scriptProgress = $state(0)                           // 0..1, voice word index when available
  let progressValid = $state(false)
  let progressEpoch = 0                                    // bumped by jumps/resyncs: position is stale
  let rehearsalStartWordIndex = 0                          // practising one section starts progress there
  let progressHighWater = 0                                // progress never walks backwards within an epoch
  let progressSettleUntil = 0                              // wall-clock ms; verdict suppressed until then

  // Transparency state
  let backgroundOpacity = $state(100) // Background opacity (0-100)
  let enableBackgroundTransparency = $state(false) // Enable background transparency

  // Voice tracking state
  let voiceTrackingActive = $state(false) // Whether voice tracking is currently active
  let voiceTrackingStatus = $state<'off' | 'initializing' | 'listening' | 'error'>('off') // Current status
  let lastRecognizedText = $state('') // Last recognized speech text
  let voicePaused = $state(false) // "Prompter, pause": the microphone is on, the place stays put
  let voiceTrackingService: VoiceTrackingService | null = null // Voice tracking service instance
  let voiceDownloadProgress = $state(0) // Model download progress (0-100)

  // TTS (Text-to-Speech) state
  let ttsService: TTSService | null = null
  let ttsPlaybackState = $state<TTSPlaybackState>('idle')
  let ttsCurrentSentence = $state(0)
  let ttsTotalSentences = $state(0)
  // Maps each TTS sentence index to the DOM element it came from
  let ttsSentenceElements: HTMLElement[] = []
  /** Where each sentence sits in its element; null lights up the whole element (ISC-248). */
  let ttsSentencePlaces: Array<SentencePlace | null> = []
  let ttsActiveRange: Range | null = null
  // What is being read, and from which note: a save during the reading renders the page again (ISC-250)
  let ttsSpokenSentences: string[] = []
  let ttsSpokenPath: string | null = null
  let ttsRate = $state(1.0)
  let showTTSControls = $state(false)
  let ttsInitialized = $state(false)
  let ttsInitializedEngine = '' // Track which engine was initialized
  let ttsVoices = $state<TTSVoice[]>([])
  let ttsCurrentVoice = $state(settings.ttsVoice || '')
  let ttsLoop = $state(false) // Read the current sentence again and again
  let ttsStyle = $state<ReadingStyle>(settings.ttsReadingStyle ?? 'off')
  let ttsPhase = $state<ReadingPhase>('speaking') // Speaking, being prepared, or waiting for the reader
  let ttsError = $state('') // Why read-aloud stopped, shown on the badge of every view
  let ttsErrorNotice: Notice | null = null

  // Citation resolution cache for visual rendering (must be $state for render effect reactivity)
  let cachedBibEntries = $state<Map<string, { key: string; authors: string[]; year: string; isInstitutional: boolean }> | null>(null)
  let cachedBibPath = $state('')
  let lastRenderedContent = $state('')

  // Read the rehearsal target from the prompted note's frontmatter.
  // Its own effect on purpose: the target must not depend on the TTS citation setting below,
  // and it must follow the PROMPTED note (a pinned note keeps its own target).
  $effect(() => {
    content // re-run when the prompted note changes
    const sourceFile = currentSourceFile()
    // A PDF has no frontmatter to read, and its bytes are not text (ISC-211).
    if (!sourceFile || !isTextScript(sourceFile.extension)) {
      noteTargetValue = null
      applyResolvedTarget()
      return
    }
    void app.vault.read(sourceFile).then(raw => {
      noteTargetValue = extractTargetTime(raw)
      applyResolvedTarget()
      debugLog('[Time] Target from note:', noteTargetValue, '→', targetSeconds, `(${targetSource})`)
    })
  })

  // Load bibliography file for citation resolution (visual + TTS)
  $effect(() => {
    if (!settings.ttsResolveCitations || !content) return

    // Read raw file to extract bib path from frontmatter (content has YAML already stripped).
    // Must be the prompted note — a pinned note's bibliography is declared in its own frontmatter.
    const activeFile = currentSourceFile()
    if (!activeFile || !isTextScript(activeFile.extension)) return

    void app.vault.read(activeFile).then(rawFileContent => {
      const frontmatterBib = extractBibPath(rawFileContent)
      const rawBibPath = frontmatterBib || settings.ttsBibPath
      if (!rawBibPath) {
        cachedBibEntries = null
        cachedBibPath = ''
        return
      }

      // Resolve relative bib path against the document's directory
      let bibPath = rawBibPath
      if (!rawBibPath.includes('/')) {
        const dir = activeFile.path.substring(0, activeFile.path.lastIndexOf('/'))
        bibPath = dir ? `${dir}/${rawBibPath}` : rawBibPath
      }

      // Skip if already loaded for this bib file
      if (bibPath === cachedBibPath && cachedBibEntries) return

      // Load bib file from vault
      const bibFile = app.vault.getAbstractFileByPath(bibPath)
      if (bibFile && 'extension' in bibFile) {
        void app.vault.read(bibFile as TFile).then(bibData => {
          cachedBibEntries = loadBibliography(bibData, bibPath)
          cachedBibPath = bibPath
          // Force re-render by clearing last content cache
          lastRenderedContent = ''
        })
      }
    })
  })

  // Update voice tracking config when settings change (real-time)
  $effect(() => {
    if (voiceTrackingService) {
      voiceTrackingService.updateConfig({
        maxJumpDistance: settings.voiceTrackingMaxJumpDistance ?? 4,
        minJumpDistance: settings.voiceTrackingMinJumpDistance ?? 4,
        updateFrequencyMs: settings.voiceTrackingUpdateFrequencyMs ?? 500,
        animationBaseMs: settings.voiceTrackingAnimationBaseMs ?? 400,
        animationPerWordMs: settings.voiceTrackingAnimationPerWordMs ?? 60,
        pauseDetection: settings.voiceTrackingPauseDetection ?? true,
        pauseThresholdMs: settings.voiceTrackingPauseThresholdMs ?? 1200,
        scrollPosition: settings.voiceTrackingScrollPosition ?? 20,
        readTrail: settings.voiceTrackingReadTrail ?? 8,
        smoothness: (settings.voiceTrackingSmoothness ?? 16) / 100,
        highlightLead: settings.voiceTrackingHighlightLead ?? 0,
        showWordHighlight: settings.voiceTrackingShowWordHighlight ?? false,
        commands: settings.voiceCommands,
        corrections: parseCorrections(settings.voiceCorrections)
      })
    }
  })

  // Button refs for controls that need dynamic icon updates
  let btnPlay: HTMLButtonElement | undefined = $state()
  let btnTTS: HTMLButtonElement | undefined = $state()
  let btnProgressIndicator: HTMLButtonElement | undefined = $state()
  let btnAlignment: HTMLButtonElement | undefined = $state()

  // Popup slider states
  let showSpeedSlider = $state(false)
  let showVoiceSettings = $state(false)  // The microphone's panel: switches and pace
  const readVoiceOptions = () => ({
    voiceTrackingShowWordHighlight: settings.voiceTrackingShowWordHighlight,
    voiceCommands: settings.voiceCommands,
    practiceWords: settings.practiceWords,
  })
  let voiceOptions = $state(readVoiceOptions())
  const VOICE_OPTION_LABELS: ReadonlyArray<[VoiceOption, string]> = [
    ['voiceTrackingShowWordHighlight', 'Highlight the current word'],
    ['voiceCommands', 'Voice commands'],
    ['practiceWords', 'Collect words to practise'],
  ]
  let showCountdownSlider = $state(false)
  let showShortcutsList = $state(false) // The keyboard button's list of shortcuts (ISC-185)
  let showFontSizeSlider = $state(false)
  let showLineHeightSlider = $state(false)
  let showLetterSpacingSlider = $state(false)
  let showOpacitySlider = $state(false)
  let showPaddingSliders = $state(false)
  let showFontFamilyList = $state(false)
  let showTextColorPicker = $state(false)
  let showBgColorPicker = $state(false)
  let showQuickPresetsMenu = $state(false)
  let showMoreMenu = $state(false)  // ⋯ More overflow popover
  // The Appearance panel holds the display zone's controls on desktop: set once, not while rehearsing
  // (toolbar review, 2026-11-26). Their own popups open inside it.
  let showAppearance = $state(false)

  // Additional style states
  let letterSpacing = $state(0) // Letter spacing in pixels
  let opacity = $state(100) // Opacity percentage (0-100)

  // Color picker state (for both text and background)
  let activeColorType = $state<'text' | 'bg' | null>(null) // Which color picker is active
  let pickerHue = $state(0) // Hue 0-360
  let pickerSaturation = $state(100) // Saturation 0-100
  let pickerBrightness = $state(50) // Brightness 0-100
  let pickerAlpha = $state(100) // Alpha 0-100

  // Function to calculate eyeline position in pixels
  function calculateEyelinePixelPosition() {
    if (!contentArea) return
    const rect = contentArea.getBoundingClientRect()
    eyelinePixelTop = rect.top + (rect.height * eyelinePosition / 100)
  }

  // Recalculate whenever eyelinePosition changes
  $effect(() => {
    eyelinePosition // Track this dependency
    calculateEyelinePixelPosition()
  })

  // Recalculate eyeline when contentArea becomes available (timing fix)
  $effect(() => {
    if (contentArea) {
      // Use requestAnimationFrame to ensure layout is complete
      getActualWindow().requestAnimationFrame(() => {
        calculateEyelinePixelPosition()
      })
    }
  })

  // Log font size changes and ensure DOM updates
  $effect(() => {
    debugLog(`[Font] CSS variable should now be: ${fontSize}px`)
    // Force the markdown-content div to update its CSS variable
    if (contentArea) {
      const markdownContent = contentArea.querySelector('.markdown-content')
      if (markdownContent instanceof HTMLElement) {
        markdownContent.style.setProperty('--base-font-size', `${fontSize}px`)
        debugLog(`[Font] Applied to .markdown-content element`)
      }
    }
  })

  // Log line height changes and ensure DOM updates
  $effect(() => {
    debugLog(`[LineHeight] CSS variable should now be: ${lineHeight}`)
    // Force the markdown-content div to update its CSS variable
    if (contentArea) {
      const markdownContent = contentArea.querySelector('.markdown-content')
      if (markdownContent instanceof HTMLElement) {
        markdownContent.style.setProperty('--line-height', `${lineHeight}`)
        debugLog(`[LineHeight] Applied to .markdown-content element: ${lineHeight}`)
      }
    }
  })

  // Log padding changes and ensure DOM updates
  $effect(() => {
    debugLog(`[Padding] CSS variables should now be: vertical=${paddingVertical}px, horizontal=${paddingHorizontal}px`)
    // Force the markdown-content div to update its CSS variables
    if (contentArea) {
      const markdownContent = contentArea.querySelector('.markdown-content')
      if (markdownContent instanceof HTMLElement) {
        markdownContent.style.setProperty('--padding-vertical', `${paddingVertical}px`)
        markdownContent.style.setProperty('--padding-horizontal', `${paddingHorizontal}px`)
        debugLog(`[Padding] Applied to .markdown-content element: V=${paddingVertical}px, H=${paddingHorizontal}px`)
      }
    }
  })

  // Update play button icon when state changes. These two buttons are set imperatively (not via
  // use:setIconAction), so they must ALSO go through resolveIcon — otherwise play/TTS would render
  // the custom tp-* glyph even in native mode while every neighbour is Lucide. `void iconStyle`
  // makes the effect re-run when the Icon-style setting flips, live.
  $effect(() => {
    void iconStyle
    if (btnPlay) {
      const iconName = isPlaying ? 'tp-pause' : isCountingDown ? 'x' : 'tp-play'
      while (btnPlay.firstChild) btnPlay.removeChild(btnPlay.firstChild)
      setIcon(btnPlay, resolveIcon(iconName))
    }
  })

  // Update TTS button icon when playback state changes (same resolver routing as play above).
  $effect(() => {
    void iconStyle
    if (btnTTS) {
      const iconName = ttsPlaybackState === 'playing' ? 'tp-tts-playing' : ttsPlaybackState === 'paused' ? 'tp-tts-paused' : 'tp-tts'
      while (btnTTS.firstChild) btnTTS.removeChild(btnTTS.firstChild)
      setIcon(btnTTS, resolveIcon(iconName))
    }
  })

  // Log color changes and ensure DOM updates
  $effect(() => {
    debugLog(`[Color] CSS variables should now be: text=${textColor}, background=${backgroundColor}`)
    // Force the content-area to update its colors
    if (contentArea) {
      // Apply transparency if enabled
      if (enableBackgroundTransparency) {
        // Parse RGB from hex color
        const r = parseInt(backgroundColor.slice(1, 3), 16)
        const g = parseInt(backgroundColor.slice(3, 5), 16)
        const b = parseInt(backgroundColor.slice(5, 7), 16)
        const alpha = backgroundOpacity / 100
        const rgbaColor = `rgba(${r}, ${g}, ${b}, ${alpha})`
        contentArea.style.setProperty('background-color', rgbaColor)
        debugLog(`[Color] Applied transparency: ${rgbaColor} (opacity: ${backgroundOpacity}%)`)
      } else {
        contentArea.style.setProperty('background-color', backgroundColor)
      }
      contentArea.style.setProperty('color', textColor)
      debugLog(`[Color] Applied to .content-area element: text=${textColor}, bg=${backgroundColor}`)
    }
  })

  // Log font family changes and ensure DOM updates
  $effect(() => {
    debugLog(`[Font] Font family should now be: ${fontFamily}`)
    // Force the markdown-content to update its font
    if (contentArea) {
      const markdownContent = contentArea.querySelector('.markdown-content')
      if (markdownContent instanceof HTMLElement) {
        markdownContent.style.setProperty('font-family', fontFamily)
        debugLog(`[Font] Applied to .markdown-content element: ${fontFamily}`)
      }
    }
  })

  // Apply flip transforms to content area
  $effect(() => {
    debugLog(`[Flip] Transforms should now be: H=${flipHorizontal}, V=${flipVertical}`)
    if (contentArea) {
      const transforms = []
      if (flipHorizontal) transforms.push('scaleX(-1)')
      if (flipVertical) transforms.push('scaleY(-1)')

      const transformValue = transforms.length > 0 ? transforms.join(' ') : 'none'
      contentArea.style.setProperty('transform', transformValue)
      debugLog(`[Flip] Applied transform to content-area: ${transformValue}`)
    }
  })

  // Load saved navigation width using Obsidian's localStorage API
  const savedWidth = app.loadLocalStorage('teleprompter-nav-width')
  if (savedWidth) navigationWidth = parseInt(savedWidth)

  // Load saved eyeline position and visibility
  const savedEyelinePos = app.loadLocalStorage('teleprompter-eyeline-position')
  if (savedEyelinePos) {
    const parsed = parseFloat(savedEyelinePos)
    // Clamp to reasonable range (5-95%) so eyeline is always visible and draggable
    eyelinePosition = Math.max(5, Math.min(95, parsed))
  }

  const savedEyelineVisible = app.loadLocalStorage('teleprompter-eyeline-visible')
  // Check for migration flag - reset eyeline if bad position was saved
  const needsReset = app.loadLocalStorage('teleprompter-eyeline-reset-v1') !== 'done'
  if (needsReset && savedEyelinePos && parseFloat(savedEyelinePos) >= 95) {
    // One-time reset: position was at extreme, reset to defaults
    eyelinePosition = 50 // Middle
    showEyeline = true
    app.saveLocalStorage('teleprompter-eyeline-position', '50')
    app.saveLocalStorage('teleprompter-eyeline-visible', 'true')
    app.saveLocalStorage('teleprompter-eyeline-reset-v1', 'done')
  } else if (savedEyelineVisible !== null) {
    showEyeline = savedEyelineVisible === 'true'
  } else {
    // Default to true if not set
    showEyeline = true
  }

  // Save navigation width whenever it changes
  $effect(() => {
    app.saveLocalStorage('teleprompter-nav-width', navigationWidth.toString())
  })

  // Save eyeline position whenever it changes
  $effect(() => {
    app.saveLocalStorage('teleprompter-eyeline-position', eyelinePosition.toString())
  })

  // Save eyeline visibility whenever it changes
  $effect(() => {
    app.saveLocalStorage('teleprompter-eyeline-visible', showEyeline.toString())
  })

  // One always-on 1Hz tick. It deliberately reads state INSIDE the callback and tracks no
  // dependencies: an effect that re-subscribed on play/pause would tear down and rebuild the
  // interval each time, resetting the tick phase so the displayed second stalls or skips.
  $effect(() => {
    const clockWindow = getActualWindow()
    const interval = clockWindow.setInterval(() => {
      if (sessionState === 'running') {
        elapsedSeconds = rehearsalClock.elapsedSeconds
        sampleProgress()
        updatePaceState()

        // Word-based estimate stays for scripts with no target.
        wordsRemaining = calculateWordsRemaining()
        estimatedRemainingMinutes = calculateTimeRemaining()

        debugLog('[Time] Elapsed:', elapsedSeconds, 's | target:', targetSeconds, '| pace:', paceStatus, '| progress:', scriptProgress.toFixed(3))
      }
    }, 1000)

    return () => clockWindow.clearInterval(interval)
  })

  // ===== Rehearsal session =====

  /** The clock was stopped by auto-pause on edit while voice or read-aloud kept going (ISC-149). */
  let pausedForEdit = false

  /** The reading went on after an edit click: count stage time again (ISC-149). */
  function resumeAfterEditPause(): void {
    if (!pausedForEdit) return
    pausedForEdit = false
    if (sessionState === 'paused') startSession()
  }

  /** Begin (or resume) counting stage time. Called from every path that starts speaking. */
  function startSession(): void {
    pausedForEdit = false
    if (sessionState === 'running') return
    if (sessionState === 'idle' || sessionState === 'finished') {
      rehearsalClock.start()
      progressHighWater = 0
      // The clock starts again from zero: a take timed on the old clock cannot go on.
      takeTracker.discard()
    } else {
      rehearsalClock.resume()
    }
    sessionState = 'running'
    elapsedSeconds = rehearsalClock.elapsedSeconds
    updatePaceState()
    broadcastClockState()
    // Every play start (button, countdown end, remote, auto-start) passes here; OBS recording sync listens for it
    window.dispatchEvent(new CustomEvent('teleprompter:play-started'))
  }

  /** Stop counting but keep the time — pause, blur, manual scrub, voice/TTS stop. */
  function pauseSession(): void {
    if (sessionState !== 'running') { pausedForEdit = false; return }
    rehearsalClock.pause()
    sessionState = 'paused'
    elapsedSeconds = rehearsalClock.elapsedSeconds
    broadcastClockState()
  }

  /**
   * The script scrolled to its end: freeze the clock on the final time. The next play from
   * further up starts a fresh rehearsal (startSession treats 'finished' like 'idle').
   */
  function finishSession(): void {
    pausedForEdit = false
    if (sessionState === 'idle' || sessionState === 'finished') return
    sampleProgress()
    rehearsalClock.pause()
    sessionState = 'finished'
    elapsedSeconds = rehearsalClock.elapsedSeconds
    wordsRemaining = calculateWordsRemaining()
    estimatedRemainingMinutes = calculateTimeRemaining()
    updatePaceState()
    broadcastClockState()
  }

  /** Back to zero — reset to top, or loading a different note. */
  function resetSession(): void {
    rehearsalClock.reset()
    sessionState = 'idle'
    elapsedSeconds = 0
    scriptProgress = 0
    progressHighWater = 0
    progressValid = false
    paceStatus = 'unknown'
    updatePaceState()
    broadcastClockState()
    takeTracker.discard()
    showTake(null)
  }

  /**
   * Position moved discontinuously (section jump, resync, reset). The matcher index can now be
   * anywhere, including backwards, so the ahead/behind verdict is suppressed until speech has
   * had a few seconds to re-anchor — showing a confident wrong verdict mid-sentence is worse
   * than showing none.
   */
  function bumpProgressEpoch(): void {
    // Whatever take was open is not a read of one section any more, and its card is out of date.
    takeTracker.discard()
    showTake(null)
    progressEpoch++
    progressHighWater = 0
    progressValid = false
    progressSettleUntil = Date.now() + 4000
  }

  /**
   * Sample how far through the script we are.
   *
   * Voice tracking is POLLED here rather than driven by onWordMatch: that callback only fires
   * when the scroll target changes line (voice-tracking-service.ts:1037), so it is silent while
   * speaking words on the current line and stops entirely for the final screenful once scroll
   * saturates — exactly when the remaining number matters most. Index and total must come from
   * the same source: getTotalWords() counts DOM tokens, totalWordCount counts markdown words.
   */
  function sampleProgress(): void {
    let sampled: number | null = null

    if (ownsVoice() && voiceTrackingActive && voiceTrackingService) {
      const total = voiceTrackingService.getTotalWords()
      // Measured over the stretch actually being rehearsed: from the section he started at to
      // the end of the script.
      const remainingWords = total - rehearsalStartWordIndex
      if (remainingWords > 0) {
        const spoken = voiceTrackingService.getCurrentWordIndex() - rehearsalStartWordIndex
        sampled = spoken / remainingWords
      }
    } else if (contentArea) {
      const scrollable = contentArea.scrollHeight - contentArea.clientHeight
      if (scrollable > 0) sampled = contentArea.scrollTop / scrollable
    }

    if (sampled === null || !Number.isFinite(sampled)) {
      progressValid = false
      return
    }

    // Monotone within an epoch: a brief backward match must not make the verdict flip.
    progressHighWater = Math.max(progressHighWater, Math.min(1, Math.max(0, sampled)))
    scriptProgress = progressHighWater
    progressValid = Date.now() >= progressSettleUntil
  }

  /** Toolbar override beats the note, the note beats the global default. */
  function applyResolvedTarget(): void {
    const resolved = resolveTarget(targetOverrideSeconds, noteTargetValue, settings.defaultTargetSeconds ?? null)
    targetSeconds = resolved.targetSeconds
    targetSource = resolved.source
    updatePaceState()
    broadcastClockState()
  }

  /**
   * Picking a section IS starting that section's rehearsal: the clock goes back to the full
   * target and progress is measured from the chosen heading, not from the top of the note.
   * Without this, practising section 4 of 6 would start at "60% done" against a clock already
   * part-spent — neither number would mean anything.
   */
  function setRehearsalStart(wordIndex: number): void {
    rehearsalStartWordIndex = Math.max(0, wordIndex)
    resetSession()
    debugLog('[Time] Rehearsal restarts at word', rehearsalStartWordIndex, '— clock back to', targetSeconds)
  }

  function toggleTargetPopup(): void {
    showTargetPopup = !showTargetPopup
  }

  /**
   * Step the target. Steps are adaptive (30s/1min/5min) rather than a slider: a per-second
   * slider is unusable for an hour-long talk.
   */
  function nudgeTarget(deltaSeconds: number): void {
    const base = targetSeconds ?? 0
    setTargetOverride(Math.max(30, base + deltaSeconds))
  }

  /** Set (or clear, with null) the target for this rehearsal without editing the note. */
  function setTargetOverride(seconds: number | null): void {
    targetOverrideSeconds = seconds && seconds > 0 ? Math.round(seconds) : null
    applyResolvedTarget()
  }

  /**
   * Send the clock ANCHOR to the pop-out window, never the ticking value. Both windows share
   * Date.now(), so each ticks locally from the same anchor and they cannot drift apart; a
   * per-second broadcast would also fight the echo guard in handleBroadcastMessage.
   */
  function broadcastClockState(): void {
    broadcastState({
      sessionState,
      clockSnapshot: rehearsalClock.snapshot(),
      targetSeconds,
      targetSource,
    })
  }

  function updatePaceState(): void {
    const state = computePaceState({
      targetSeconds,
      elapsedSeconds,
      progress: scriptProgress,
      progressValid,
      previousStatus: paceStatus,
    })
    paceStatus = state.status
    remainingSeconds = state.remainingSeconds
    isTimeWarning = state.warning
    isOvertime = state.overtime
  }

  // Update words remaining when scrolling
  $effect(() => {
    scrollPosition // Track dependency
    if (contentArea) {
      wordsRemaining = calculateWordsRemaining()
      estimatedRemainingMinutes = calculateTimeRemaining()
    }
  })

  // Render markdown whenever content changes
  $effect(() => {
    // Skip if content hasn't changed (performance optimization). Reading hideCallouts here is
    // what re-renders the script when the switch is flipped in Settings.
    if (content === lastRenderedContent && hideCallouts === lastRenderedHideCallouts && renderedHTML) return
    hideCalloutsInRender = hideCallouts
    lastRenderedHideCallouts = hideCallouts

    try {
      // Reset header counter and the ordinal -> source-line map before parsing.
      // Ordinals resolve against `content`, not against the stripped `processedContent`.
      resetHeadingLineMap(content)

      // Convert Obsidian wiki-link images to standard markdown before parsing.
      // Resolve against the note we are prompting, not whatever is focused in the sidebar —
      // a pinned note's images live in the pinned note's folder.
      const sourcePath = currentSourcePath() || ''
      let processedContent = convertObsidianWikiLinks(content, sourcePath)

      // Section targets ({1:30} at the end of a heading) are for the clock, never shown. Only the
      // braces go, so each heading's raw text stays a prefix of its source line for the line map.
      processedContent = stripHeadingTargets(processedContent)

      // Strip HTML comments (<!-- ... -->) from content
      processedContent = processedContent.replace(/<!--[\s\S]*?-->/g, '')

      // Strip Obsidian comments (%%...%%), which Obsidian's own reading view hides too
      processedContent = stripObsidianComments(processedContent)

      // Strip Pandoc raw blocks ({=openxml}, {=latex}, {=html}, etc.)
      processedContent = processedContent.replace(/```\{=[a-z]+\}\r?\n[\s\S]*?\r?\n```/g, '')

      // Strip raw LaTeX commands like \newpage that have no meaning in a teleprompter
      processedContent = stripRawLatexCommands(processedContent)

      // Strip Pandoc/Quarto fenced-div markers (::: {.column}, :::) — marked renders them literally otherwise
      processedContent = stripFencedDivs(processedContent)

      // Strip bare/auto-linked URLs so they aren't shown huge on screen OR read aloud by TTS
      // (TTS extracts from the rendered DOM, so removing them here fixes both display and speech)
      processedContent = stripBareUrls(processedContent)

      // Strip Pandoc/Quarto attributes ({width=70%}, {#id .class}, {.unnumbered}, etc.)
      // Bounded classes ({0,200}, single-line): this is a render-path duplicate of
      // stripPandocAttributes in text-cleaner.ts — unbounded `[^}]*` is O(n²) ReDoS on a note
      // full of `{`. (Duplication tracked as a follow-up; both copies must stay bounded.)
      processedContent = processedContent.replace(/\{[#.]?[^}\n]{0,200}(?:width|height|fig-|\.unnumbered|\.unlisted)[^}\n]{0,200}\}/g, '')

      // Resolve relative image paths to Obsidian vault resource URLs
      processedContent = resolveImagePaths(processedContent, sourcePath)

      // Replace Mermaid diagram code blocks with readable placeholders
      processedContent = replaceDiagramBlocks(processedContent)

      // Resolve Pandoc citations [@key] -> (Author, Year) if bib data is loaded
      if (settings.ttsResolveCitations && cachedBibEntries) {
        processedContent = resolveCitations(processedContent, cachedBibEntries)
      }

      processedContent = markStageCues(processedContent)

      try {
        // Sanitize before rendering with {@html}: marked preserves raw inline HTML, so a
        // synced/shared note could carry `<img onerror=…>` / `<svg onload=…>` into the DOM.
        // sanitizeHTMLToDom strips handlers/scripts while keeping the safe tags + data-*/class/id
        // attributes the pipeline (images, embeds, callouts) and navigation (data-header-id) rely on
        // — the embedded-note path already depends on that same preservation. Mirrors that path.
        const parsed = md.parse(processedContent) as string
        const sanitizerHost = document.createElement('div')
        sanitizerHost.appendChild(sanitizeHTMLToDom(parsed))
        renderedHTML = sanitizerHost.innerHTML
      } finally {
        // Embedded notes render through the same renderer afterwards; their headings must
        // not append to this note's map. Cleared even if the parse throws.
        lineMapActive = false
      }
      lastRenderedContent = content

      // Update word count when content changes
      updateWordCount()

      // After rendering, update headerElements Map and headersList by querying DOM
      // Use requestAnimationFrame for better performance instead of setTimeout
      getActualWindow().requestAnimationFrame(() => {
        if (contentArea) {
          // Clear existing header elements
          headerElements.clear()

          // Query all headers with data-header-id attribute
          const headers = contentArea.querySelectorAll<HTMLElement>('[data-header-id]')

          // Batch DOM operations for better performance. No class check on HTMLElement here: in a
          // pop-out (the Elgato floating window) the headings belong to that window's realm and
          // fail the main window's class check, which left this map empty and dropped every
          // section jump there (Fable's diagnosis, 2026-11-25, ISC-138: 1 of 25 headings passed).
          const newHeaderElements = new Map()
          headers.forEach((element) => {
            const headerId = element.getAttribute('data-header-id')
            if (headerId) newHeaderElements.set(headerId, element)
          })
          headerElements = newHeaderElements

          // Extract headers list for navigation. The section being read keeps its identity across
          // the rebuild: a heading added above it shifts its index, not its line or title.
          const previousRef = sectionRef(headersList, currentVisibleIndex)
          headersList = extractHeadersFromDOM()
          // Another note starts with its bullets closed; heading ids repeat from note to note
          const bulletsPath = currentSourcePath()
          if (bulletsPath !== openBulletsPath) openBullets = new Set()
          openBulletsPath = bulletsPath
          sectionBullets = bulletsBySection(scriptOutline().map(({ item }) => item))
          currentVisibleIndex = findSection(headersList, previousRef)
          jumpHold = null

          debugLog(`[Markdown] Registered ${headerElements.size} headers in Map, ${headersList.length} in list`)
        }

        // Recalculate eyeline position after content renders
        getActualWindow().requestAnimationFrame(() => {
          // New words on screen: the cached line table points at the old ones (ISC-142).
          passageEpoch++
          calculateEyelinePixelPosition()
          placeAfterRender?.()
          placeAfterRender = null

          // Process embedded notes asynchronously (load their content)
          renderCalloutIcons()
          void Promise.resolve(processEmbeddedNotes(sourcePath, new Set([sourcePath]))).then(() => {
            renderCalloutIcons()
            refindTTSSentences()
          })
        })
      })
    } catch (err) {
      console.error('Markdown rendering error:', err)
      renderedHTML = '<p class="error">Error rendering markdown</p>'
    }
  })

  /**
   * Read any file the teleprompter can show (.md, .qmd, .txt, PDF) as script text. The main view
   * and the floating view both load through here, so they accept the same files: on 2026-11-25 a
   * .qmd showed in the main view and the floating (Elgato) view stayed empty, because the floating
   * view's own loader only took .md.
   */
  async function readScript(file: TFile): Promise<{ content: string; linesRemoved: number }> {
    // An image or any other binary file read as text fills the prompter with its bytes (ISC-211).
    if (!isScriptFile(file)) throw new Error(`Not a script file: ${file.path}`)
    if (file.extension === 'pdf') {
      const pdfText = await extractPDFText(file.path)
      if (pdfText) {
        debugLog(`[PDF] Extracted text from ${file.basename}`)
        return { content: pdfText, linesRemoved: 0 }
      }
      return {
        content: `# ${file.basename}\n\nPDF text extraction requires \`pdftotext\` (poppler).\n\nInstall with: \`brew install poppler\``,
        linesRemoved: 0,
      }
    }
    const result = removeYAMLFrontmatter(await app.vault.read(file))
    return { content: removeReferencesSection(result.content), linesRemoved: result.linesRemoved }
  }

  // Load content from active note
  function loadActiveNote() {
    // If note is pinned, don't auto-update
    if (isPinned) {
      debugLog('[Pin] Note is pinned, skipping auto-update')
      return
    }

    // While a script floats, the main view is its control surface and stays on the floating note.
    // Following a clicked note here reset both clocks and pointed list clicks at the wrong script
    // (list item #3, ISC-148). The main view catches up to the active note when floating closes.
    const floatingNote = !isFloating ? plugin.floatingSession.notePath : null
    if (floatingNote && floatingNote === currentNotePath) {
      debugLog('[Floating] Staying on the floating note:', floatingNote)
      return
    }
    const floatingFile = floatingNote ? app.vault.getAbstractFileByPath(floatingNote) : null
    const activeFile = floatingFile && "extension" in floatingFile ? (floatingFile as TFile) : app.workspace.getActiveFile()
    // An image, audio or other non-script file in the active pane leaves the current script on
    // screen. It used to be read as text: a .jpg filled the prompter with its bytes (ISC-211).
    if (activeFile && !isScriptFile(activeFile)) {
      debugLog(`[Document] Not a script, keeping the current one: ${activeFile.path}`)
      return
    }
    if (activeFile) {
      // Check if this is actually a different file
      const newPath = activeFile.path
      const isSameFile = currentNotePath === newPath

      // Remember where the current note was left BEFORE switching
      if (!isSameFile) saveNotePosition()

      const loadContent = async () => {
        const script = await readScript(activeFile)
        // Coming back to the same note must not lose the reader's place if it was edited meanwhile
        if (isSameFile && activeFile.extension !== 'pdf') {
          await applyContentKeepingPlace(script.content, script.linesRemoved)
          return
        }
        content = script.content
        yamlLineOffset = script.linesRemoved

        currentFileName = activeFile.basename
        currentNotePath = newPath
        plugin.promptedNotePath = newPath

        if (!isSameFile) {
          hasUsedCountdown = false
          // A different script is a different rehearsal: drop the clock, the section scope and
          // any toolbar target override, so the new note's own target applies.
          targetOverrideSeconds = null
          rehearsalStartWordIndex = 0
          resetSession()
          bumpProgressEpoch()
          debugLog('[Document] New document loaded - countdown flag and rehearsal clock reset')
        }

        if (!isSameFile) await restoreNotePosition(newPath)
      }

      void loadContent()
    }
  }

  // Remove YAML frontmatter from content
  /**
   * Extract readable text from a PDF file using pdftotext (poppler).
   * Returns markdown-formatted text, or null if extraction fails.
   */
  async function extractPDFText(filePath: string): Promise<string | null> {
    try {
      const adapter = app.vault.adapter as { basePath?: string }
      if (!adapter.basePath) return null

      const pathMod = require('path') as PathModule
      const fullPath = pathMod.join(adapter.basePath, filePath)

      const cp = require('child_process') as {
        execFileSync: (file: string, args: string[], opts: Record<string, unknown>) => string
      }

      // execFileSync passes args directly to the process — NO shell — so a PDF filename
      // containing shell metacharacters (e.g. `id`.pdf, or a";cmd;"b.pdf) is treated as a
      // literal path and cannot inject commands. Never build this as an execSync string:
      // double-quoting does not stop injection ($()/backticks evaluate, a " closes the quote).
      const text = cp.execFileSync(
        'pdftotext',
        ['-layout', fullPath, '-'],
        { encoding: 'utf-8', timeout: 15000, maxBuffer: 10 * 1024 * 1024 } as Record<string, unknown>
      ) as string

      if (!text || text.trim().length === 0) return null

      // Clean up extracted text for teleprompter display
      const cleaned = text
        // Collapse multiple blank lines to double newline (paragraph breaks)
        .replace(/\n{3,}/g, '\n\n')
        // Remove form feed characters (page breaks)
        .replace(/\f/g, '\n\n---\n\n')
        .trim()

      return cleaned
    } catch {
      // pdftotext not installed or extraction failed
      return null
    }
  }

  /**
   * The note the teleprompter is actually prompting from.
   *
   * NOT the same as `getActiveFile()`. When a note is pinned, or was opened from the Stream
   * Deck, Obsidian's "active file" is whatever the user last clicked in the sidebar — using it
   * resolves image paths, bibliographies and remote-state titles against the wrong document.
   */
  function currentSourcePath(): string | null {
    if (isPinned && pinnedNotePath) return pinnedNotePath
    if (currentNotePath) return currentNotePath
    // Before any note has loaded: an image in the active pane is not the prompted note (ISC-211).
    const active = app.workspace.getActiveFile()
    return active && isScriptFile(active) ? active.path : null
  }

  /** The TFile for `currentSourcePath()`, or null when it is not a vault file. */
  function currentSourceFile(): TFile | null {
    const path = currentSourcePath()
    if (!path) return null
    const file = app.vault.getAbstractFileByPath(path)
    return file && 'extension' in file ? (file as TFile) : null
  }

  // Remove references/bibliography section from end of content
  // Uses indexOf-based search (no regex backtracking risk on large files)
  function removeReferencesSection(text: string): string {
    // Strategy: find the last occurrence of a References heading or ::: {#refs} block
    // and truncate everything from there to the end

    // Check for Pandoc ::: {#refs} block first (most specific)
    const refsBlockIdx = text.lastIndexOf('::: {#refs}')
    if (refsBlockIdx !== -1) {
      // Find the References heading before the block (if any)
      const beforeBlock = text.lastIndexOf('\n#', refsBlockIdx)
      if (beforeBlock !== -1) {
        const headingLine = text.slice(beforeBlock + 1, text.indexOf('\n', beforeBlock + 1))
        if (/^#{1,3}\s*References?\s*$/i.test(headingLine)) {
          return text.slice(0, beforeBlock).trimEnd()
        }
      }
      // No heading found — just cut from the ::: {#refs} block
      // Find the newline before the block
      const lineStart = text.lastIndexOf('\n', refsBlockIdx)
      return text.slice(0, lineStart > 0 ? lineStart : refsBlockIdx).trimEnd()
    }

    // Check for "# References" heading at end of document (without Pandoc block)
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim()
      if (/^#{1,3}\s*References?\s*$/i.test(line)) {
        // Verify content after heading looks like a bibliography
        const refsContent = lines.slice(i + 1).join('\n')
        const bibIndicators = /\(\d{4}[a-z]?\)|doi:|https?:\/\/|ISBN|Retrieved from/i
        if (bibIndicators.test(refsContent)) {
          return lines.slice(0, i).join('\n').trimEnd()
        }
        break // Found heading but not a bibliography — stop searching
      }
      // Stop searching if we hit another heading (references should be last)
      if (/^#{1,3}\s+\S/.test(line) && !/^#{1,3}\s*References?\s*$/i.test(line)) {
        break
      }
    }

    return text
  }

  // Calculate words remaining based on scroll position (never NaN when nothing scrolls)
  function calculateWordsRemaining(): number {
    if (!contentArea || totalWordCount === 0) return totalWordCount
    return wordsAhead(totalWordCount, scrollFraction(contentArea.scrollTop, maxScrollOf(contentArea)))
  }

  // Calculate estimated time remaining in minutes
  function calculateTimeRemaining(): number {
    const remaining = calculateWordsRemaining()
    const minutesRemaining = remaining / speakingPaceWPM
    return minutesRemaining
  }

  // Format elapsed time as MM:SS
  function formatTime(seconds: number): string {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  // Format estimated time as "X:XX" or "XX:XX"
  function formatEstimatedTime(minutes: number): string {
    const mins = Math.floor(minutes)
    const secs = Math.floor((minutes - mins) * 60)
    if (mins < 10) {
      return `${mins}:${secs.toString().padStart(2, '0')}`
    }
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  // Update word count when content changes
  function updateWordCount() {
    totalWordCount = countWords(stripHeadingTargets(content))
    wordsRemaining = totalWordCount
    debugLog('[Time] Total word count:', totalWordCount)
  }

  /**
   * Append one line to voice-trace.jsonl in the plugin folder, capped and rotated
   * (./voice/trace-file.ts). Voice tracking failures are invisible from outside the app; this is
   * how a stalled rehearsal gets traced after the fact. Only called while the reader has turned
   * the trace on.
   */
  function writeVoiceTrace(type: string, data: Record<string, unknown>) {
    try {
      const fs = require('fs') as TraceFs
      const path = require('path') as PathModule
      const adapter = app.vault.adapter as { basePath?: string }
      if (!adapter.basePath) return
      const dir = path.join(adapter.basePath, app.vault.configDir, 'plugins', 'teleprompter-plus')
      // viewId distinguishes concurrent teleprompter views sharing one voice service.
      const line = JSON.stringify({ t: new Date().toISOString(), view: viewId, type, ...data }) + '\n'
      appendCappedLine(fs, path.join(dir, VOICE_TRACE_FILE), path.join(dir, VOICE_TRACE_PREVIOUS_FILE), line)
    } catch {
      /* diagnostics must never break a rehearsal */
    }
  }

  // Extract headers from rendered HTML (after marked.js processing)
  // This state is updated after markdown rendering
  // `line` is the heading's line in the note body: its identity across views (sections.ts).
  type ScriptHeading = { level: number; text: string; id: string; line: number; parentId?: string; hasChildren: boolean }
  let headersList = $state<ScriptHeading[]>([])
  // ISC-134: the section list follows the reading; a hand scroll of the list pauses that for a few seconds
  let navItemsEl = $state<HTMLElement | null>(null)
  let lastNavManualScrollAt = 0
  const navHighlightId = $derived(visibleActiveId(headersList, currentHeaderIndex, collapsedHeaders))
  function markNavManualScroll() { lastNavManualScrollAt = Date.now() }

  // ISC-186: the highlight follows the section the script is in, whatever moved it (phone remote,
  // Stream Deck, keys, scroll). A section inside a collapsed parent could only show the parent, which
  // read as the old section (Américo, 2026-11-27: script at "Names", panel still on "1. Warm-up").
  // When the current section changes, the collapsed parents above it open. Once per section, so
  // collapsing the parent afterwards still works until the reading moves on.
  let revealedKey = ''
  function revealActiveSection() {
    const next = expandToReveal(headersList, currentHeaderIndex, collapsedHeaders)
    if (next !== collapsedHeaders) collapsedHeaders = new Set(next)
  }
  $effect(() => {
    const active = headersList[currentHeaderIndex]
    if (!active) return
    const key = `${active.id}|${active.line}|${active.text}`
    if (key === revealedKey) return
    revealedKey = key
    untrack(revealActiveSection)
  })
  $effect(() => {
    const id = navHighlightId
    const list = navItemsEl
    if (!id || !list || !showNavigation) return
    if (!mayFollow(Date.now(), lastNavManualScrollAt)) return
    const item = list.querySelector<HTMLElement>(`[data-nav-id="${CSS.escape(id)}"]`)
    if (!item) return
    const top = followScrollTop({
      itemTop: item.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop,
      itemHeight: item.offsetHeight,
      viewHeight: list.clientHeight,
      contentHeight: list.scrollHeight,
      scrollTop: list.scrollTop,
    })
    if (top !== null) list.scrollTo({ top, behavior: 'smooth' })
  })

  // Helper function to extract headers from DOM
  function extractHeadersFromDOM() {
    if (!contentArea) return []

    const result: ScriptHeading[] = []
    const stack: Array<{ level: number; id: string }> = []

    // Query all headers with data-header-id
    const headerElements = contentArea.querySelectorAll('[data-header-id]')

    headerElements.forEach((element) => {
      const headerId = element.getAttribute('data-header-id')

      // More robust tag name detection
      let tagName = 'unknown'
      if (element instanceof HTMLElement && element.tagName) {
        tagName = element.tagName.toLowerCase()
      } else if (element.nodeName) {
        tagName = element.nodeName.toLowerCase()
      }

      // Check if it's a header element (h1, h2, or h3)
      const headerMatch = tagName.match(/^h([1-3])$/)
      if (headerId && headerMatch) {
        const level = parseInt(headerMatch[1]) // Extract level from h1, h2, h3
        const text = element.textContent || ''

        // Find parent by popping stack until we find a lower level
        while (stack.length > 0 && stack[stack.length - 1].level >= level) {
          stack.pop()
        }

        const parentId = stack.length > 0 ? stack[stack.length - 1].id : undefined

        // Mark parent as having children
        if (parentId) {
          const parent = result.find(h => h.id === parentId)
          if (parent) {
            parent.hasChildren = true
          }
        }

        result.push({ level, text, id: headerId, line: contentLineForHeader(headerId), parentId, hasChildren: false })
        stack.push({ level, id: headerId })
      }
    })

    return result
  }

  /** The listed headings and the top-level bullets, in page order, each with its element. */
  function scriptOutline(): Array<{ item: OutlineItem; element: HTMLElement }> {
    const outline: Array<{ item: OutlineItem; element: HTMLElement }> = []
    if (!contentArea) return outline
    const listed = 'h1[data-header-id], h2[data-header-id], h3[data-header-id]'
    contentArea.querySelectorAll<HTMLElement>(`${listed}, li`).forEach(element => {
      if (element.tagName !== 'LI') {
        outline.push({ item: { kind: 'heading', id: element.getAttribute('data-header-id') ?? '' }, element })
        return
      }
      // A bullet under a bullet is part of it
      if (element.parentElement?.closest('li') || element.closest('.footnotes')) return
      const own = element.cloneNode(true) as HTMLElement
      own.querySelectorAll('ul, ol').forEach(list => list.remove())
      const text = own.textContent ?? ''
      outline.push({ item: { kind: 'bullet', text, lead: own.querySelector('strong, b')?.textContent ?? '' }, element })
    })
    return outline
  }

  /** The element of a section's nth bullet, looked up when needed: a render replaces them all. */
  function bulletElement(headerId: string, bullet: number): HTMLElement | null {
    const outline = scriptOutline()
    const start = outline.findIndex(({ item }) => item.kind === 'heading' && item.id === headerId)
    if (start < 0) return null
    for (let i = start + 1, n = 0; i < outline.length && outline[i].item.kind === 'bullet'; i++, n++) {
      if (n === bullet) return outline[i].element
    }
    return null
  }

  /** The sentence read aloud that holds a bullet's first words, or -1. */
  function sentenceOfBullet(bullet: HTMLElement): number {
    const inside = ttsSentenceElements.findIndex(el => bullet.contains(el))
    if (inside >= 0 || !bullet.isConnected) return inside
    // Its words finish a sentence begun on a line above: reading starts with that sentence
    return ttsSentenceElements.findLastIndex(el => el.isConnected && (el.compareDocumentPosition(bullet) & 4) !== 0)
  }

  function toggleBullets(headerId: string) {
    const next = new Set(openBullets)
    if (!next.delete(headerId)) next.add(headerId)
    openBullets = next
  }

  // Helper function to access headers (for compatibility)
  function headers() {
    return headersList
  }

  function toggleHeaderCollapse(headerId: string) {
    if (collapsedHeaders.has(headerId)) {
      collapsedHeaders.delete(headerId)
    } else {
      collapsedHeaders.add(headerId)
    }
    // Trigger reactivity
    collapsedHeaders = new Set(collapsedHeaders)
  }

  function isHeaderVisible(header: { parentId?: string }): boolean {
    if (!header.parentId) return true

    // Check if any ancestor is collapsed
    let currentParentId: string | undefined = header.parentId
    while (currentParentId) {
      if (collapsedHeaders.has(currentParentId)) {
        return false
      }
      // Find the parent to check its parent
      const parent = headers().find(h => h.id === currentParentId)
      currentParentId = parent?.parentId
    }

    return true
  }

  // ===== Playback (decisions live in ./playback; this wires them to state and the clock) =====

  /** One countdown per view, on this view's own window timers (a pop-out has its own realm). */
  const countdown = new Countdown(() => getActualWindow())
  const autoScroller = new AutoScroller()

  // ===== Takes (decisions live in ./takes; this measures the page and does the side effects) =====

  /** Each heading's target, matched to the rendered headings by title (./parser/section-targets). */
  const headingTargets = $derived(assignSectionTargets(headersList.map(h => h.text), parseSectionTargets(content)))

  let takeSectionCache: { key: string; sections: TakeSection[] } | null = null

  /**
   * A heading's y in the script's scroll coordinates. Offsets, not bounding rects: the prompter flip
   * is a transform on the content area, which mirrors every rect but no offset. .content-area is
   * positioned, so the offsets are summed up to it, whatever positioned box (a callout) is between.
   */
  function takeContentTopOf(element: HTMLElement, area: HTMLElement): number {
    let top = 0
    let node: HTMLElement | null = element
    while (node && node !== area) {
      top += node.offsetTop
      node = node.offsetParent as HTMLElement | null
    }
    return node === area ? top : element.offsetTop - area.offsetTop
  }

  /**
   * The sections as the tracker needs them: title, target and the heading's content y. Measured
   * again only when the headings, the targets or the layout change, not on every frame.
   */
  function takeSections(area: HTMLElement): TakeSection[] {
    const list = headersList
    const targets = headingTargets
    const key = `${list.map(h => h.id).join('|')}#${targets.join(',')}#${area.scrollHeight}x${area.clientWidth}`
    if (takeSectionCache?.key === key) return takeSectionCache.sections
    const sections: TakeSection[] = []
    list.forEach((header, index) => {
      const element = headerElements.get(header.id)
      if (!element) return
      sections.push({ title: header.text.trim(), top: takeContentTopOf(element, area), targetSeconds: targets[index] ?? null })
    })
    takeSectionCache = { key, sections }
    return sections
  }

  function takeFrame(area: HTMLElement): TakeFrame {
    return {
      sections: takeSections(area),
      viewTop: area.scrollTop,
      readingLine: area.scrollTop + readingOffset(),
      elapsedMs: rehearsalClock.elapsedMs,
    }
  }

  /** Show a take's result here and on the other window, or clear it (null). */
  function showTake(card: TakeCard | null): void {
    if (card === null && takeCardShown === null) return
    takeCardShown = card
    broadcastState({ takeCard: card })
  }

  /** Whole takes go to the log, once: only the view that scrolled and timed them gets here. */
  function keepTakes(results: readonly (TakeResult | null)[]): void {
    const notePath = currentSourcePath()
    if (!notePath) return
    for (const take of loggableTakes(results)) plugin.recordTake(notePath, take)
  }

  /**
   * A section ended while playing. Its take is kept; when the stop mode says so, playback pauses
   * here with the clock frozen and the card shows the time. Returns whether playback stopped.
   */
  function endSectionTake(end: SectionEnd): boolean {
    keepTakes([end.result])
    if (!end.stop || !end.result) return false
    stopPlayback('section end')
    showTake(takeCard(end.result))
    debugLog('[Takes] Section end:', takeCardShown?.text)
    return true
  }

  // ===== Takes under voice tracking and read-aloud =====
  // Neither moves the script through the scroll loop, so each reports the reader's place (the word
  // heard, the sentence being read) and the same tracker follows it (TakeTracker.follow), on the
  // same rehearsal clock. A section jump, seek, reset or R re-sync discards the take, as it does for
  // auto-scroll (bumpProgressEpoch).

  /**
   * Voice committed a word as the reader's place. His words moving the place mean he is reading, so
   * the clock runs: it was idle after a section jump or a reset (both zero it), or stopped on a
   * section-end card. His last words close the run as the end of an auto-scroll does. Nothing here
   * stops the microphone.
   */
  function followVoiceTake(move: VoiceReadingMove): void {
    const area = contentArea
    if (!area || !move.span || !ownsVoice() || !voiceTrackingActive) return
    const atEnd = voiceReachedScriptEnd(move.wordIndex, move.totalWords)
    // Read to its end: the result stays up while the matcher sits on the last words.
    if (sessionState === 'finished' && atEnd) return
    if (sessionState !== 'running') startSession()
    const crossed = takeTracker.follow(readingFrame({
      sections: takeSections(area),
      readingLine: takeContentTopOf(move.span, area),
      // The page has not moved for this word yet: this is the screen he sees as he says it.
      viewTop: area.scrollTop,
      viewHeight: area.clientHeight,
      elapsedMs: rehearsalClock.elapsedMs,
    }), plugin.settings.sectionStopMode ?? 'targeted')
    if (atEnd) {
      finishSession()
      closeScriptTake(crossed)
      return
    }
    if (crossed) endVoiceSectionTake(crossed)
  }

  /**
   * A section ended under voice. The microphone stays on: he goes straight on into the next answer,
   * and stopping it would cost his first words and make him start it again. When the stop mode says
   * so, the clock stops on the card instead, until his next words move the place.
   */
  function endVoiceSectionTake(end: SectionEnd): void {
    keepTakes([end.result])
    if (!end.stop || !end.result) return
    pauseSession()
    showTake(takeCard(end.result))
    debugLog('[Takes] Section end under voice:', takeCardShown?.text)
  }

  /**
   * Read-aloud started a sentence. Only a reading that is playing moves the take: a sentence picked
   * while paused was not read. A reading that is playing is stage time, so the clock runs: it was
   * idle after a section jump or a reset, or paused when reading started from a section.
   */
  function followReadAloudTake(index: number): void {
    const area = contentArea
    const sentence = ttsSentenceElements[index]
    if (!area || !sentence || ttsService?.getState().playbackState !== 'playing') return
    if (sessionState !== 'running') startSession()
    const readingLine = takeContentTopOf(sentence, area)
    const crossed = takeTracker.follow(readingFrame({
      sections: takeSections(area),
      readingLine,
      // Where scrollToTTSSentence takes the page, the sentence on the eyeline. The first sentence is
      // the top of the script, wherever the page was when the reading started.
      viewTop: index === 0 ? 0 : Math.max(0, readingLine - readingOffset()),
      viewHeight: area.clientHeight,
      elapsedMs: rehearsalClock.elapsedMs,
    }), plugin.settings.sectionStopMode ?? 'targeted')
    if (crossed) endReadAloudSectionTake(crossed)
  }

  /**
   * A section ended while reading aloud. When the stop mode says so the reading pauses before the
   * next heading is spoken, the clock with it, and the card shows; Play reads on from that heading.
   */
  function endReadAloudSectionTake(end: SectionEnd): void {
    keepTakes([end.result])
    if (!end.stop || !end.result) return
    ttsService?.pauseBeforeSentence()
    pauseSession()
    showTake(takeCard(end.result))
    debugLog('[Takes] Section end reading aloud:', takeCardShown?.text)
  }

  /** Read-aloud finished the last sentence of the script: the clock freezes and the take closes. */
  function finishReadAloudTake(index: number): void {
    if (!ownsTTS() || ttsLoop || !ttsService) return
    if (ttsService.readingOnlyOne) return
    if (index < ttsService.getState().totalSentences - 1) return
    finishSession()
    closeScriptTake(null)
  }

  /** Stop a running countdown so it never starts playback. Returns whether one was running. */
  function cancelCountdown(reason: string): boolean {
    const wasRunning = countdown.cancel()
    isCountingDown = false
    currentCountdown = 0
    if (wasRunning) {
      // It never got to play, so the next play from the top counts down again.
      hasUsedCountdown = false
      debugLog(`[Countdown] Cancelled: ${reason}`)
    }
    return wasRunning
  }

  /**
   * Whatever pauses playback also cancels a countdown, which is playback about to start: a
   * section jump, minimap or progress-bar click, reset, pause command or auto-pause.
   */
  function stopPlayback(reason: string): void {
    cancelCountdown(reason)
    if (isPlaying) {
      isPlaying = false
      pauseSession()
      broadcastState({ isPlaying: false })
      debugLog(`[Playback] Paused: ${reason}`)
    }
  }

  /** Start scrolling now, unless the script is already at its end (the final time stays on screen). */
  function beginPlayback(focus: boolean): boolean {
    if (contentArea && isAtScriptEnd(contentArea)) {
      new Notice('End of the script. Reset to top to play it again.', 3000)
      debugLog('[Playback] Not started: already at the end of the script')
      return false
    }
    isPlaying = true
    startSession()
    // Focus teleprompter so blur event fires when user clicks on editor (for auto-pause)
    if (focus) focusTeleprompter()
    return true
  }

  /**
   * The scroll loop reached the bottom: stop scrolling and freeze the clock on the final time. The
   * open take closes here: the whole script when it was played from the top, else the last section.
   * `crossed` is a section boundary passed on the same last frame, kept before the run closes.
   */
  function finishPlayback(crossed: SectionEnd | null = null): void {
    isPlaying = false
    finishSession()
    broadcastState({ isPlaying: false })
    closeScriptTake(crossed)
  }

  /**
   * The reading reached the end of the script, by auto-scroll, voice or read-aloud: the open take
   * closes, as the whole script when it was read from the top, else as the last section, and is
   * logged and shown. `crossed` is a boundary passed on the same last step, kept before it closes.
   */
  function closeScriptTake(crossed: SectionEnd | null): void {
    if (crossed) keepTakes([crossed.result])
    const end = contentArea ? takeTracker.finish(takeFrame(contentArea), targetSeconds) : null
    if (end) keepTakes([end.section, end.script])
    const card = (end ? scriptEndCard(end) : null) ?? crossed?.result ?? null
    if (card) showTake(takeCard(card))
    debugLog('[Takes] Reached the end of the script', card ? `— ${takeCard(card).text}` : '')
  }

  /** Jump to a share of the script (minimap, progress bar, forwarded clicks): a seek pauses. */
  function seekToFraction(fraction: number, source: string): void {
    if (!contentArea) return
    stopPlayback(`${source} seek`)
    // Position moved discontinuously — the pace verdict must not be trusted for a few seconds.
    bumpProgressEpoch()
    contentArea.scrollTop = Math.min(1, Math.max(0, fraction)) * Math.max(0, maxScrollOf(contentArea))
    debugLog(`[${source}] Jumped to ${(fraction * 100).toFixed(1)}% of document`)
  }

  /** Every speed change lands here: held inside the settings range and sent to the other window. */
  function applySpeed(next: number): void {
    speed = clampSpeed(next, speedLimits(settings))
    broadcastState({ speed })
  }

  function togglePlay() {
    if (forwardToFloating('teleprompter:toggle-play')) return
    if (isCountingDown) {
      // Space or the button during the countdown cancels it, as the button says ("Cancel countdown").
      cancelCountdown('play pressed during the countdown')
    } else if (isPlaying) {
      // Pause
      isPlaying = false
      startTimestamp = null // Pause timer
      pauseSession()
      debugLog('[Play] Paused')
    } else {
      // Start playing
      const scrollTop = contentArea?.scrollTop || 0
      const isAtStart = scrollTop < 50 // Within 50px of top (stricter check)

      debugLog(`[Play] Toggle play - scrollTop: ${scrollTop}, isAtStart: ${isAtStart}, countdownSeconds: ${countdownSeconds}, hasUsedCountdown: ${hasUsedCountdown}`)

      // Reset timer if starting from beginning
      if (isAtStart) {
        elapsedSeconds = 0
        startTimestamp = Date.now()
        debugLog('[Time] Reset elapsed time to 0 (starting from top)')
      } else if (!startTimestamp) {
        // Resume from middle - start timer if not already running
        startTimestamp = Date.now() - (elapsedSeconds * 1000)
        debugLog('[Time] Resuming timer from', elapsedSeconds, 'seconds')
      }

      // Count down only when enabled, at the very start, and not used since the last reset.
      if (shouldCountDown({ countdownSeconds, atStart: isAtStart, alreadyUsed: hasUsedCountdown })) {
        debugLog('[Countdown] Starting countdown - first time at document start')
        startCountdown()
      } else {
        // Resume playing immediately (no countdown)
        if (countdownSeconds === 0) {
          debugLog('[Play] Countdown disabled (0s) - starting immediately')
        } else if (hasUsedCountdown) {
          debugLog('[Play] Countdown already used - starting immediately')
        } else if (!isAtStart) {
          debugLog('[Play] Not at document start - starting immediately')
        } else {
          debugLog('[Play] Starting playback immediately')
        }
        beginPlayback(true)
      }
    }
    // Broadcast play state change to other windows
    broadcastState({ isPlaying })
  }

  /** Count down, then play. A second start replaces the running countdown; it never runs twice. */
  function startCountdown() {
    if (contentArea && isAtScriptEnd(contentArea)) {
      beginPlayback(true) // says why nothing starts, and keeps the final time
      return
    }
    hasUsedCountdown = true
    isCountingDown = true
    debugLog(`[Countdown] Starting countdown from ${countdownSeconds}`)
    countdown.start(countdownSeconds, {
      onTick: (remaining) => {
        currentCountdown = remaining
        debugLog(`[Countdown] ${remaining}...`)
      },
      onDone: () => {
        isCountingDown = false
        currentCountdown = 0
        debugLog('[Countdown] Finished - starting playback')
        // The rehearsal clock starts HERE, not when the countdown starts: the countdown is not speaking time.
        beginPlayback(true)
        broadcastState({ isPlaying })
      },
    })
  }

  function increaseCountdown() {
    if (countdownSeconds < 30) {
      countdownSeconds++
      broadcastState({ countdownSeconds })
    }
  }

  function decreaseCountdown() {
    if (countdownSeconds > 0) {
      countdownSeconds--
      broadcastState({ countdownSeconds })
    }
  }

  // Speed up and down: one rule for the toolbar, the hotkeys and the remote (settings step and range).
  function increaseSpeed() {
    applySpeed(stepSpeed(speed, 1, speedLimits(settings)))
  }

  function decreaseSpeed() {
    applySpeed(stepSpeed(speed, -1, speedLimits(settings)))
  }

  // Speed preset functions
  function cycleSpeedPreset() {
    currentPresetIndex = (currentPresetIndex + 1) % SPEED_PRESETS.length
    applySpeed(SPEED_PRESETS[currentPresetIndex])
    debugLog(`[Speed] Preset: ${speed}x`)
  }

  function setSpeedPreset(presetSpeed: number) {
    const index = SPEED_PRESETS.indexOf(presetSpeed as typeof SPEED_PRESETS[number])
    if (index !== -1) {
      currentPresetIndex = index
      applySpeed(SPEED_PRESETS[index])
      debugLog(`[Speed] Set preset: ${speed}x`)
    } else {
      // If not a preset, just set the speed directly
      applySpeed(presetSpeed)
      currentPresetIndex = -1 // Not a preset
      debugLog(`[Speed] Custom speed: ${speed}x`)
    }
  }

  function nextSpeedPreset() {
    if (currentPresetIndex < SPEED_PRESETS.length - 1) {
      currentPresetIndex++
      applySpeed(SPEED_PRESETS[currentPresetIndex])
      debugLog(`[Speed] Next preset: ${speed}x`)
    }
  }

  function prevSpeedPreset() {
    if (currentPresetIndex > 0) {
      currentPresetIndex--
      applySpeed(SPEED_PRESETS[currentPresetIndex])
      debugLog(`[Speed] Previous preset: ${speed}x`)
    }
  }

  function toggleSpeedSlider() {
    showSpeedSlider = !showSpeedSlider
    if (showSpeedSlider) {
      closeOtherPopups('speed')
      measureWordsPerPixel()
    }
  }

  // ===== Speed in words per minute (./reading-rate) and fit to target (./takes planFit) =====

  /** Words per pixel of this view's rendered script; null until measured. Internal speed units are unchanged. */
  let wordsPerPx = $state<number | null>(null)
  const speedWordsPerMinute = $derived(speedToWordsPerMinute(speed, wordsPerPx))

  function measureWordsPerPixel(): void {
    const layout = passageLayout()
    wordsPerPx = layout ? densityOfLines(layout.table) : null
  }

  // Density follows what changes the layout: the script, the type, the spacing and the width.
  $effect(() => {
    void renderedHTML
    void fontSize
    void lineHeight
    void letterSpacing
    void fontFamily
    void navigationWidth
    void showNavigation
    const measureWindow = getActualWindow()
    // Two frames: the render effect places the new HTML on the first.
    let inner = 0
    const outer = measureWindow.requestAnimationFrame(() => {
      inner = measureWindow.requestAnimationFrame(() => untrack(measureWordsPerPixel))
    })
    return () => {
      measureWindow.cancelAnimationFrame(outer)
      measureWindow.cancelAnimationFrame(inner)
    }
  })

  /** Why a fit could not be made, in the reader's words. */
  function fitFailureText(reason: Extract<FitPlan, { ok: false }>['reason']): string {
    if (reason === 'no-target') return 'No target to fit. Put one on the heading, like "## Why us {1:30}", or set target-time in the note.'
    if (reason === 'over-target') return 'Already past the target here: nothing left to fit.'
    return 'Nothing left to read here.'
  }

  /**
   * Set the speed so what is left of this section (or of the script, when the section has no
   * target) reaches the eyeline exactly when its target runs out. Only the speed changes.
   */
  function fitSpeedToTarget(): void {
    if (forwardToFloating('teleprompter:fit-speed-to-target')) return
    const area = contentArea
    if (!area) return
    measureWordsPerPixel()
    const frame = takeFrame(area)
    const resumable = takeTracker.resumesAt(frame.viewTop)
    const plan = planFit({
      ...frame,
      maxScrollTop: maxScrollOf(area),
      scriptTargetSeconds: targetSeconds,
      openSection: resumable ? takeTracker.currentSection : -1,
      openSectionElapsedSeconds: resumable ? takeTracker.sectionElapsedSeconds(frame.elapsedMs) : null,
    })
    if (!plan.ok) {
      new Notice(fitFailureText(plan.reason), 5000)
      return
    }
    const fitted = speedForPlan(plan.pixelsPerSecond, speedLimits(settings))
    applySpeed(fitted.speed)
    const wpm = formatWordsPerMinute(speedToWordsPerMinute(fitted.speed, wordsPerPx))
    const words = wordsInDistance(plan.distancePx, wordsPerPx)
    const what = `${plan.title}: ${words !== null ? `${words} words` : 'the rest'} in ${formatClock(plan.secondsLeft)}`
    if (fitted.clamped) {
      const limit = fitted.clamped === 'max' ? 'fastest' : 'slowest'
      new Notice(`Fit to target needs ${fitted.wanted.toFixed(1)}x. Held at the ${limit} speed, ${fitted.speed}x${wpm ? ` (${wpm})` : ''}. ${what}.`, 6000)
    } else {
      new Notice(`Speed ${fitted.speed}x${wpm ? ` (${wpm})` : ''}. ${what}.`, 4000)
    }
    debugLog('[Takes] Fit to target:', plan, fitted)
  }

  function toggleCountdownSlider() {
    showCountdownSlider = !showCountdownSlider
    if (showCountdownSlider) closeOtherPopups('countdown')
  }

  function toggleFontSizeSlider() {
    showFontSizeSlider = !showFontSizeSlider
    if (showFontSizeSlider) closeOtherPopups('fontSize')
  }

  function toggleLineHeightSlider() {
    showLineHeightSlider = !showLineHeightSlider
    if (showLineHeightSlider) closeOtherPopups('lineHeight')
  }

  function toggleLetterSpacingSlider() {
    showLetterSpacingSlider = !showLetterSpacingSlider
    if (showLetterSpacingSlider) closeOtherPopups('letterSpacing')
  }

  function toggleOpacitySlider() {
    showOpacitySlider = !showOpacitySlider
    if (showOpacitySlider) closeOtherPopups('opacity')
  }

  // Toggle time display mode (elapsed ↔ remaining)
  function toggleTimeDisplayMode() {
    timeDisplayMode = timeDisplayMode === 'elapsed' ? 'remaining' : 'elapsed'
    debugLog(`[TimeDisplay] Switched to: ${timeDisplayMode}`)
  }

  // Letter spacing control functions (for Stream Deck)
  function increaseLetterSpacing() {
    letterSpacing = Math.min(20, letterSpacing + 1)
    debugLog(`[LetterSpacing] Increased to: ${letterSpacing}px`)
    broadcastState({ letterSpacing })
  }

  function decreaseLetterSpacing() {
    letterSpacing = Math.max(-5, letterSpacing - 1)
    debugLog(`[LetterSpacing] Decreased to: ${letterSpacing}px`)
    broadcastState({ letterSpacing })
  }

  // Opacity control functions (for Stream Deck)
  function increaseOpacity() {
    opacity = Math.min(100, opacity + 10)
    debugLog(`[Opacity] Increased to: ${opacity}%`)
    broadcastState({ opacity })
  }

  function decreaseOpacity() {
    opacity = Math.max(10, opacity - 10)
    debugLog(`[Opacity] Decreased to: ${opacity}%`)
    broadcastState({ opacity })
  }

  function togglePaddingSliders() {
    showPaddingSliders = !showPaddingSliders
    if (showPaddingSliders) closeOtherPopups('padding')
  }

  function toggleFontFamilyList() {
    showFontFamilyList = !showFontFamilyList
    if (showFontFamilyList) closeOtherPopups('fontFamily')
  }

  function toggleTextColorPicker() {
    if (showTextColorPicker) {
      showTextColorPicker = false
      activeColorType = null
    } else {
      openColorPicker('text')
    }
  }

  function toggleBgColorPicker() {
    if (showBgColorPicker) {
      showBgColorPicker = false
      activeColorType = null
    } else {
      openColorPicker('bg')
    }
  }

  function toggleQuickPresetsMenu() {
    showQuickPresetsMenu = !showQuickPresetsMenu
    if (showQuickPresetsMenu) closeOtherPopups('quickPresets')
  }

  // Quick Setup Preset configurations (matching settings.ts)
  const quickSetupPresets = [
    {
      name: 'Professional',
      icon: 'briefcase',
      desc: 'Corporate presentations',
      config: {
        fontSize: 24,
        textColor: '#e0e0e0',
        backgroundColor: '#1e1e1e',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        lineHeight: 1.8,
        paddingVertical: 20,
        paddingHorizontal: 40,
      }
    },
    {
      name: 'Broadcast',
      icon: 'tv',
      desc: 'News anchor, professional video',
      config: {
        fontSize: 36,
        textColor: '#ffffff',
        backgroundColor: '#000000',
        fontFamily: 'Verdana, Tahoma, "DejaVu Sans", sans-serif',
        lineHeight: 2.0,
        paddingVertical: 30,
        paddingHorizontal: 60,
      }
    },
    {
      name: 'Presentation',
      icon: 'presentation',
      desc: 'Conference talks, large screens',
      config: {
        fontSize: 48,
        textColor: '#2e2e2e',
        backgroundColor: '#f5f5f5',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        lineHeight: 1.6,
        paddingVertical: 40,
        paddingHorizontal: 80,
      }
    },
    {
      name: 'Cinema',
      icon: 'film',
      desc: 'Film credits, dramatic reading',
      config: {
        fontSize: 32,
        textColor: '#ffffff',
        backgroundColor: '#000000',
        fontFamily: 'Georgia, "Times New Roman", Times, serif',
        lineHeight: 1.9,
        paddingVertical: 25,
        paddingHorizontal: 50,
      }
    },
    {
      name: 'Green screen',
      icon: 'video',
      desc: 'Video production with chroma key',
      config: {
        fontSize: 32,
        textColor: '#ffffff',
        backgroundColor: '#00ff00',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        lineHeight: 1.8,
        paddingVertical: 25,
        paddingHorizontal: 45,
      }
    },
    {
      name: 'Stream',
      icon: 'rss',
      desc: 'Twitch/YouTube streaming',
      config: {
        fontSize: 28,
        textColor: '#ffffff',
        backgroundColor: '#000000',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        lineHeight: 1.7,
        paddingVertical: 20,
        paddingHorizontal: 40,
      }
    },
    {
      name: 'Practice',
      icon: 'book-open',
      desc: 'Rehearsal, easy on eyes',
      config: {
        fontSize: 20,
        textColor: '#5c4a2f',
        backgroundColor: '#f4ecd8',
        fontFamily: 'inherit',
        lineHeight: 1.6,
        paddingVertical: 15,
        paddingHorizontal: 30,
      }
    },
    {
      name: 'Accessibility',
      icon: 'accessibility',
      desc: 'High contrast, large text',
      config: {
        fontSize: 40,
        textColor: '#ffffff',
        backgroundColor: '#000000',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        lineHeight: 2.2,
        paddingVertical: 35,
        paddingHorizontal: 70,
      }
    },
  ]

  // Color presets for quick selection
  const textColorPresets = [
    { color: '#ffffff', name: 'White' },
    { color: '#e0e0e0', name: 'Light gray' },
    { color: '#a0a0a0', name: 'Gray' },
    { color: '#606060', name: 'Dark gray' },
    { color: '#000000', name: 'Black' },
    { color: '#ffeb3b', name: 'Yellow' },
    { color: '#ff9800', name: 'Orange' },
    { color: '#f44336', name: 'Red' },
    { color: '#4caf50', name: 'Green' },
    { color: '#2196f3', name: 'Blue' },
  ]

  const backgroundColorPresets = [
    { color: '#000000', name: 'Black' },
    { color: '#1a1a1a', name: 'Charcoal' },
    { color: '#2d2d2d', name: 'Dark gray' },
    { color: '#1e1e1e', name: 'VS Code' },
    { color: '#0d1117', name: 'GitHub Dark' },
    { color: '#1a1a2e', name: 'Dark blue' },
    { color: '#1a2e1a', name: 'Dark green' },
    { color: '#2e1a1a', name: 'Dark red' },
    { color: '#f4ecd8', name: 'Cream' },
    { color: '#ffffff', name: 'White' },
  ]

  function applyTextColorPreset(color: string) {
    textColor = color
    // Update HSB sliders to match
    const hsb = hexToHsb(color)
    pickerHue = hsb.h
    pickerSaturation = hsb.s
    pickerBrightness = hsb.b
    // Broadcast to other windows
    broadcastState({ textColor })
    // Save to plugin
    if (plugin) {
      plugin.settings.textColor = color
      plugin.saveSettings()
    }
  }

  function applyBackgroundColorPreset(color: string) {
    backgroundColor = color
    // Update HSB sliders to match
    const hsb = hexToHsb(color)
    pickerHue = hsb.h
    pickerSaturation = hsb.s
    pickerBrightness = hsb.b
    // Broadcast to other windows
    broadcastState({ backgroundColor })
    // Save to plugin
    if (plugin) {
      plugin.settings.backgroundColor = color
      plugin.saveSettings()
    }
  }

  async function applyQuickPreset(preset: typeof quickSetupPresets[0]) {
    debugLog('[Teleprompter] Applying quick preset from toolbar:', preset.name)

    // Apply all settings from preset
    fontSize = preset.config.fontSize
    textColor = preset.config.textColor
    backgroundColor = preset.config.backgroundColor
    fontFamily = preset.config.fontFamily
    lineHeight = preset.config.lineHeight
    paddingVertical = preset.config.paddingVertical
    paddingHorizontal = preset.config.paddingHorizontal

    // Broadcast all preset changes to other windows
    broadcastState({
      fontSize,
      textColor,
      backgroundColor,
      fontFamily,
      lineHeight,
      paddingTop: paddingVertical,
      paddingBottom: paddingVertical,
      paddingLeft: paddingHorizontal,
      paddingRight: paddingHorizontal
    })

    // Save to plugin settings
    if (plugin) {
      Object.assign(plugin.settings, preset.config)
      await plugin.saveSettings()
      debugLog('[Teleprompter] Preset saved to settings:', preset.name)
    }

    // Close the menu
    showQuickPresetsMenu = false
  }

  // Helper function to close all popups except the specified one
  // Popup-toggle key → toolbar control id, so closeOtherPopups can tell whether the popup being
  // opened belongs to a control that currently lives INSIDE the ⋯ More menu.
  const POPUP_KEY_TO_CONTROL_ID: Record<string, string> = {
    speed: 'speed', countdown: 'countdown', fontSize: 'font-size', lineHeight: 'line-height',
    letterSpacing: 'letter-spacing', opacity: 'opacity', padding: 'padding', fontFamily: 'font-family',
    textColor: 'text-color', bgColor: 'bg-color', quickPresets: 'quick-presets'
  }

  function closeOtherPopups(except: string) {
    if (except !== 'shortcuts') showShortcutsList = false
    if (except !== 'speed') showSpeedSlider = false
    if (except !== 'countdown') showCountdownSlider = false
    if (except !== 'fontSize') showFontSizeSlider = false
    if (except !== 'lineHeight') showLineHeightSlider = false
    if (except !== 'letterSpacing') showLetterSpacingSlider = false
    if (except !== 'opacity') showOpacitySlider = false
    if (except !== 'padding') showPaddingSliders = false
    if (except !== 'fontFamily') showFontFamilyList = false
    if (except !== 'textColor') showTextColorPicker = false
    if (except !== 'bgColor') showBgColorPicker = false
    if (except !== 'quickPresets') showQuickPresetsMenu = false
    // Close the ⋯ More menu UNLESS the popup being opened belongs to a control that lives inside it.
    // Those controls render within the menu (moreMenuGroups → renderControl), so closing it would
    // unmount the very popup just opened — the blocker that made opacity/padding/colors/presets dead
    // in the More menu.
    const exceptId = POPUP_KEY_TO_CONTROL_ID[except]
    const exceptInMore = exceptId ? moreControls.some((def) => def.id === exceptId) : false
    if (except !== 'more' && !exceptInMore) showMoreMenu = false
    // Same rule for the Appearance panel: a popup of a control inside it keeps it open.
    const exceptInAppearance = exceptId ? mainBarControls.some((def) => def.id === exceptId && def.zone === 'display') : false
    if (except !== 'appearance' && !exceptInAppearance) showAppearance = false
  }

  function toggleAppearance() {
    showAppearance = !showAppearance
    if (showAppearance) closeOtherPopups('appearance')
  }

  // Toggle the ⋯ More overflow menu, closing any other open popup first.
  function toggleMoreMenu() {
    showMoreMenu = !showMoreMenu
    if (showMoreMenu) closeOtherPopups('more')
  }

  // Reset padding to defaults
  function resetPadding() {
    paddingTop = 20
    paddingRight = 40
    paddingBottom = 20
    paddingLeft = 40
    broadcastState({ paddingTop, paddingRight, paddingBottom, paddingLeft })
  }

  // Svelte action to set icon on element
  // Route a toolbar icon name through the icon vocabulary: 'native' (default) maps a tp-* name to its
  // Lucide equivalent (consistent with Obsidian + Stream Deck); 'custom' keeps the bespoke tp-* set.
  // Used by use:setIconAction AND the imperative play/TTS effects so the Icon-style setting flips the
  // WHOLE toolbar (no button left on the old style).
  function resolveIcon(name: string): string {
    return resolveControlIcon(name, plugin?.settings?.iconStyle === 'custom' ? 'custom' : 'native')
  }

  // A toggle passes toggleIcon(name, isOn): while on it shows the control's `on` symbol from
  // CONTROL_ICONS (the same picture as the Stream Deck key's lit state), drawn solid where the map
  // says so. A solid symbol's cut strokes take the active button's background colour.
  function drawControlIcon(node: HTMLElement, iconName: string) {
    const icon = resolveToggleIcon(iconName, plugin?.settings?.iconStyle === 'custom' ? 'custom' : 'native')
    setIcon(node, icon.name)
    if (!icon.solid) return
    const svg = node.querySelector('svg')
    if (!svg) return
    try {
      solidifySvg(svg, 'var(--interactive-accent)')
    } catch (err) {
      // The outline symbol stays; the active button style still shows the control is on.
      debugLog(`[Icons] ${icon.name} has no solid form: ${String(err)}`)
    }
  }

  function setIconAction(node: HTMLElement, iconName: string) {
    drawControlIcon(node, iconName)
    return {
      update(newIconName: string) {
        while (node.firstChild) node.removeChild(node.firstChild)
        drawControlIcon(node, newIconName)
      }
    }
  }

  // Color conversion helpers
  function hsbToRgb(h: number, s: number, b: number): {r: number, g: number, b: number} {
    s = s / 100
    b = b / 100
    const k = (n: number) => (n + h / 60) % 6
    const f = (n: number) => b * (1 - s * Math.max(0, Math.min(k(n), 4 - k(n), 1)))
    return {
      r: Math.round(255 * f(5)),
      g: Math.round(255 * f(3)),
      b: Math.round(255 * f(1))
    }
  }

  function rgbToHex(r: number, g: number, b: number): string {
    return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')
  }

  function hexToRgb(hex: string): {r: number, g: number, b: number} | null {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
    return result ? {
      r: parseInt(result[1], 16),
      g: parseInt(result[2], 16),
      b: parseInt(result[3], 16)
    } : null
  }

  function rgbToHsb(r: number, g: number, b: number): {h: number, s: number, b: number} {
    r = r / 255
    g = g / 255
    b = b / 255
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const delta = max - min
    let h = 0
    if (delta !== 0) {
      if (max === r) h = ((g - b) / delta) % 6
      else if (max === g) h = (b - r) / delta + 2
      else h = (r - g) / delta + 4
      h = Math.round(h * 60)
      if (h < 0) h += 360
    }
    const s = max === 0 ? 0 : Math.round((delta / max) * 100)
    const brightness = Math.round(max * 100)
    return {h, s, b: brightness}
  }

  // Convert hex color to HSB
  function hexToHsb(hex: string): {h: number, s: number, b: number} {
    const rgb = hexToRgb(hex)
    if (rgb) {
      return rgbToHsb(rgb.r, rgb.g, rgb.b)
    }
    return {h: 0, s: 0, b: 0}
  }

  // Initialize color picker with current color
  function openColorPicker(type: 'text' | 'bg') {
    activeColorType = type
    const currentColor = type === 'text' ? textColor : backgroundColor
    const rgb = hexToRgb(currentColor)
    if (rgb) {
      const hsb = rgbToHsb(rgb.r, rgb.g, rgb.b)
      pickerHue = hsb.h
      pickerSaturation = hsb.s
      pickerBrightness = hsb.b
      pickerAlpha = 100
    }
    if (type === 'text') {
      showTextColorPicker = true
      closeOtherPopups('textColor')
    } else {
      showBgColorPicker = true
      closeOtherPopups('bgColor')
    }
  }

  // Update color from picker
  function updateColorFromPicker() {
    const rgb = hsbToRgb(pickerHue, pickerSaturation, pickerBrightness)
    const hexColor = rgbToHex(rgb.r, rgb.g, rgb.b)
    if (activeColorType === 'text') {
      textColor = hexColor
      broadcastState({ textColor })
    } else if (activeColorType === 'bg') {
      backgroundColor = hexColor
      broadcastState({ backgroundColor })
    }
  }

  function toggleNavigation() {
    showNavigation = !showNavigation
    // Save navigation state if remember setting is enabled
    if (settings.rememberNavigationState) {
      app.saveLocalStorage('teleprompter-navigation-open', String(showNavigation))
    }
    broadcastState({ showNavigation })
  }

  function toggleEyeline() {
    showEyeline = !showEyeline
    broadcastState({ showEyeline })
  }

  // Toggle focus mode (dim text outside eyeline area)
  function toggleFocusMode() {
    focusMode = !focusMode
    broadcastState({ focusMode })
    debugLog(`[FocusMode] ${focusMode ? 'Enabled' : 'Disabled'}`)
  }

  // Apply voice tracking pace preset
  function applyVoicePreset(presetName: Exclude<VoiceTrackingPacePreset, 'custom'>) {
    const preset = VOICE_TRACKING_PRESETS[presetName]
    if (!preset || !plugin) return
    // While a script floats its voice runs in the floating view: apply the preset there, live
    // (list item #7, ISC-154). That view saves the settings.
    if (forwardToFloating('teleprompter:apply-voice-preset', { preset: presetName })) {
      showVoiceSettings = false
      return
    }

    // Update settings with preset values
    plugin.settings.voiceTrackingPacePreset = presetName
    plugin.settings.voiceTrackingConfidenceThreshold = preset.confidenceThreshold
    plugin.settings.voiceTrackingWindowSize = preset.windowSize
    plugin.settings.voiceTrackingMaxJumpDistance = preset.maxJumpDistance
    plugin.settings.voiceTrackingMinJumpDistance = preset.minJumpDistance
    plugin.settings.voiceTrackingUpdateFrequencyMs = preset.updateFrequencyMs
    plugin.settings.voiceTrackingAnimationBaseMs = preset.animationBaseMs

    // Save settings
    plugin.saveSettings()

    // A live session picks the new tuning up in place. Restarting would respawn the speech helper
    // and reset the reader to the top of the script.
    applyPresetLive(voiceTrackingService, presetName)

    debugLog(`[Voice] Applied preset: ${presetName}`)
    showVoiceSettings = false
  }

  /** A voice switch changed, here, in another view or in the settings page. */
  function applyVoiceOptions(): void {
    voiceOptions = readVoiceOptions()
    if (voicePaused && !voiceOptions.voiceCommands) runVoiceCommand('resume')
    voiceTrackingService?.applyOptions({ showWordHighlight: voiceOptions.voiceTrackingShowWordHighlight, commands: voiceOptions.voiceCommands })
  }

  function toggleVoiceSettings() {
    showVoiceSettings = !showVoiceSettings
  }

  // A voice start that fails must say so and say how to fix it: the state goes back to inactive and
  // a notice stays on screen until the user dismisses it or tracking comes up.
  let voiceErrorNotice: Notice | null = null
  function reportVoiceFailure(message: string): void {
    voiceTrackingStatus = 'error'
    if (voiceTrackingActive) {
      voiceTrackingActive = false
      broadcastState({ voiceTrackingActive })
    }
    pauseSession()
    if (isFloating) floatingVoiceError = voiceFailureText(message)
    voiceErrorNotice?.hide()
    const fragment = document.createDocumentFragment()
    const text = document.createElement('div')
    text.textContent = voiceFailureText(message)
    fragment.appendChild(text)
    const retry = document.createElement('button')
    retry.textContent = 'Retry'
    fragment.appendChild(retry)
    const notice = new Notice(fragment, 0)
    retry.addEventListener('click', () => {
      notice.hide()
      voiceTrackingStatus = 'off'
      void toggleVoiceTracking()
    })
    voiceErrorNotice = notice
  }

  /** The language to read the script on the prompter aloud in. */
  function scriptReadAloudLanguage(): string {
    const file = currentSourceFile()
    const properties = file ? app.metadataCache.getFileCache(file)?.frontmatter : undefined
    return resolveReadAloudLanguage(settings.ttsLanguage, properties?.['voice-language'] ?? properties?.lang, content)
  }

  /** The language to listen in for the script on the prompter, which may not be the focused note. */
  function scriptVoiceLanguage(): string {
    const file = currentSourceFile()
    const properties = file ? app.metadataCache.getFileCache(file)?.frontmatter : undefined
    return resolveVoiceLanguage(settings.voiceTrackingLanguage, properties?.['voice-language'] ?? properties?.lang, content)
  }

  /** Words to practise: which words of this script were heard as something else (./voice/practice-words). */
  function countPracticeWords(utterance: string | null): void {
    const notePath = currentSourcePath()
    if (!settings.practiceWords || !utterance || !contentArea || !notePath) return
    const sentences = readTTSDocument(contentArea, '').doc.allSentences.map(stripStageCues)
    plugin.recordHeardWords(notePath, heardInScript(utterance, sentences, parseCorrections(settings.voiceCorrections)), plugin.utterances.rehearsal)
  }

  /** "Prompter, next": the same moves as the keys. The service has already paused, resumed or re-synced. */
  function runVoiceCommand(command: VoiceCommand): void {
    if (command === 'next') jumpToNextSection()
    else if (command === 'back') jumpToPreviousSection()
    else if (command === 'again') {
      const section = headers()[currentHeaderIndex]
      if (section) jumpToHeader(section.id)
      else resetToTop()
    } else {
      voicePaused = command === 'pause'
      if (voicePaused) pauseSession()
      else startSession()
      if (command === 'findMe') {
        lastRecognizedText = ''
        bumpProgressEpoch()
      }
    }
  }

  // Voice tracking toggle
  async function toggleVoiceTracking() {
    phoneLog(`toggleVoice enabled=${settings.voiceTrackingEnabled} active=${voiceTrackingActive} status=${voiceTrackingStatus}`)
    if (!ownsVoice()) {
      plugin.floatingSession.forward('teleprompter:voice-toggle')
      return
    }
    // Voice drives the scroll: a countdown left running would start autoscroll on top of it (ISC-161).
    cancelCountdown('voice tracking toggled')
    if (!settings.voiceTrackingEnabled) {
      debugLog('[Voice] Voice tracking is disabled in settings')
      // A tap that does nothing reads as broken, above all on a phone
      new Notice('Voice tracking is off. Turn it on in Teleprompter Plus settings, under Features.', 6000)
      return
    }

    try {
      if (isVoiceEngaged({ active: voiceTrackingActive, status: voiceTrackingStatus })) {
        // Stop voice tracking (also cancels a start that has not reached 'listening' yet)
        if (voiceTrackingService) {
          voiceTrackingService.stop()
          // Highlights go and spans may change: the line table is measured again (ISC-142).
          passageEpoch++
        }
        voiceTrackingActive = false
        voiceTrackingStatus = 'off'
        lastRecognizedText = ''
        pauseSession()
        broadcastState({ voiceTrackingActive })
        debugLog('[Voice] Voice tracking stopped')
      } else {
        // A view with no script must not take over the shared voice service — it would hand the
        // recognizer an empty document and kill tracking in the view that does have the note.
        if (!content || !content.trim()) {
          debugLog('[Voice] No script in this view — ignoring voice start')
          return
        }
        // Start voice tracking
        voiceTrackingStatus = 'initializing'

        // Dynamically import and initialize voice tracking
        const { getVoiceTrackingService, VoiceTrackingService } = await import('./voice')

        // Check if voice tracking is supported
        if (!VoiceTrackingService.isSupported()) {
          reportVoiceFailure('Voice tracking is not supported in this environment.')
          debugLog('[Voice] Voice tracking not supported in this browser')
          return
        }

        // Get or create service with tuning parameters from settings
        voiceTrackingService = getVoiceTrackingService({
          engine: 'auto',  // prefer Apple on-device Speech (macOS) when available, else Vosk
          language: scriptVoiceLanguage(),
          scrollBehavior: settings.voiceTrackingScrollBehavior || 'smooth',
          showIndicator: settings.voiceTrackingShowIndicator ?? true,
          // Speech matching tuning - from preset or custom settings
          confidenceThreshold: settings.voiceTrackingConfidenceThreshold ?? 0.20,
          windowSize: settings.voiceTrackingWindowSize ?? 6,
          maxJumpDistance: settings.voiceTrackingMaxJumpDistance ?? 3,
          minJumpDistance: settings.voiceTrackingMinJumpDistance ?? 2,
          updateFrequencyMs: settings.voiceTrackingUpdateFrequencyMs ?? 500,
          animationBaseMs: settings.voiceTrackingAnimationBaseMs ?? 400,
          animationPerWordMs: settings.voiceTrackingAnimationPerWordMs ?? 60,
          // Pause detection settings
          pauseDetection: settings.voiceTrackingPauseDetection ?? true,
          pauseThresholdMs: settings.voiceTrackingPauseThresholdMs ?? 1200,
          // Scroll position setting (where current word appears on screen)
          scrollPosition: settings.voiceTrackingScrollPosition ?? 20,
        readTrail: settings.voiceTrackingReadTrail ?? 8,
        smoothness: (settings.voiceTrackingSmoothness ?? 16) / 100,
        highlightLead: settings.voiceTrackingHighlightLead ?? 0,
        showWordHighlight: settings.voiceTrackingShowWordHighlight ?? false,
          commands: settings.voiceCommands,
          corrections: parseCorrections(settings.voiceCorrections)
        })

        // Set up callbacks
        voiceTrackingService.onStatusChange = (status: string) => {
          if (voiceTraceEnabled()) writeVoiceTrace('status', { status })
          // The clock follows the microphone itself, not the code path that turned it on, so a
          // stop/start cycle (or a pace-preset restart) resumes the rehearsal instead of leaving
          // it frozen at "pausado".
          if (status === 'listening') startSession()
          else if (status === 'off' || status === 'error') {
            pauseSession()
            voicePaused = false
            countPracticeWords(plugin.utterances.end())
          }
          // "Active" follows the engine: true only once it reports listening.
          const next = nextVoiceUiState(status as typeof voiceTrackingStatus)
          const wasActive = voiceTrackingActive
          voiceTrackingStatus = next.status
          voiceTrackingActive = next.active
          if (wasActive !== next.active) broadcastState({ voiceTrackingActive })
          if (next.status === 'listening') {
            voiceErrorNotice?.hide()
            floatingVoiceError = null
          }
          debugLog(`[Voice] Status: ${status}`)
          phoneLog(`voice status ${status}`)
        }

        voiceTrackingService.onRecognizedText = (text: string, isFinal: boolean, said: string | null) => {
          lastRecognizedText = text
          resumeAfterEditPause()
          phoneLog(`voice heard ${isFinal ? 'final' : 'partial'} (${text.split(' ').length} words) "${text.split(' ').slice(-3).join(' ')}"`)
          if (voiceTraceEnabled()) writeVoiceTrace('heard', { final: isFinal, text })
          countPracticeWords(said === null ? plugin.utterances.end() : plugin.utterances.next(said, isFinal))
          debugLog(`[Voice] Recognized (${isFinal ? 'final' : 'partial'}): ${text}`)
        }

        voiceTrackingService.onCommand = runVoiceCommand

        // Matcher decisions, written to voice-trace.jsonl when tracing is on.
        voiceTrackingService.onDiagnostic = (event: string, data: Record<string, unknown>) => {
          if (voiceTraceEnabled()) writeVoiceTrace(event, data)
          if (event === 'match') phoneLog(`voice ${data.final ? 'FINAL' : 'part'} cur ${data.cur} -> ${data.proposed} (jump ${data.jump})`)
          else phoneLog(`voice ${event}`)
        }

        voiceTrackingService.onWordMatch = (wordIndex: number, scrollPosition: number) => {
          debugLog(`[Voice] Matched word ${wordIndex}, scrolling to ${scrollPosition}`)
        }

        // Every commit of his place, for takes: the scroll loop never runs under voice (./takes).
        voiceTrackingService.onReadingMove = (move: VoiceReadingMove) => followVoiceTake(move)

        voiceTrackingService.onPauseChange = (isPaused: boolean) => {
          debugLog(`[Voice] Pause state: ${isPaused ? 'PAUSED' : 'RESUMED'}`)
        }

        voiceTrackingService.onError = (error: string, message: string) => {
          phoneLog(`voice error ${error}: ${message}`)
          console.error(`[Voice] Error: ${error} - ${message}`)
          reportVoiceFailure(message)
        }

        voiceTrackingService.onProgress = (loaded: number, total: number) => {
          voiceDownloadProgress = Math.round((loaded / total) * 100)
          if (voiceDownloadProgress % 25 === 0) phoneLog(`voice model download ${voiceDownloadProgress}%`)
          debugLog(`[Voice] Download progress: ${voiceDownloadProgress}%`)
        }

        // Initialize with content
        if (contentArea) {
          debugLog(`[Voice] Initializing with content length: ${content.length}`)
          debugLog(`[Voice] ContentArea exists: ${!!contentArea}`)
          debugLog(`[Voice] Content preview: "${content.substring(0, 100)}..."`)
          { const p = currentSourcePath(); voiceTrackingService.initialize(content, contentArea, p ? { path: p, mtime: currentSourceFile()?.stat.mtime ?? 0 } : undefined) }
        } else {
          debugLog('[Voice] WARNING: contentArea is not available!')
        }

        // Pause auto-scroll when voice tracking is active
        if (isPlaying) {
          isPlaying = false
          broadcastState({ isPlaying })
        }

        // Start listening
        // Starting only spawns the speech helper. Whether tracking is active is decided by the
        // engine's status callback ('listening'), never assumed here.
        await voiceTrackingService.start()
        // Voice wrapped every word in a span 2 px wider: wraps can move (ISC-142).
        passageEpoch++
        debugLog('[Voice] Voice tracking start requested')
      }
    } catch (error) {
      console.error('[Voice] Failed to toggle voice tracking:', error)
      // The engine usually reported the detailed cause through onError already; don't replace it
      // with the terse exception text.
      if (voiceTrackingStatus !== 'error') {
        reportVoiceFailure(error instanceof Error ? error.message : String(error))
      }
    }
  }

  // ==========================================================================
  // TTS (Text-to-Speech) functions
  // ==========================================================================

  async function initTTS(): Promise<void> {
    // Reinitialize if engine setting changed since last init
    const engineChanged = ttsInitialized && ttsInitializedEngine !== engineSignature(settings)
    // What gets read is applied to the running service too, so a changed filter counts from the next start
    ttsService?.updateConfig({ skipCodeBlocks: settings.ttsSkipCodeBlocks, skipTables: settings.ttsSkipTables, readHeadings: settings.ttsReadHeadings, lineGapMs: settings.ttsLineGapMs, practiceFactor: settings.ttsPracticeFactor })
    if (ttsInitialized && ttsService && !engineChanged) return

    // Destroy previous engine if reinitializing
    if (ttsService) {
      ttsService.destroy()
      ttsService = null
      ttsInitialized = false
    }

    ttsService = new TTSService({
      engineType: settings.ttsEngine,
      rate: settings.ttsRate,
      voice: settings.ttsVoice,
      language: settings.ttsLanguage,
      resolveCitations: settings.ttsResolveCitations,
      skipCodeBlocks: settings.ttsSkipCodeBlocks,
      skipTables: settings.ttsSkipTables,
      readHeadings: settings.ttsReadHeadings,
      lineGapMs: settings.ttsLineGapMs,
      readingStyle: settings.ttsReadingStyle,
      practiceFactor: settings.ttsPracticeFactor,
      elevenLabsApiKey: settings.elevenLabsApiKey,
      elevenLabsVoiceId: settings.elevenLabsVoiceId,
      elevenLabsModelId: settings.elevenLabsModelId,
      elevenLabsStability: settings.elevenLabsStability,
      elevenLabsSimilarity: settings.elevenLabsSimilarity,
    })

    // Subscribe to TTS events
    ttsService.onSentenceStartEvent(({ index }) => {
      ttsCurrentSentence = index
      resumeAfterEditPause()
      // While a script floats, only the floating view's reading may move a highlight or be shared.
      if (!ownsTTS()) return
      // Reading again: the reason it stopped is history
      clearTTSError()
      phoneLog(`sentence start ${index}`)
      highlightTTSSentence(index)
      scrollToTTSSentence(index)
      // The other view shows this counter too (the main window while the Elgato reads); without
      // this it stayed on "1/22" because only play/pause changes were shared (ISC-144).
      broadcastState({ ttsCurrentSentence: index })
      // The reading's place, for takes: the scroll loop never runs while reading aloud (./takes).
      // Last, because a section end here may pause the reading before this sentence is spoken.
      if (!ttsService?.readingOnlyOne) followReadAloudTake(index)
    })

    // The last sentence of the script read to its end closes the take, as the end of a scroll does.
    ttsService.onSentenceEndEvent(({ index }) => finishReadAloudTake(index))

    ttsService.onStateChange((state: TTSState) => {
      // While a script floats, this view shows the floating view's reading. Its own service going
      // idle (stopped on the way to forwarding a command) overwrote that and was shared back to the
      // Elgato as "idle, 1/0" (W1 #4).
      if (!ownsTTS()) return
      ttsPlaybackState = state.playbackState
      // Read-aloud paused or stopped on purpose: an edit pause must not come back on its own.
      if (state.playbackState !== 'playing') pausedForEdit = false
      ttsCurrentSentence = state.currentSentenceIndex
      ttsTotalSentences = state.totalSentences
      ttsRate = state.rate
      ttsLoop = state.loop
      ttsStyle = state.style
      ttsPhase = state.phase
      broadcastState({ ttsPlaybackState, ttsCurrentSentence, ttsTotalSentences, ttsLoop, ttsStyle, ttsPhase })
    })

    ttsService.onError(({ message }) => {
      phoneLog(`TTS error ${message}`)
      console.error('[TTS] Error:', message)
      reportTTSError(message)
    })

    // A loop turned on before this engine was built, or kept across a rebuild
    ttsService.setLoop(ttsLoop)

    await ttsService.initialize()
    ttsInitialized = true
    ttsInitializedEngine = engineSignature(settings)
    ttsCurrentVoice = (settings.ttsEngine === 'elevenlabs' ? settings.elevenLabsVoiceId : settings.ttsVoice) || ''
    ttsRate = settings.ttsRate

    // Log which engine was actually selected
    const engineState = ttsService.getState()
    debugLog(`[TTS] Engine requested: "${settings.ttsEngine}", got: "${engineState.engineName}"`)

    // Notify user if engine fell back to a different one
    if (settings.ttsEngine === 'kokoro' && engineState.engineName !== 'Kokoro') {
      new Notice(`TTS: Kokoro not available, using ${engineState.engineName}. Check Python venv at ~/.local/share/mlx-tts-venv`, 8000)
    } else if (settings.ttsEngine !== 'auto') {
      new Notice(`TTS: Using ${engineState.engineName} engine`, 3000)
    }

    // Load available voices. A refused key already reached the reader through initialize(); a second
    // throw here only left an unhandled rejection and stopped Play from trying.
    let voices: TTSVoice[] = []
    try {
      voices = await ttsService.getVoices()
    } catch (error) {
      console.error('[TTS] Could not load voices:', error)
    }
    ttsVoices = voices
    if (!ttsCurrentVoice && voices.length > 0) {
      const defaultVoice = voices.find(v => v.isDefault) || voices[0]
      ttsCurrentVoice = defaultVoice.id
    }

    // Subscribe to voices loaded event (some engines load async)
    ttsService.onVoicesLoaded((voices) => {
      ttsVoices = voices
    })

    debugLog(`[TTS] Initialized with ${voices.length} voices`)
  }

  /**
   * A read-aloud failure has to be seen: an ElevenLabs 429 or 401 used to leave silence with the
   * Pause button showing, and the reason only in the console (the Elgato window's console while a
   * script floats). The reading view shows it on its badge and shares it; the main window raises a
   * Notice, from its own failure or from the floating view's (W1 #1).
   */
  function reportTTSError(message: string): void {
    if (ownsTTS()) {
      ttsError = message
      // Sent straight to the channel: broadcastState drops anything sent within 50 ms of a received
      // update, and this is not an echo. The paused state travels with it for the same reason.
      stateChannel.postMessage({ type: 'state-update', data: { ttsError: message, ttsPlaybackState } })
      // The reading paused on the failed sentence, so the rehearsal clock pauses with it
      if (ttsPlaybackState === 'paused') pauseSession()
    }
    if (!isFloating) showTTSErrorNotice(message)
  }

  function showTTSErrorNotice(message: string): void {
    ttsErrorNotice?.hide()
    ttsErrorNotice = new Notice(`Read aloud: ${message}`, 10000)
  }

  function clearTTSError(): void {
    ttsErrorNotice?.hide()
    ttsErrorNotice = null
    if (!ttsError) return
    ttsError = ''
    if (ownsTTS()) stateChannel.postMessage({ type: 'state-update', data: { ttsError: '' } })
  }

  function setTTSVoice(voiceId: string): void {
    ttsCurrentVoice = voiceId
    if (settings.ttsEngine === 'elevenlabs') {
      settings.elevenLabsVoiceId = voiceId
      ttsInitializedEngine = engineSignature(settings)
    } else {
      settings.ttsVoice = voiceId
    }
    plugin?.saveSettings()
    ttsService?.setVoice(voiceId)
    // The floating view reads with its own service: tell it the new voice (list item #5, ISC-152).
    broadcastState({ ttsVoice: voiceId })
  }

  /**
   * Build TTS document directly from the rendered DOM.
   * This ensures TTS reads exactly what's on screen — no dual-pipeline mismatch.
   */
  /** Interface icons are Obsidian's own, never emoji. */
  function lucideIcon(node: HTMLElement, name: string) {
    setIcon(node, name)
    return { update: (next: string) => setIcon(node, next) }
  }

  /** Callouts render from a Markdown string, so their icons are filled in once they are on screen. */
  function renderCalloutIcons(): void {
    contentArea?.querySelectorAll<HTMLElement>('[data-tp-icon]:empty').forEach((node) => {
      setIcon(node, node.dataset.tpIcon ?? 'pin')
    })
  }

  /**
   * A block's words as they should be spoken. Stage cues are for the reader's eyes, except the ones
   * `performs` says this voice acts on instead of reading out (./parser/delivery-cues).
   */
  function spokenTextOf(el: HTMLElement, performs: (cue: string) => boolean = () => false): string {
    const copy = el.cloneNode(true) as HTMLElement
    copy.querySelectorAll('.tp-stage-cue').forEach(cue => { if (!performs(cue.textContent || '')) cue.remove() })
    // A line break is a pause; without this the words on either side run together
    copy.querySelectorAll('br').forEach(br => br.replaceWith(', '))
    return copy.textContent?.trim() || ''
  }

  /** The page as sentences to speak, each with the block it was read from. Changes nothing. */
  function readTTSDocument(area: HTMLElement, engineName: string): { doc: TTSDocument; owners: HTMLElement[] } {
    const owners: HTMLElement[] = []

    const sections: TTSSection[] = []
    const allSentences: string[] = []
    const sectionMap: number[] = []
    // [pause] cues, as silence before the sentence that follows them (2026-12-09)
    const pauseBeforeMs: number[] = []
    let pendingPauseMs = 0
    // A sentence broken over several prompter lines is spoken as one: the unfinished part waits here
    let carry: { text: string; el: HTMLElement } | null = null
    const deliveryWords = parseDeliveryWords(settings.ttsDeliveryWords)
    const voicePerforms = performsDeliveryCues(engineName, settings.elevenLabsModelId)
    const performs = (cue: string) => voicePerforms && isDeliveryCue(cue, deliveryWords)
    const pushSentence = (sentence: string, owner: HTMLElement) => {
      // A cue left with no words after it has nothing to colour
      if (isOnlyCues(sentence)) return
      pauseBeforeMs[allSentences.length] = pendingPauseMs
      pendingPauseMs = 0
      allSentences.push(sentence)
      sectionMap.push(Math.max(0, sections.length))
      owners.push(owner)
      currentSectionSentences.push(sentence)
    }
    // Hands back the unfinished sentence and clears it. A function, so TypeScript does not narrow carry to null
    // after flushCarry() and the loop below (svelte-check: "Property el does not exist on type never").
    const takeCarry = (): { text: string; el: HTMLElement } | null => { const held = carry; carry = null; return held }
    const flushCarry = () => {
      const held = takeCarry()
      if (held) pushSentence(held.text, held.el)
    }

    let currentHeading = ''
    let currentHeadingId = 'section-0'
    let currentSectionSentences: string[] = []
    let sectionIndex = 0

    // Walk all block-level children of the content area
    const blocks = area.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, blockquote, table')

    for (const block of blocks) {
      const el = block as HTMLElement
      const tag = el.tagName.toLowerCase()

      // Headings start new sections
      if (/^h[1-6]$/.test(tag)) {
        flushCarry()
        // Save previous section
        if (currentSectionSentences.length > 0) {
          sections.push({ heading: currentHeading, headingId: currentHeadingId, sentences: [...currentSectionSentences] })
          sectionIndex = sections.length
          currentSectionSentences = []
        }

        currentHeading = spokenTextOf(el)
        currentHeadingId = el.getAttribute('data-header-id') || `header-${sectionIndex}`

        // Add heading as a sentence so TTS reads it aloud, unless Read headings aloud is off (2026-12-09)
        if (currentHeading && settings.ttsReadHeadings !== false) {
          allSentences.push(currentHeading + '.')
          sectionMap.push(sectionIndex)
          owners.push(el)
          currentSectionSentences.push(currentHeading + '.')
        }
        continue
      }

      // Tables: announce headers once, then read each row as values only
      if (tag === 'table') {
        flushCarry()
        const rows = el.querySelectorAll('tr')
        const headerCells = rows[0]?.querySelectorAll('th, td')
        const headers: string[] = []
        headerCells?.forEach(th => headers.push(th.textContent?.trim() || ''))

        // Announce column headers once
        if (headers.length > 0 && headers.some(h => h)) {
          const headerIntro = `Table with columns: ${headers.filter(h => h).join(', ')}.`
          allSentences.push(headerIntro)
          sectionMap.push(Math.max(0, sections.length))
          owners.push(rows[0] as HTMLElement)
          currentSectionSentences.push(headerIntro)
        }

        // Read data rows — values only, no header repetition
        for (let r = 1; r < rows.length; r++) {
          const cells = rows[r].querySelectorAll('td')
          if (cells.length === 0) continue

          const parts: string[] = []
          cells.forEach((cell) => {
            const value = cell.textContent?.trim() || ''
            if (!value || value === '-' || value === 'None' || value === 'N/A') return
            parts.push(value)
          })

          if (parts.length > 0) {
            const rowSentence = parts.join('. ') + '.'
            allSentences.push(rowSentence)
            sectionMap.push(Math.max(0, sections.length))
            owners.push(rows[r] as HTMLElement)
            currentSectionSentences.push(rowSentence)
          }
        }
        continue
      }

      // Paragraphs, list items, blockquotes: extract text and split sentences
      // A pause cue before the block's words waits before them; one after its words waits after the block
      let pauseAfterBlockMs = 0
      const blockText = el.textContent || ''
      for (const cue of Array.from(el.querySelectorAll('.tp-stage-cue'))) {
        const ms = pauseCueMs(cue.textContent || '')
        if (ms === null) continue
        const at = blockText.indexOf(cue.textContent || '')
        const wordsBefore = at > 0 ? blockText.slice(0, at).replace(/\[[^\]]*\]/g, '').trim() : ''
        if (wordsBefore) pauseAfterBlockMs += ms
        else {
          // A pause written before this line ends the unfinished sentence above it
          flushCarry()
          pendingPauseMs += ms
        }
      }

      const text = spokenTextOf(el, performs)
      if (!text) { if (pauseAfterBlockMs) flushCarry(); pendingPauseMs += pauseAfterBlockMs; continue }

      const held = takeCarry()
      // A cue on its own line belongs to the line it colours, so that line is the one highlighted
      const owner: HTMLElement = held && !isOnlyCues(held.text) ? held.el : el
      const joined = held ? `${held.text} ${text}` : text
      const sentences = splitSentences(joined).filter(x => x.trim())
      sentences.forEach((sentence, i) => {
        const last = i === sentences.length - 1
        const el0 = i === 0 ? owner : el
        // An unfinished last sentence waits for the next line, unless a pause follows it
        if (last && !endsSentence(sentence) && !pauseAfterBlockMs && (tag === 'p' || tag === 'li')) carry = { text: sentence, el: el0 }
        else pushSentence(sentence, el0)
      })
      pendingPauseMs += pauseAfterBlockMs
    }
    flushCarry()

    // Save last section
    if (currentSectionSentences.length > 0) {
      sections.push({ heading: currentHeading, headingId: currentHeadingId, sentences: currentSectionSentences })
    }

    return { doc: { sections, allSentences, sectionMap, pauseBeforeMs }, owners }
  }

  function prepareTTSDocument(): void {
    if (!ttsService || !contentArea) return

    ttsService.setLanguage(scriptReadAloudLanguage())
    ttsService.setPronunciations(settings.ttsPronunciations)

    const { doc, owners } = readTTSDocument(contentArea, ttsService.getState().engineName)
    const { allSentences } = doc
    ttsSentenceElements = owners
    ttsSentencePlaces = placesIn(contentArea, allSentences, ttsSentenceElements)
    ttsSpokenSentences = allSentences
    ttsSpokenPath = currentSourcePath()
    debugLog('[TTS] Sentences to speak', allSentences)
    ttsService.setDocument(doc)
    ttsTotalSentences = allSentences.length
  }

  /**
   * The note was saved while it was being read: the page was rendered again, so every block the
   * reading knew is gone, and with it the highlight and the scroll (Américo, 2026-12-18, ISC-250).
   * The reading goes on with the words it started with; only their places are found again.
   */
  function refindTTSSentences(): void {
    if (!ownsTTS()) { mirrorTTSHighlight(); return }
    if (!ttsService || !contentArea || ttsService.getState().playbackState === 'idle') return
    if (!ttsSpokenSentences.length || ttsSpokenPath !== currentSourcePath()) return
    const { doc, owners } = readTTSDocument(contentArea, ttsService.getState().engineName)
    const at = followSentences(ttsSpokenSentences, doc.allSentences)
    if (!at.length) return
    ttsSentenceElements = at.map(i => owners[i])
    ttsSentencePlaces = placesIn(contentArea, ttsSpokenSentences, ttsSentenceElements)
    highlightTTSSentence(ttsCurrentSentence)
  }

  /**
   * While a script floats, the floating view is the one being read (on the Elgato Prompter), so
   * read-aloud must run there: its highlight and scroll move that window. The main view's buttons
   * and its Jump to Section right-click called the main view's own read-aloud directly, so the main
   * window read and scrolled while the Elgato stayed on sentence 1 (Américo, 2026-11-25, ISC-144).
   * Returns true when the command went to the floating view; this view's own read-aloud stops.
   */
  function sendTTSToFloating(type: string, detail?: unknown): boolean {
    if (ownsTTS()) return false
    // Stop only this view's own service. ttsPlaybackState here mirrors the floating view's, and
    // the shared stop forwards a stop that reset the floating reading to sentence 1 before the real
    // command arrived: pause restarted the script, next/previous fell silent (Fable, 2026-11-25).
    if (ttsService && ttsService.getState().playbackState !== 'idle') {
      ttsService.stop()
      clearTTSHighlight()
    }
    plugin.floatingSession.forward(type, detail)
    return true
  }

  async function toggleTTS(): Promise<void> {
    if (sendTTSToFloating('teleprompter:tts-toggle')) return
    // Read-aloud drives the scroll itself: a countdown left running would start autoscroll later (ISC-161).
    cancelCountdown('read-aloud started')
    clearTTSError()
    phoneLog(`toggleTTS state=${ttsPlaybackState} initialized=${ttsInitialized} engine=${settings.ttsEngine}`)
    // Starting from idle also picks up a voice, model or engine changed in settings
    if (!ttsInitialized || ttsPlaybackState === 'idle') {
      await initTTS()
      phoneLog(`initTTS done engine=${ttsService?.getState().engineName ?? 'none'}`)
    }

    if (!ttsService) { phoneLog('no ttsService'); return }

    if (ttsPlaybackState === 'idle') {
      // Prepare document and start
      prepareTTSDocument()
      phoneLog(`document prepared sentences=${ttsService.getState().totalSentences}`)

      // Stop auto-scroll if playing
      if (isPlaying) {
        isPlaying = false
        broadcastState({ isPlaying })
      }

      // Reading starts at the first sentence, wherever the page was: a take open elsewhere ends here.
      takeTracker.discard()
      await ttsService.play()
      phoneLog(`play returned state=${ttsPlaybackState}`)
      // A first sentence that failed left the reading paused: the clock must not run on it
      if (ttsService.getState().playbackState === 'playing') startSession()
    } else {
      await ttsService.togglePlayPause()
      if (ttsPlaybackState === 'playing') startSession()
      else pauseSession()
    }
  }

  function stopTTS(): void {
    clearTTSError()
    if (!ownsTTS()) {
      plugin.floatingSession.forward('teleprompter:tts-stop')
      // This view's own service is not the reader. Stop it only if it somehow runs; its idle
      // state stays here (see onStateChange in initTTS).
      if (ttsService && ttsService.getState().playbackState !== 'idle') ttsService.stop()
      clearTTSHighlight()
      return
    }
    ttsService?.stop()
    clearTTSHighlight()
  }

  async function ttsNextSentence(): Promise<void> {
    if (sendTTSToFloating('teleprompter:tts-next-sentence')) return
    await ttsService?.nextSentence()
  }

  async function ttsPrevSentence(): Promise<void> {
    if (sendTTSToFloating('teleprompter:tts-prev-sentence')) return
    await ttsService?.previousSentence()
  }

  /** Say the current sentence again from its start (paused reading resumes with it). */
  async function ttsRepeat(): Promise<void> {
    if (sendTTSToFloating('teleprompter:tts-repeat')) return
    clearTTSError()
    await ttsService?.repeatCurrent()
  }

  /** Loop on: the current sentence is read over and over until loop is turned off. */
  function ttsToggleLoop(): void {
    if (sendTTSToFloating('teleprompter:tts-loop-toggle')) return
    ttsLoop = !ttsLoop
    ttsService?.setLoop(ttsLoop)
    // Shared even before a service exists, so the other view's button shows it
    broadcastState({ ttsLoop })
  }

  /** The style reached this view (plugin.setReadingStyle saved it): the reading follows at once. */
  function applyReadingStyle(style: ReadingStyle): void {
    ttsStyle = style
    ttsService?.setReadingStyle(style)
    broadcastState({ ttsStyle })
  }

  // Each change lands in settings at once and on disk once the slider settles (W1 #3).
  const rememberTTSRate = createRateMemory(settings, () => { void plugin?.saveSettings() })

  function onTTSRateChange(): void {
    ttsService?.setRate(ttsRate)
    // Saved, or the floating view's first read and an engine rebuilt after a voice change start
    // from the old speed in settings (W1 #3).
    rememberTTSRate(ttsRate)
    broadcastState({ ttsRate })
  }

  function toggleTTSControls(): void {
    showTTSControls = !showTTSControls
    // While a script floats this view never started its own engine, so the panel had no voice list to
    // choose from. initTTS is idempotent: opening the panel loads the voices (list item #7, ISC-154).
    if (showTTSControls) void initTTS()
  }

  /**
   * While a script floats, the floating view reads and this one shows the same page: its highlight
   * lives in that window, so without this the main window scrolled along with nothing lit (Américo,
   * 2026-12-18, ISC-250). The same note gives the same sentences; if the counts differ, nothing is lit
   * rather than the wrong line.
   */
  function mirrorTTSHighlight(): void {
    if (!contentArea || ownsTTS()) return
    if (ttsPlaybackState === 'idle' || plugin.floatingSession.notePath !== currentSourcePath()) {
      clearTTSHighlight()
      ttsSentenceElements = []
      return
    }
    if (ttsSpokenSentences.length !== ttsTotalSentences || !ttsSentenceElements[ttsCurrentSentence]?.isConnected) {
      const { doc, owners } = readTTSDocument(contentArea, ttsService?.getState().engineName ?? '')
      ttsSpokenSentences = doc.allSentences
      ttsSpokenPath = currentSourcePath()
      ttsSentenceElements = owners
      ttsSentencePlaces = placesIn(contentArea, doc.allSentences, owners)
    }
    if (ttsSpokenSentences.length === ttsTotalSentences) highlightTTSSentence(ttsCurrentSentence)
    else clearTTSHighlight()
  }

  function highlightTTSSentence(index: number): void {
    if (!contentArea) return

    // Remove previous highlight — CSS class only, zero DOM mutation
    clearTTSHighlight()

    // Direct element lookup from DOM extraction map
    const el = ttsSentenceElements[index]
    if (el) {
      el.classList.add('tp-tts-active-sentence')
      // Only the sentence is painted when its words are found; the class still marks its block
      const place = ttsSentencePlaces[index]
      const range = place ? rangeOf(contentArea, el, place) : null
      ttsActiveRange = range
      el.classList.toggle('tp-tts-sentence-painted', range !== null && paintRange(range))
    }
  }

  function clearTTSHighlight(): void {
    if (!contentArea) return
    clearPaint(contentArea)
    ttsActiveRange = null
    // CSS class only — no DOM mutation, no normalize(), no crash risk
    const highlighted = Array.from(contentArea.querySelectorAll('.tp-tts-active-sentence'))
    for (const el of highlighted) {
      el.classList.remove('tp-tts-active-sentence', 'tp-tts-sentence-painted')
    }
  }

  function scrollToTTSSentence(index: number): void {
    if (!contentArea) return

    const activeEl = contentArea.querySelector('.tp-tts-active-sentence')
    if (!activeEl) return

    // Scroll to place the sentence at the eyeline position
    const containerRect = contentArea.getBoundingClientRect()
    const elementRect = (ttsActiveRange ?? activeEl).getBoundingClientRect()
    const eyelineOffset = containerRect.height * (eyelinePosition / 100)
    const targetScroll = contentArea.scrollTop + (elementRect.top - containerRect.top) - eyelineOffset

    contentArea.scrollTo({
      top: Math.max(0, targetScroll),
      behavior: 'smooth'
    })

    // Update scroll tracking
    scrollPosition = contentArea.scrollTop
    const scrollableHeight = contentArea.scrollHeight - contentArea.clientHeight
    scrollPercentage = scrollableHeight > 0
      ? Math.round((contentArea.scrollTop / scrollableHeight) * 100)
      : 0
  }

  function togglePin() {
    isPinned = !isPinned

    if (isPinned) {
      // Pin the current note
      const activeFile = app.workspace.getActiveFile()
      pinnedNotePath = activeFile?.path || null
      debugLog(`[Pin] Note pinned: ${currentFileName}`)
    } else {
      // Unpin and reload current active note
      pinnedNotePath = null
      debugLog('[Pin] Note unpinned')
      loadActiveNote()
    }
    broadcastState({ isPinned })
  }

  /** Pixels below the top of the visible area where the reader's eye is. */
  function readingOffset(): number {
    return contentArea ? contentArea.clientHeight * eyelinePosition / 100 : 0
  }

  /** The word the reader is on. The very top and very bottom are exact, whatever the eyeline says. */
  function readingWordIndex(words: ReturnType<typeof renderedWords>): number {
    if (!contentArea || contentArea.scrollTop <= 1) return 0
    if (contentArea.scrollTop + contentArea.clientHeight >= contentArea.scrollHeight - 2) return words.length - 1
    return wordAtViewportOffset(contentArea, words, readingOffset())
  }

  function currentPassageAnchor(): ReturnType<typeof makeAnchor> | null {
    if (!contentArea) return null
    const words = renderedWords(contentArea)
    return words.length > 0 ? makeAnchor(words.map(w => w.value), readingWordIndex(words)) : null
  }

  /**
   * The words of this view and the line each sits on, kept between scroll events: the floating view
   * reads it on every one and the main view on every report (ISC-142). Rebuilt when the box changes
   * size, the text reflows, the script is rendered again, or voice wraps or unwraps its word spans,
   * which widen each word and can move a wrap without changing the height.
   */
  interface PassageLayout {
    epoch: number
    width: number
    height: number
    scrollHeight: number
    words: ReturnType<typeof renderedWords>
    values: string[]
    table: LineTable
  }
  let passageEpoch = 0
  let passageCache: PassageLayout | null = null

  function passageLayout(): PassageLayout | null {
    if (!contentArea) return null
    const cached = passageCache
    if (
      cached &&
      cached.epoch === passageEpoch &&
      cached.width === contentArea.clientWidth &&
      cached.height === contentArea.clientHeight &&
      cached.scrollHeight === contentArea.scrollHeight &&
      // A rewrite the epoch missed replaces the text nodes: words cut loose from the page measure as zero.
      [0, cached.words.length >> 1, cached.words.length - 1].every(i => cached.words[i]?.node.isConnected ?? true)
    ) {
      return cached
    }
    const words = renderedWords(contentArea)
    passageCache = {
      epoch: passageEpoch,
      width: contentArea.clientWidth,
      height: contentArea.clientHeight,
      scrollHeight: contentArea.scrollHeight,
      words,
      values: words.map(w => w.value),
      table: lineTable(contentArea, words),
    }
    return passageCache
  }

  function saveNotePosition(): void {
    if (notePositionTimer) clearTimeout(notePositionTimer)
    notePositionTimer = null
    const path = isPinned && pinnedNotePath ? pinnedNotePath : currentNotePath
    const positions = plugin?.settings?.notePositions
    if (!contentArea || !path || !positions) return
    // A view being closed, or a tab in the background, reads as scrolled to the top: that is not a place
    if (!contentArea.isConnected || contentArea.clientHeight === 0) return
    // While a floating window is open the reader is there; this view's scroll says nothing
    if (!isFloating && plugin.floatingSession.active) return
    const words = renderedWords(contentArea)
    if (words.length === 0) return
    const before = positions[path]?.wordIndex ?? 0
    const index = readingWordIndex(words)
    if (index === before) return
    rememberPosition(positions, path, makeAnchor(words.map(w => w.value), index), Date.now())
    void plugin.saveSettings()
  }

  /** Images and embedded notes load after the text and push it down, so the place is set again once. */
  function placeAgainAfterLateContent(place: () => void): void {
    if (!contentArea?.querySelector('img, .embedded-note') && !content.includes('![[')) return
    const scheduledFor = currentSourcePath()
    setTimeout(() => {
      // The reader may have moved to another note, and this place belongs to the one it was set for
      if (currentSourcePath() !== scheduledFor) return
      if (!isPlaying && !voiceTrackingActive) place()
    }, 400)
  }

  async function restoreNotePosition(path: string): Promise<void> {
    placeAfterRender = null
    await tick()
    if (!contentArea) return
    const saved = plugin?.settings?.notePositions?.[path]
    if (!saved) {
      contentArea.scrollTop = 0
      return
    }
    const place = (): void => {
      if (!contentArea) return
      const words = renderedWords(contentArea)
      const index = resolveAnchor(saved, words.map(w => w.value))
      contentArea.scrollTop = scrollTopForWord(contentArea, words, index, readingOffset())
    }
    // A view that has just opened may not be laid out yet, and its first render may still be coming,
    // so the render below runs this too once the new words are on screen.
    placeAfterRender = place
    place()
    placeAgainAfterLateContent(place)
    debugLog(`[Scroll] Restored position for ${path}: ${contentArea?.scrollTop}px`)
  }

  async function reloadPromptedNote(): Promise<void> {
    // Read-aloud is walking the old text; it picks up the edit when it stops
    if (ttsPlaybackState !== 'idle') {
      refreshAfterReadAloud = true
      return
    }
    const file = currentSourceFile()
    if (!file || !isTextScript(file.extension)) return
    const path = file.path
    const fileContent = await app.vault.cachedRead(file)
    if (path !== currentSourcePath()) return
    const result = removeYAMLFrontmatter(fileContent)
    await applyContentKeepingPlace(removeReferencesSection(result.content), result.linesRemoved)
  }

  /**
   * Swap the script's text with the reader staying on the same passage. Rendering replaces every
   * word on screen, spans included, so a running voice session is pointed at the new ones.
   */
  async function applyContentKeepingPlace(nextContent: string, linesRemoved: number): Promise<void> {
    yamlLineOffset = linesRemoved
    if (nextContent === content) return
    if (!contentArea) {
      content = nextContent
      return
    }
    const oldWords = renderedWords(contentArea)
    const oldValues = oldWords.map(w => w.value)
    const readingIndex = readingWordIndex(oldWords)
    const voice = ownsVoice() && voiceTrackingActive ? voiceTrackingService : null
    const voiceIndex = voice ? voice.getCurrentWordIndex() : 0

    isProgrammaticJump = true
    content = nextContent
    await tick()
    if (!contentArea) return

    const newWords = renderedWords(contentArea)
    const newValues = newWords.map(w => w.value)
    const map = alignWords(oldValues, newValues)
    const place = (): void => {
      if (!contentArea) return
      const words = renderedWords(contentArea)
      contentArea.scrollTop = scrollTopForWord(contentArea, words, mapWordIndex(map, readingIndex, words.length), readingOffset())
    }
    place()
    placeAgainAfterLateContent(place)
    rehearsalStartWordIndex = mapWordIndex(map, rehearsalStartWordIndex, newValues.length)
    voice?.rebind(contentArea, mapWordIndex(map, voiceIndex, newValues.length))
    // Rebinding wraps the new words in voice spans, after the render's own epoch bump.
    passageEpoch++
    setTimeout(() => { isProgrammaticJump = false }, 100)
    debugLog(`[LiveRefresh] ${oldValues.length} -> ${newValues.length} words`)
  }

  function refreshPinnedNote() {
    if (!isPinned || !pinnedNotePath) return
    void reloadPromptedNote()
  }

  // An edit that arrived during read-aloud applies when it stops
  $effect(() => {
    if (ttsPlaybackState === 'idle' && refreshAfterReadAloud) {
      refreshAfterReadAloud = false
      void reloadPromptedNote()
    }
  })

  // Hold the screen awake while reading, without touching a hold the reader asked for
  $effect(() => {
    const reading = isPlaying || (voiceTrackingActive && ownsVoice()) || ttsPlaybackState === 'playing'
    untrack(() => {
      const action = wakeHoldAction({
        enabled: plugin?.settings?.keepAwake === true,
        reading,
        held: isKeepAwake,
        heldAutomatically: wakeHoldIsAutomatic,
      })
      if (action === 'start') {
        startKeepAwake()
        wakeHoldIsAutomatic = isKeepAwake
      } else if (action === 'stop') {
        toggleKeepAwake()
      }
    })
  })

  function toggleKeepAwake() {
    wakeHoldIsAutomatic = false
    if (isKeepAwake) {
      screenHold.stop()
      isKeepAwake = false
      debugLog("[KeepAwake] Screen sleep prevention stopped")
    } else {
      isKeepAwake = screenHold.start()
      if (!isKeepAwake) console.error("[KeepAwake] This device cannot hold the screen on")
      else debugLog("[KeepAwake] Screen sleep prevention started")
    }
    broadcastState({ isKeepAwake })
  }

  function stopKeepAwake() {
    if (isKeepAwake) {
      screenHold.stop()
      isKeepAwake = false
    }
  }

  // Start keep awake (enable screen sleep prevention)
  function startKeepAwake() {
    if (!isKeepAwake) {
      toggleKeepAwake()
    }
  }

  function toggleFullScreen() {
    isFullScreen = !isFullScreen
    debugLog(`[FullScreen] ${isFullScreen ? 'Enabled' : 'Disabled'}`)
    broadcastState({ isFullScreen })
  }

  function handleFullScreenKeyPress(e: KeyboardEvent) {
    // Show controls temporarily when holding Ctrl key in full-screen mode
    if (isFullScreen && (e.key === 'Control' || e.key === 'Meta')) {
      showControlsTemporarily = true
    }
  }

  function handleFullScreenKeyRelease(e: KeyboardEvent) {
    // Hide controls when releasing Ctrl key
    if (e.key === 'Control' || e.key === 'Meta') {
      showControlsTemporarily = false
    }
  }

  function increaseLineHeight() {
    if (lineHeight < 3.0) {
      lineHeight = Math.round((lineHeight + 0.1) * 10) / 10 // Round to 1 decimal
      debugLog(`[LineHeight] Increased to ${lineHeight}`)
      broadcastState({ lineHeight })
    }
  }

  function decreaseLineHeight() {
    if (lineHeight > 1.0) {
      lineHeight = Math.round((lineHeight - 0.1) * 10) / 10 // Round to 1 decimal
      debugLog(`[LineHeight] Decreased to ${lineHeight}`)
      broadcastState({ lineHeight })
    }
  }

  function increasePaddingVertical() {
    if (paddingVertical < 100) {
      paddingVertical += 5
      paddingTop = paddingVertical
      paddingBottom = paddingVertical
      debugLog(`[Padding] Vertical increased to ${paddingVertical}px`)
      broadcastState({ paddingTop, paddingBottom })
    }
  }

  function decreasePaddingVertical() {
    if (paddingVertical > 0) {
      paddingVertical -= 5
      paddingTop = paddingVertical
      paddingBottom = paddingVertical
      debugLog(`[Padding] Vertical decreased to ${paddingVertical}px`)
      broadcastState({ paddingTop, paddingBottom })
    }
  }

  function increasePaddingHorizontal() {
    if (paddingHorizontal < 200) {
      paddingHorizontal += 10
      paddingRight = paddingHorizontal
      paddingLeft = paddingHorizontal
      debugLog(`[Padding] Horizontal increased to ${paddingHorizontal}px`)
      broadcastState({ paddingRight, paddingLeft })
    }
  }

  function decreasePaddingHorizontal() {
    if (paddingHorizontal > 0) {
      paddingHorizontal -= 10
      paddingRight = paddingHorizontal
      paddingLeft = paddingHorizontal
      debugLog(`[Padding] Horizontal decreased to ${paddingHorizontal}px`)
      broadcastState({ paddingRight, paddingLeft })
    }
  }

  // Color preset functions
  function applyColorPreset(preset: string) {
    switch (preset) {
      case 'dark':
        textColor = '#e0e0e0'
        backgroundColor = '#1e1e1e'
        debugLog(`[Color] Applied preset: Dark Mode`)
        break
      case 'light':
        textColor = '#2e2e2e'
        backgroundColor = '#f5f5f5'
        debugLog(`[Color] Applied preset: Light Mode`)
        break
      case 'black':
        textColor = '#ffffff'
        backgroundColor = '#000000'
        debugLog(`[Color] Applied preset: Pure Black`)
        break
      case 'high-contrast':
        textColor = '#ffffff'
        backgroundColor = '#000000'
        debugLog(`[Color] Applied preset: High Contrast`)
        break
      case 'sepia':
        textColor = '#5c4a2f'
        backgroundColor = '#f4ecd8'
        debugLog(`[Color] Applied preset: Sepia`)
        break
      case 'green-on-black':
        textColor = '#33ff33'
        backgroundColor = '#000000'
        debugLog(`[Color] Applied preset: Green on Black (Terminal)`)
        break
      case 'amber-on-black':
        textColor = '#ffb000'
        backgroundColor = '#000000'
        debugLog(`[Color] Applied preset: Amber on Black (Retro)`)
        break
    }
    broadcastState({ textColor, backgroundColor })
  }

  function setTextColor(color: string) {
    textColor = color
    debugLog(`[Color] Text color set to ${color}`)
    broadcastState({ textColor })
  }

  function setBackgroundColor(color: string) {
    backgroundColor = color
    debugLog(`[Color] Background color set to ${color}`)
    broadcastState({ backgroundColor })
  }

  // Font family preset functions
  function applyFontPreset(preset: string) {
    switch (preset) {
      case 'system':
        fontFamily = 'inherit'
        debugLog(`[Font] Applied preset: System Default`)
        break
      case 'sans':
        fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
        debugLog(`[Font] Applied preset: Sans-serif`)
        break
      case 'serif':
        fontFamily = 'Georgia, "Times New Roman", Times, serif'
        debugLog(`[Font] Applied preset: Serif`)
        break
      case 'mono':
        fontFamily = '"Courier New", Courier, Monaco, "Lucida Console", monospace'
        debugLog(`[Font] Applied preset: Monospace`)
        break
      case 'readable':
        fontFamily = 'Verdana, Tahoma, "DejaVu Sans", sans-serif'
        debugLog(`[Font] Applied preset: Readable`)
        break
      case 'slab':
        fontFamily = '"Courier New", "Rockwell", "Courier", monospace'
        debugLog(`[Font] Applied preset: Slab Serif`)
        break
    }
    broadcastState({ fontFamily })
  }

  function setFontFamily(family: string) {
    fontFamily = family
    showFontFamilyList = false
    debugLog(`[Font] Font family set to ${family}`)
    broadcastState({ fontFamily })
  }

  // Flip control functions
  function toggleFlipHorizontal() {
    flipHorizontal = !flipHorizontal
    debugLog(`[Flip] Horizontal flip: ${flipHorizontal ? 'ON' : 'OFF'}`)
    broadcastState({ flipHorizontal })
  }

  function toggleFlipVertical() {
    flipVertical = !flipVertical
    debugLog(`[Flip] Vertical flip: ${flipVertical ? 'ON' : 'OFF'}`)
    broadcastState({ flipVertical })
  }

  function setFlipHorizontal(value: boolean) {
    flipHorizontal = value
    debugLog(`[Flip] Horizontal flip set to: ${value ? 'ON' : 'OFF'}`)
    broadcastState({ flipHorizontal })
  }

  function setFlipVertical(value: boolean) {
    flipVertical = value
    debugLog(`[Flip] Vertical flip set to: ${value ? 'ON' : 'OFF'}`)
    broadcastState({ flipVertical })
  }

  // View mode control functions (for Stream Deck)
  function toggleViewMode() {
    viewMode = viewMode === 'rendered' ? 'plain' : 'rendered'
    debugLog(`[ViewMode] Switched to: ${viewMode}`)
    broadcastState({ viewMode })
  }

  function setViewMode(mode: 'rendered' | 'plain') {
    viewMode = mode
    debugLog(`[ViewMode] Set to: ${mode}`)
    broadcastState({ viewMode })
  }

  // Check if we're in a popout window (detached)
  function isInPopoutWindow(): boolean {
    // Get the ACTUAL window from the mounted DOM element, not from props
    // This is critical because props are set before the element is in the popout DOM
    const currentWindow = teleprompterContainer?.ownerDocument?.defaultView

    // Get the main Obsidian window from the workspace container
    // app.workspace.containerEl is ALWAYS in the main window
    const mainWindow = app.workspace.containerEl.ownerDocument.defaultView

    // If we don't have a container yet, we can't determine - assume main window
    if (!currentWindow) {
      return false
    }

    // Compare window objects - if different, we're in a popout
    return currentWindow !== mainWindow
  }

  // Detach function (open teleprompter in a popout window, or close if already detached)
  function detachWindow() {
    // If already in a popout window, close it instead
    if (isInPopoutWindow()) {
      debugLog('[Detach] Already in popout window - closing')
      // Get the actual window from the DOM element
      const currentWindow = teleprompterContainer?.ownerDocument?.defaultView
      if (currentWindow) {
        currentWindow.close()
      }
      return
    }

    debugLog('[Detach] Opening teleprompter in popout window')
    try {
      // Use openPopoutLeaf() which is specifically designed for popout windows
      // This is more reliable than getLeaf('window') as it properly initializes the window context
      const leaf = app.workspace.openPopoutLeaf()
      if (leaf) {
        leaf.setViewState({
          type: 'teleprompter-plus-view',
          active: true
        })
        debugLog('[Detach] Popout window opened successfully')
      }
    } catch (error) {
      // Fallback to new tab if popout fails (e.g., on mobile)
      debugLog('[Detach] Popout failed, falling back to new tab:', error)
      const leaf = app.workspace.getLeaf('tab')
      if (leaf) {
        leaf.setViewState({
          type: 'teleprompter-plus-view',
          active: true
        })
        debugLog('[Detach] Fallback: New tab opened')
      }
    }
  }

  // ==========================================================================
  // Floating window: the pop-out, on top of everything, optionally click-through
  // ==========================================================================

  /** This view as the command rule in commands.ts sees it. */
  function commandView(): CommandView {
    return { isFloating, floatingActive: plugin.floatingSession.active, canFloat: floatSupported }
  }

  /** The voice service is shared. While a script floats it belongs to that view, whatever this one mirrors. */
  function ownsVoice(): boolean {
    return ownsScript(commandView())
  }

  /**
   * Read-aloud follows the same rule. While a script floats, the floating view reads (on the
   * Elgato): the main window acts as its remote, forwarding commands, and never drives or shares
   * its own read-aloud service, whatever its controls mirror (W1 #4).
   */
  function ownsTTS(): boolean {
    return ownsScript(commandView())
  }

  /** Asked from any view. The script, its place and a running voice all move to the floating view. */
  function toggleFloatingHideFromShare(): void {
    floatingHideFromShare = !floatingHideFromShare
    floatingController?.setHideFromShare(floatingHideFromShare)
    plugin.settings.floatingHideFromShare = floatingHideFromShare
    void plugin.saveSettings()
  }

  /**
   * Closing a pop-out goes through its leaf. Obsidian's pop-outs ignore window.close() (measured
   * 2026-11-05: the window stays open with closed === false); detaching the last leaf closes them.
   */
  function closeOwnLeaf(): void {
    const own = teleprompterContainer
    app.workspace.iterateAllLeaves((leaf) => {
      if (own && leaf.view.containerEl.contains(own)) leaf.detach()
    })
  }

  async function toggleFloating() {
    if (isFloating) {
      plugin.floatingSession.close()
      return
    }
    if (plugin.floatingSession.active) {
      plugin.floatingSession.close()
      return
    }
    if (!floatSupported) return

    const scrollable = contentArea ? contentArea.scrollHeight : 0
    const request: FloatRequest = {
      notePath: currentSourcePath(),
      scrollRatio: contentArea && scrollable > 0 ? contentArea.scrollTop / scrollable : 0,
      anchor: currentPassageAnchor(),
      startVoice: isVoiceEngaged({ active: voiceTrackingActive, status: voiceTrackingStatus }),
    }
    // Only one view can follow the voice. Stop it here; the floating view starts it again.
    if (request.startVoice) void toggleVoiceTracking()

    if (isInPopoutWindow()) {
      void beginFloating(request)
      return
    }
    plugin.floatingSession.request(request)
    const leaf = app.workspace.openPopoutLeaf()
    await leaf.setViewState({ type: 'teleprompter-plus-view', active: true })
    // The new view claims the request as it mounts. One left over must not hijack a later pop-out.
    if (plugin.floatingSession.takeRequest()) {
      new Notice('Could not open the floating window. Please try again.')
    }
  }

  async function beginFloating(request: FloatRequest) {
    const win = getActualWindow()
    if (request.notePath) {
      isPinned = true
      pinnedNotePath = request.notePath
      plugin.floatingSession.setNote(request.notePath)
      await openFile(request.notePath)
    }

    const electronWindow = electronWindowOf(win)
    if (electronWindow) {
      const displays = connectedDisplays()
      const placement = floatingPlacement(displays, {
        preferPrompter: plugin.settings.floatingPreferPrompter ?? true,
        savedBounds: plugin.settings.floatingBounds,
        seeThroughPercent: floatingSeeThrough,
        prompterSeeThroughPercent: floatingPrompterSeeThrough,
        prompterSize: plugin.settings.floatingPrompterSize,
      })
      floatingOnPrompter = placement.onPrompter
      floatingHasPrompter = findPrompterDisplay(displays) !== null
      const controller = new FloatingWindowController(electronWindow, {
        isMac: Platform.isMacOS,
        mainWindow: electronWindowOf(app.workspace.containerEl.ownerDocument.defaultView),
        seeThroughPercent: placement.seeThroughPercent,
        bounds: placement.bounds,
        onLockChange: (locked) => {
          floatingLocked = locked
          plugin.floatingSession.notify()
        },
      })
      controller.enter()
      controller.setHideFromShare(floatingHideFromShare)
      floatingController = controller
      isFloating = true
      // Capture the leaf now: once this view is destroyed (plugin reload or update) its element is
      // gone and closeOwnLeaf finds nothing, so the window could not be closed (ISC-155).
      let ownLeaf: { detach: () => void } | null = null
      app.workspace.iterateAllLeaves((leaf) => {
        if (teleprompterContainer && leaf.view.containerEl.contains(teleprompterContainer)) ownLeaf = leaf
      })
      const capturedLeaf = ownLeaf as { detach: () => void } | null
      plugin.floatingSession.attach(
        controller,
        () => (capturedLeaf ? capturedLeaf.detach() : closeOwnLeaf()),
        (type, detail) => win.dispatchEvent(new (win as Window & typeof globalThis).CustomEvent(type, { detail }))
      )
      floatingBoundsTimer = {
        win,
        id: win.setInterval(() => {
          syncFloatingDisplay()
          saveFloatingBounds()
        }, 2000),
      }
    } else {
      new Notice('Floating is not available on this Obsidian version. Opened as a plain window.')
    }

    await waitForScriptLayout(win)
    if (contentArea) {
      const words = renderedWords(contentArea)
      contentArea.scrollTop = request.anchor && words.length > 0
        ? scrollTopForWord(contentArea, words, resolveAnchor(request.anchor, words.map(w => w.value)), readingOffset())
        : request.scrollRatio * contentArea.scrollHeight
    }
    if (request.startVoice) await toggleVoiceTracking()
  }

  /** The script renders after the note loads; its place can only be restored once it has height. */
  async function waitForScriptLayout(win: Window) {
    await tick()
    for (let attempt = 0; attempt < 20; attempt++) {
      if (contentArea && contentArea.scrollHeight > contentArea.clientHeight) return
      await new Promise(resolve => win.setTimeout(resolve, 50))
    }
  }

  /** One button between the Prompter and the main screen, for the times the script belongs over a call. */
  function togglePrompterPlacement() {
    if (!floatingController) return
    plugin.settings.floatingPreferPrompter = !floatingOnPrompter
    void plugin.saveSettings()
    const placement = floatingPlacement(connectedDisplays(), {
      preferPrompter: plugin.settings.floatingPreferPrompter,
      savedBounds: plugin.settings.floatingBounds,
      seeThroughPercent: floatingSeeThrough,
      prompterSeeThroughPercent: floatingPrompterSeeThrough,
      prompterSize: plugin.settings.floatingPrompterSize,
      // "Move to main screen" means the primary display, wholly inside it (ISC-212).
      toMainScreen: true,
    })
    floatingOnPrompter = placement.onPrompter
    floatingController.setSeeThrough(placement.seeThroughPercent)
    floatingController.moveTo(placement.bounds ?? DEFAULT_FLOATING_BOUNDS)
  }

  /** A cable can move while floating. Without the Prompter the window must not stay stripped of controls. */
  function syncFloatingDisplay() {
    if (!floatingController) return
    const displays = connectedDisplays()
    floatingHasPrompter = findPrompterDisplay(displays) !== null
    const placement = placementAfterPrompterLost(displays, floatingOnPrompter, {
      savedBounds: plugin.settings.floatingBounds,
      seeThroughPercent: floatingSeeThrough,
    })
    if (!placement) return
    floatingOnPrompter = false
    floatingController.setSeeThrough(placement.seeThroughPercent)
    floatingController.moveTo(placement.bounds ?? DEFAULT_FLOATING_BOUNDS)
  }

  function saveFloatingBounds() {
    // On the Prompter only the size is kept, and the window is put back in the centre (ISC-146).
    // Being there says nothing about the main-screen position.
    if (floatingOnPrompter) {
      keepPrompterSizeCentered()
      return
    }
    const bounds = floatingController?.currentBounds()
    if (!bounds || JSON.stringify(bounds) === JSON.stringify(plugin.settings.floatingBounds)) return
    plugin.settings.floatingBounds = bounds
    void plugin.saveSettings()
  }

  function keepPrompterSizeCentered() {
    const bounds = floatingController?.currentBounds()
    const prompter = findPrompterDisplay(connectedDisplays())
    if (!bounds || !prompter) return
    const size = { width: bounds.width, height: bounds.height }
    const saved = plugin.settings.floatingPrompterSize
    if (!saved || saved.width !== size.width || saved.height !== size.height) {
      plugin.settings.floatingPrompterSize = size
      void plugin.saveSettings()
    }
    const centred = centeredOnPrompter(prompter.bounds, size)
    if (centred.x !== bounds.x || centred.y !== bounds.y) floatingController?.moveTo(centred)
  }

  function endFloating() {
    if (!floatingController) return
    saveFloatingBounds()
    if (floatingBoundsTimer) floatingBoundsTimer.win.clearInterval(floatingBoundsTimer.id)
    floatingBoundsTimer = null
    const controller = floatingController
    floatingController = null
    controller.exit()
    plugin.floatingSession.detach(controller)
    isFloating = false
    floatingLocked = false
  }

  /** The slider sets the see-through of the place the window is in: the Prompter keeps its own value. */
  function setFloatingSeeThrough(percent: number) {
    const value = clampSeeThrough(percent)
    if (floatingOnPrompter) {
      floatingPrompterSeeThrough = value
      plugin.settings.floatingPrompterSeeThrough = value
    } else {
      floatingSeeThrough = value
      plugin.settings.floatingSeeThrough = value
    }
    floatingController?.setSeeThrough(value)
    void plugin.saveSettings()
  }

  function retryFloatingVoice() {
    floatingVoiceError = null
    voiceErrorNotice?.hide()
    voiceTrackingStatus = 'off'
    void toggleVoiceTracking()
  }

  // Open file function (for Stream Deck)
  async function openFile(filePath: string) {
    debugLog(`[OpenFile] Opening file: ${filePath}`)
    const file = app.vault.getAbstractFileByPath(filePath)
    if (file && 'extension' in file && !isScriptFile(file as TFile)) {
      debugLog(`[OpenFile] Not a script, keeping the current one: ${filePath}`)
    } else if (file && 'extension' in file) {
      try {
        if (currentNotePath !== filePath) saveNotePosition()
        const script = await readScript(file as TFile)
        content = script.content
        yamlLineOffset = script.linesRemoved
        currentFileName = (file as TFile).basename
        currentNotePath = filePath
        hasUsedCountdown = false
        await restoreNotePosition(filePath)
        debugLog(`[OpenFile] Loaded: ${currentFileName}`)
      } catch (err) {
        debugLog(`[OpenFile] Error loading file: ${err}`)
      }
    } else {
      debugLog(`[OpenFile] File not found: ${filePath}`)
    }
  }

  // Text alignment functions
  function cycleTextAlignment() {
    const alignments: ('left' | 'center' | 'right' | 'rtl')[] = ['left', 'center', 'right', 'rtl']
    const currentIndex = alignments.indexOf(textAlignment)
    const nextIndex = (currentIndex + 1) % alignments.length
    textAlignment = alignments[nextIndex]
    debugLog(`[Alignment] Text alignment: ${textAlignment.toUpperCase()}`)
    broadcastState({ textAlignment })
  }

  function setTextAlignment(value: 'left' | 'center' | 'right' | 'rtl') {
    textAlignment = value
    debugLog(`[Alignment] Text alignment set to: ${value.toUpperCase()}`)
    broadcastState({ textAlignment })
  }

  // Scroll synchronization functions
  function toggleScrollSync() {
    scrollSyncEnabled = !scrollSyncEnabled
    debugLog(`[ScrollSync] Scroll synchronization: ${scrollSyncEnabled ? 'ENABLED' : 'DISABLED'}`)
  }

  function setScrollSync(value: boolean) {
    scrollSyncEnabled = value
    debugLog(`[ScrollSync] Scroll synchronization set to: ${value ? 'ENABLED' : 'DISABLED'}`)
  }

  // Minimap functions
  function toggleMinimap() {
    showMinimap = !showMinimap
    debugLog(`[Minimap] Minimap: ${showMinimap ? 'SHOWN' : 'HIDDEN'}`)
    broadcastState({ showMinimap })
  }

  function setMinimap(value: boolean) {
    showMinimap = value
    debugLog(`[Minimap] Minimap set to: ${value ? 'SHOWN' : 'HIDDEN'}`)
  }

  function handleMinimapClick(e: MouseEvent) {
    if (!contentArea || !minimapElement) return
    const box = minimapElement.getBoundingClientRect()
    if (!box.height) return
    const fraction = (e.clientY - box.top) / box.height
    // `seek: true` makes the floating script pause and cancel its countdown, as a click here does.
    if (forwardToFloating('teleprompter:set-scroll-percentage', { percentage: fraction * 100, seek: true })) return
    seekToFraction(fraction, 'Minimap')
  }

  // Progress indicator style functions
  function setProgressIndicatorStyle(style: 'progress-bar' | 'scrollbar' | 'none') {
    progressIndicatorStyle = style
    debugLog(`[ProgressIndicator] Style set to: ${style}`)
    broadcastState({ progressIndicatorStyle })
  }

  function cycleProgressIndicatorStyle() {
    const styles: ('progress-bar' | 'scrollbar' | 'none')[] = ['progress-bar', 'scrollbar', 'none']
    const currentIndex = styles.indexOf(progressIndicatorStyle)
    const nextIndex = (currentIndex + 1) % styles.length
    progressIndicatorStyle = styles[nextIndex]
    debugLog(`[ProgressIndicator] Cycled to: ${progressIndicatorStyle}`)
    broadcastState({ progressIndicatorStyle })
  }

  // Handle click on progress bar to jump to position
  function handleProgressBarClick(e: MouseEvent) {
    if (!contentArea) return
    const target = e.currentTarget as HTMLElement
    const rect = target.getBoundingClientRect()
    if (!rect.width) return
    const fraction = (e.clientX - rect.left) / rect.width
    if (forwardToFloating('teleprompter:set-scroll-percentage', { percentage: fraction * 100, seek: true })) return
    seekToFraction(fraction, 'ProgressBar')
  }

  function startResize(e: MouseEvent) {
    isResizing = true
    e.preventDefault()
    e.stopPropagation()
  }

  function handleMouseMove(e: MouseEvent) {
    if (isResizing) {
      // Get the panel's bounding rect to calculate relative position
      const panel = getActualDocument().querySelector('.navigation-panel') as HTMLElement
      if (panel) {
        const rect = panel.getBoundingClientRect()
        // For right-side panel, calculate width from right edge
        const newWidth = rect.right - e.clientX
        if (newWidth >= 150 && newWidth <= 600) {
          navigationWidth = newWidth
        }
      }
    }
  }

  function stopResize() {
    isResizing = false
  }

  function startDragEyeline(e: MouseEvent) {
    isDraggingIndicator = true
    e.preventDefault()
    e.stopPropagation()
  }

  function handleEyelineDrag(e: MouseEvent) {
    if (isDraggingIndicator && contentArea) {
      const containerRect = contentArea.getBoundingClientRect()
      if (!containerRect.height) return

      // Calculate position relative to viewport
      let yPos = e.clientY - containerRect.top

      // Clamp to container bounds
      yPos = Math.max(0, Math.min(containerRect.height, yPos))

      // Convert to percentage of visible content area
      eyelinePosition = (yPos / containerRect.height) * 100
    }
  }

  function stopDragEyeline() {
    isDraggingIndicator = false
  }

  // Focus management for keyboard shortcuts
  function handleTeleprompterFocus() {
    isTeleprompterFocused = true
    debugLog('[Focus] Teleprompter focused - keyboard shortcuts ACTIVE')
  }

  function handleTeleprompterBlur(event: FocusEvent) {
    isTeleprompterFocused = false
    debugLog('[Focus] Teleprompter unfocused - keyboard shortcuts INACTIVE')

    // Check if focus is moving to a child element (like a button)
    // If so, don't trigger auto-pause - user is just clicking controls
    const relatedTarget = event.relatedTarget as HTMLElement | null
    if (relatedTarget && teleprompterContainer?.contains(relatedTarget)) {
      debugLog('[AutoPause] Focus moved to child element, NOT pausing')
      return
    }

    // Auto-pause when user starts editing (clicks on editor). The clock pauses on the SESSION,
    // not on isPlaying — otherwise leaving to edit a note would stop the clock in scroll mode
    // and leave it running in voice mode, where isPlaying is already false.
    if (autoPauseOnEdit) {
      // Voice keeps listening and read-aloud keeps speaking after this click, so the clock comes
      // back with the next words heard or the next sentence read (list item #6, ISC-149).
      pausedForEdit = sessionState === 'running' && (voiceTrackingActive || ttsPlaybackState === 'playing')
      pauseSession()
    }
    if (autoPauseOnEdit) {
      // A countdown left running would start scrolling and take focus back from the editor.
      cancelCountdown('clicked outside to edit')
    }
    if (autoPauseOnEdit && isPlaying) {
      isPlaying = false
      debugLog('[AutoPause] Teleprompter paused - user clicked outside to edit')
    }
  }

  function focusTeleprompter() {
    if (teleprompterContainer) {
      teleprompterContainer.focus()
    }
  }

  /**
   * The keyboard button: it gives the prompter the keyboard (as it always did) and opens or closes the
   * list of shortcuts. When the prompter already had the keyboard the click used to change nothing
   * you could see, which read as a dead button (Américo, 2026-11-27).
   */
  function toggleShortcutsList() {
    focusTeleprompter()
    showShortcutsList = !showShortcutsList
    if (showShortcutsList) closeOtherPopups('shortcuts')
  }

  function unfocusTeleprompter() {
    if (teleprompterContainer) {
      teleprompterContainer.blur()
    }
  }

  // Auto-pause on edit controls
  function toggleAutoPauseOnEdit() {
    autoPauseOnEdit = !autoPauseOnEdit
    debugLog(`[AutoPause] Auto-pause on edit: ${autoPauseOnEdit ? 'ENABLED' : 'DISABLED'}`)
  }

  function setAutoPauseOnEdit(enabled: boolean) {
    autoPauseOnEdit = enabled
    debugLog(`[AutoPause] Auto-pause on edit set to: ${enabled ? 'ENABLED' : 'DISABLED'}`)
  }

  // Keyboard shortcuts
  // Get custom hotkeys from settings (with defaults)
  const customHotkeys = settings.customHotkeys || {
    ' ': 'togglePlay',
    'ArrowUp': 'speedUp',
    'ArrowDown': 'speedDown',
    'ArrowLeft': 'scrollUp',
    'ArrowRight': 'scrollDown',
    'Home': 'resetToTop',
    'n': 'toggleNavigation',
    'N': 'toggleNavigation',
    'j': 'nextSection',
    'k': 'prevSection',
    'p': 'cycleSpeedPreset',
    'f': 'toggleFullscreen',
    'e': 'toggleEyeline',
  }

  // Execute hotkey action
  /** After the page was moved by a key, pedal or Stream Deck: voice listens from where it landed. */
  function moveVoiceToReadingPosition(): void {
    if (!contentArea || !ownsVoice() || !voiceTrackingActive || !voiceTrackingService) return
    const words = renderedWords(contentArea)
    voiceTrackingService.seekToWord(wordAtViewportOffset(contentArea, words, readingOffset()))
  }

  /**
   * While a script floats, the main window is its remote: a key or button press there is sent to the
   * floating view, which owns the script on the Prompter. Without this, Reset, page turns, section
   * keys, number keys, the progress bar and the minimap moved only the main window (list item #4,
   * ISC-151). Returns true when the action was sent.
   */
  function forwardToFloating(type: string, detail?: unknown): boolean {
    if (ownsScript(commandView())) return false
    stopMirror()
    plugin.floatingSession.forward(type, detail)
    return true
  }

  function turnPage(direction: 1 | -1): void {
    if (!contentArea) return
    contentArea.scrollTop += direction * PAGE_TURN_SHARE * contentArea.clientHeight
    moveVoiceToReadingPosition()
  }

  function executeHotkeyAction(action: string): boolean {
    if (SCRIPT_HOTKEY_ACTIONS.has(action) && forwardToFloating('teleprompter:hotkey-action', { action })) return true
    switch (action) {
      case 'voiceResync':
        if (!voiceTrackingActive) return false
        voiceTrackingService?.forceResync()
        lastRecognizedText = ''
        bumpProgressEpoch()
        new Notice('Voice tracking: re-syncing — keep reading', 2000)
        debugLog('[Voice] Manual re-sync requested')
        return true
      case 'togglePlay':
        togglePlay()
        return true
      case 'speedUp':
        increaseSpeed()
        return true
      case 'speedDown':
        decreaseSpeed()
        return true
      case 'scrollUp':
        if (contentArea) contentArea.scrollTop -= 100
        return true
      case 'scrollDown':
        if (contentArea) contentArea.scrollTop += 100
        return true
      case 'pageDown':
        turnPage(1)
        return true
      case 'pageUp':
        turnPage(-1)
        return true
      case 'resetToTop':
        resetToTop()
        return true
      case 'toggleNavigation':
        toggleNavigation()
        return true
      case 'nextSection':
        jumpToNextSection()
        return true
      case 'prevSection':
        jumpToPreviousSection()
        return true
      case 'cycleSpeedPreset':
        cycleSpeedPreset()
        return true
      case 'toggleFullscreen':
        toggleFullScreen()
        return true
      case 'toggleEyeline':
        toggleEyeline()
        return true
      case 'toggleVoiceTracking':
        toggleVoiceTracking()
        return true
      case 'toggleTTS':
        void toggleTTS()
        return true
      default:
        return false
    }
  }

  function handleKeyPress(e: KeyboardEvent) {
    // Skip if typing in input fields
    const target = e.target as HTMLElement
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return

    // Handle Escape key globally - unfocus teleprompter and return to editor
    if (e.key === 'Escape') {
      showShortcutsList = false
      if (isTeleprompterFocused) {
        e.preventDefault()
        unfocusTeleprompter()
        debugLog('[Focus] Escape pressed - returning focus to editor')
      }
      return
    }

    // IMPORTANT: Only process other shortcuts if teleprompter is focused
    // This allows the user to edit notes without triggering teleprompter shortcuts
    if (!isTeleprompterFocused) {
      return // Don't handle shortcuts - user is editing their note
    }

    // Check custom hotkeys
    const action = hotkeyAction(e.key, customHotkeys, plugin?.settings?.pedalArrowKeys === true)
    if (action) {
      e.preventDefault()
      executeHotkeyAction(action)
      debugLog(`[Hotkey] ${e.key} -> ${action}`)
      return
    }

    // Voice tracking re-sync: press R while tracking to re-locate your place if it drifts
    // While a script floats its voice runs in the floating view, so R is sent there.
    if ((voiceTrackingActive || !ownsVoice()) && (e.key === 'r' || e.key === 'R')) {
      e.preventDefault()
      executeHotkeyAction('voiceResync')
      return
    }

    // Number keys 1-9 to jump to header sections (always enabled)
    if (e.key >= '1' && e.key <= '9') {
      const index = parseInt(e.key) - 1
      const headerList = headers()
      if (index < headerList.length) {
        // jumpFromNavigation also moves the floating script when one is open (ISC-151).
        jumpFromNavigation(headerList[index].id)
      }
    }
  }

  function resetToTop() {
    if (forwardToFloating('teleprompter:reset-to-top')) return
    if (contentArea) {
      // A countdown running now would start playback at the top a moment later.
      stopPlayback('reset to top')
      contentArea.scrollTop = 0
      currentHeaderIndex = 0 // Reset header navigation index
      jumpHold = null

      // Reset countdown flag when explicitly resetting to top
      hasUsedCountdown = false
      // Back to the top means a fresh rehearsal of the whole script: clock to zero and the
      // section scope dropped.
      rehearsalStartWordIndex = 0
      resetSession()
      bumpProgressEpoch()
      // OBS recording sync stops the recording on reset
      window.dispatchEvent(new CustomEvent('teleprompter:reset-complete'))
      debugLog('[Reset] Reset to top - countdown flag and rehearsal clock reset')
    }
  }

  // ==========================================================================
  // Commands from hotkeys, Obsidian commands, the remote server (Stream Deck, phone) and the other
  // window. commands.ts decides which intent each event names, checks its parameters, and decides
  // whether this view runs it, hands it to the floating view, or drops it; this map only says which
  // of this view's functions runs each intent.
  // ==========================================================================

  function handleCommandEvent(event: Event) {
    debugLog(`[Event] Received: ${event.type}`)
    dispatchCommand(event, commandView(), plugin.floatingSession, intent => runIntent(commandHandlers, intent))
  }

  const commandHandlers: CommandHandlers = {
    togglePlay: () => togglePlay(),
    play: () => playCommand(),
    pause: () => pauseCommand(),
    stepSpeed: ({ direction }) => {
      if (direction > 0) increaseSpeed()
      else decreaseSpeed()
    },
    // Same range as the speed slider here: the remote's 0.5x used to become 1x (ISC-159).
    setSpeed: ({ speed: requested }) => applySpeed(requested),
    cycleSpeedPreset: () => cycleSpeedPreset(),
    stepSpeedPreset: ({ direction }) => {
      if (direction > 0) nextSpeedPreset()
      else prevSpeedPreset()
    },
    setSpeedPreset: ({ speed: preset }) => setSpeedPreset(preset),
    resetToTop: () => resetToTop(),
    fitSpeedToTarget: () => fitSpeedToTarget(),
    applyVoicePreset: ({ preset }) => applyVoicePreset(preset),
    hotkeyAction: ({ action }) => { executeHotkeyAction(action) },
    scrollBy: ({ amount }) => scrollByCommand(amount),
    setScrollPosition: ({ position }) => {
      if (!contentArea) return
      contentArea.scrollTop = position
      debugLog(`[Network Sync] Scroll position set to ${position}px`)
    },
    seekToFraction: ({ fraction }) => {
      if (contentArea) seekToFraction(fraction, 'Forwarded')
    },
    followScrollPercentage: ({ percentage }) => {
      if (!contentArea) return
      const scrollableHeight = contentArea.scrollHeight - contentArea.clientHeight
      contentArea.scrollTop = (percentage / 100) * scrollableHeight
      debugLog(`[Network Sync] Scroll percentage set to ${percentage}%`)
    },
    jumpToHeaderIndex: ({ index }) => {
      const headerList = headers()
      if (index < headerList.length) jumpToHeader(headerList[index].id)
    },
    // Header ids are render ordinals and can differ between the main and the floating view (live
    // 2026-11-25: main "header-16" was Cloud, the floating one opened Opening), so a section
    // reference sent along wins over the id. By line, not title: a title found the first of every
    // repeated "Situation".
    jumpToSection: ({ target }) => {
      const id = headerIdForSection(target)
      if (id) jumpToHeader(id, target.bullet)
    },
    toggleNavigation: () => toggleNavigation(),
    setNavigation: ({ visible }) => {
      if (showNavigation !== visible) showNavigation = visible
    },
    stepSection: ({ direction }) => {
      if (direction > 0) jumpToNextSection()
      else jumpToPreviousSection()
    },
    broadcastState: () => broadcastStateToWebSocket(),
    setFontSize: ({ fontSize: size }) => {
      fontSize = size
    },
    applyAppearance: ({ patch }) => applyAppearance(patch),
    stepFontSize: ({ direction }) => stepFontSize(direction),
    toggleEyeline: () => toggleEyeline(),
    setEyeline: ({ visible }) => {
      if (showEyeline !== visible) showEyeline = visible
    },
    toggleFocusMode: () => toggleFocusMode(),
    setFocusMode: ({ enabled }) => setFocusMode(enabled),
    stepCountdown: ({ direction }) => {
      if (direction > 0) {
        increaseCountdown()
        debugLog(`[Countdown] Increased to ${countdownSeconds}s`)
      } else {
        decreaseCountdown()
        debugLog(`[Countdown] Decreased to ${countdownSeconds}s`)
      }
    },
    setCountdown: ({ seconds }) => {
      countdownSeconds = seconds
      debugLog(`[Countdown] Set to ${countdownSeconds}s`)
    },
    startCountdown: () => startCountdownCommand(),
    togglePin: () => togglePin(),
    setPinned: ({ pinned }) => {
      if (isPinned !== pinned) togglePin()
    },
    refreshPinned: () => refreshPinnedNote(),
    toggleKeepAwake: () => toggleKeepAwake(),
    setKeepAwake: ({ enabled }) => {
      if (isKeepAwake !== enabled) toggleKeepAwake()
    },
    toggleAutoPause: () => toggleAutoPauseOnEdit(),
    setAutoPause: ({ enabled }) => setAutoPauseOnEdit(enabled),
    toggleDoubleClickEdit: () => setDoubleClickEdit(!settings.doubleClickToEdit),
    setDoubleClickEdit: ({ enabled }) => setDoubleClickEdit(enabled),
    toggleFullScreen: () => toggleFullScreen(),
    setFullScreen: ({ enabled }) => {
      if (isFullScreen !== enabled) toggleFullScreen()
    },
    stepLineHeight: ({ direction }) => {
      if (direction > 0) increaseLineHeight()
      else decreaseLineHeight()
    },
    stepPaddingVertical: ({ direction }) => {
      if (direction > 0) increasePaddingVertical()
      else decreasePaddingVertical()
    },
    stepPaddingHorizontal: ({ direction }) => {
      if (direction > 0) increasePaddingHorizontal()
      else decreasePaddingHorizontal()
    },
    applyColorPreset: ({ preset }) => applyColorPreset(preset),
    setTextColor: ({ color }) => setTextColor(color),
    setBackgroundColor: ({ color }) => setBackgroundColor(color),
    applyFontPreset: ({ preset }) => applyFontPreset(preset),
    setFontFamily: ({ family }) => setFontFamily(family),
    toggleFlipHorizontal: () => toggleFlipHorizontal(),
    setFlipHorizontal: ({ enabled }) => setFlipHorizontal(enabled),
    toggleFlipVertical: () => toggleFlipVertical(),
    setFlipVertical: ({ enabled }) => setFlipVertical(enabled),
    cycleAlignment: () => cycleTextAlignment(),
    setAlignment: ({ alignment }) => setTextAlignment(alignment),
    toggleScrollSync: () => toggleScrollSync(),
    setScrollSync: ({ enabled }) => setScrollSync(enabled),
    toggleMinimap: () => toggleMinimap(),
    setMinimap: ({ visible }) => setMinimap(visible),
    cycleProgressIndicator: () => cycleProgressIndicatorStyle(),
    setProgressIndicator: ({ style }) => setProgressIndicatorStyle(style),
    stepLetterSpacing: ({ direction }) => {
      if (direction > 0) increaseLetterSpacing()
      else decreaseLetterSpacing()
    },
    stepOpacity: ({ direction }) => {
      if (direction > 0) increaseOpacity()
      else decreaseOpacity()
    },
    toggleViewMode: () => toggleViewMode(),
    setViewMode: ({ mode }) => setViewMode(mode),
    toggleFloating: () => { void toggleFloating() },
    detachWindow: () => detachWindow(),
    openFile: ({ path }) => { void openFile(path) },
    setVoice: ({ on }) => {
      if (isVoiceEngaged({ active: voiceTrackingActive, status: voiceTrackingStatus }) !== on) void toggleVoiceTracking()
    },
    toggleVoice: () => { void toggleVoiceTracking() },
    voiceResync: () => {
      if (!voiceTrackingActive) return
      voiceTrackingService?.forceResync()
      bumpProgressEpoch()
    },
    reportVoiceStatus: () => {
      // Update WebSocket state with voice status
      plugin?.wsServer?.updateState({ voiceTrackingActive, voiceTrackingStatus })
    },
    toggleTTS: () => { void toggleTTS() },
    startTTS: () => {
      if (ttsPlaybackState === 'idle') void toggleTTS()
    },
    stopTTS: () => stopTTS(),
    readFromSection: ({ target }) => {
      const id = headerIdForSection(target)
      if (id) void startTTSFromSection(id, target.bullet)
    },
    hearSentence: ({ sentence }) => { void hearSentence(sentence) },
    stepTTSSentence: ({ direction }) => { void (direction > 0 ? ttsNextSentence() : ttsPrevSentence()) },
    repeatTTSSentence: () => { void ttsRepeat() },
    toggleTTSLoop: () => ttsToggleLoop(),
    setReadingStyle: ({ style }) => applyReadingStyle(style),
    applyVoiceOptions: () => applyVoiceOptions(),
    stepTTSRate: ({ direction }) => {
      ttsRate = direction > 0 ? Math.min(2.0, ttsRate + 0.25) : Math.max(0.5, ttsRate - 0.25)
      onTTSRateChange()
    },
    loadSpeakerNotes: ({ content: notes, title }) => loadSpeakerNotes(notes, title),
  }

  /** A remote play (Stream Deck, phone, command palette). */
  function playCommand() {
    // Remote starts never started the clock before, because it was keyed on a timestamp only
    // togglePlay ever set. Play means now: a running countdown is skipped, not left to start
    // playback again later.
    cancelCountdown('play command')
    if (!isPlaying) beginPlayback(false)
    // The other view shows the same Play/Pause state (ISC-151).
    broadcastState({ isPlaying })
  }

  function pauseCommand() {
    stopPlayback('pause command')
    // Voice and read-aloud keep isPlaying false, so the clock is paused here either way.
    pauseSession()
    broadcastState({ isPlaying })
  }

  /** Count down from a stop: scrolling pauses first. Pressed again while it runs, it cancels (never two, never a restart). */
  function startCountdownCommand() {
    if (countdownPress(isCountingDown) === 'cancel') {
      cancelCountdown('start-countdown pressed again')
      return
    }
    stopPlayback('start-countdown command')
    startCountdown()
    debugLog(`[Countdown] Started with ${countdownSeconds}s`)
  }

  /** A remote scroll (Stream Deck, phone) moves the voice with it, as a page turn does. */
  function scrollByCommand(amount: number) {
    if (!contentArea) return
    contentArea.scrollTop += amount
    moveVoiceToReadingPosition()
  }

  function stepFontSize(direction: Direction) {
    if (direction > 0 ? fontSize >= 72 : fontSize <= 12) return
    fontSize += direction * 2
    debugLog(`[Font] Size: ${fontSize}px`)
    broadcastState({ fontSize })
  }

  function setFocusMode(enabled: boolean) {
    if (focusMode === enabled) return
    focusMode = enabled
    broadcastState({ focusMode })
    debugLog(`[FocusMode] ${enabled ? 'Enabled' : 'Disabled'}`)
  }

  function setDoubleClickEdit(enabled: boolean) {
    settings.doubleClickToEdit = enabled
    debugLog(`[DoubleClick] Set to ${enabled}`)
  }

  /** A preset applied from the settings: only the fields it carries change. */
  function applyAppearance(patch: AppearancePatch) {
    if (patch.fontSize !== undefined) fontSize = patch.fontSize
    if (patch.textColor !== undefined) textColor = patch.textColor
    if (patch.backgroundColor !== undefined) backgroundColor = patch.backgroundColor
    if (patch.fontFamily !== undefined) fontFamily = patch.fontFamily
    if (patch.lineHeight !== undefined) lineHeight = patch.lineHeight
    if (patch.paddingVertical !== undefined) paddingVertical = patch.paddingVertical
    if (patch.paddingHorizontal !== undefined) paddingHorizontal = patch.paddingHorizontal
    if (patch.backgroundOpacity !== undefined) backgroundOpacity = patch.backgroundOpacity
    if (patch.enableBackgroundTransparency !== undefined) enableBackgroundTransparency = patch.enableBackgroundTransparency
    debugLog('[Teleprompter] Applied all settings from preset:', patch)
  }

  /** LifeOS Stage sends a slide's speaker notes: they replace the current file's content. */
  function loadSpeakerNotes(notes: string, title: string) {
    content = notes
    currentFileName = title
    // Reset scroll to top for new slide
    if (contentArea) contentArea.scrollTop = 0
  }

  // Broadcast current state to WebSocket clients
  function broadcastStateToWebSocket() {
    if (!plugin) return
    // While a script floats, the floating view is the one being read: only it reports to the Stream
    // Deck and phone. Both views used to report and the last one won, alternating every tick
    // (list item #8, ISC-155). The main view reports again when the floating window closes.
    if (!isFloating && plugin.floatingSession.active) return

    // Remotes must be told which note is on the prompter, not which is focused in the sidebar.
    const activeFile = currentSourceFile()

    plugin.broadcastState({
      isPlaying,
      speed,
      // Rehearsal clock, so a phone or Stream Deck can show the time later.
      targetSeconds,
      elapsedSeconds,
      remainingSeconds,
      paceStatus,
      sessionState,
      // Voice state travels with every broadcast, not only in reply to get-voice-status —
      // otherwise a remote (or a diagnostic) cannot tell listening from stalled.
      voiceTrackingActive,
      voiceTrackingStatus,
      scrollPosition: contentArea?.scrollTop || 0,
      maxScroll: contentArea?.scrollHeight || 0,
      scrollPercentage: contentArea
        ? scrollFraction(contentArea.scrollTop, maxScrollOf(contentArea)) * 100
        : 0,
      currentNote: activeFile?.path || null,
      currentNoteTitle: activeFile?.basename || null,
      // The phone highlights the section being read (ISC-159).
      currentHeaderIndex: currentVisibleIndex < headers().length ? currentVisibleIndex : -1,
      headers: headers().map(h => ({
        id: h.id,
        text: h.text,
        level: h.level,
      })),
      navigationVisible: showNavigation,
      fontSize,
      eyelineVisible: showEyeline,
      eyelinePosition,
      countdownSeconds,
      isCountingDown,
      currentCountdown,
      isPinned,
      pinnedNotePath,
      isKeepAwake,
      isFullScreen,
      focusMode,
      // The Stream Deck lights Mirror, Upside Down, Minimap and View Mode from these (ISC-210).
      flipHorizontal,
      flipVertical,
      minimapVisible: showMinimap,
      viewMode,
      progressIndicatorStyle,
      autoPauseOnEdit,
      doubleClickToEdit: settings.doubleClickToEdit,
      textAlignment,
      speedPresets: [...SPEED_PRESETS],
      currentSpeedPresetIndex: currentPresetIndex,
      // The take that just ended, as the card shows it; null once reading moves on
      lastTake: takeCardShown,
      readAloudStyle: ttsStyle,
      readAloudState: ttsPlaybackState,
      readAloudPhase: ttsPlaybackState === 'playing' ? ttsPhase : null,
      wordsPerMinute: speedWordsPerMinute === null ? null : Math.round(speedWordsPerMinute),
    })
  }

  // Auto-broadcast state when it changes (to WebSocket and other windows)
  $effect(() => {
    // Track these reactive values
    const stateSnapshot = {
      isPlaying,
      speed,
      scrollPos: contentArea?.scrollTop,
      showNav: showNavigation,
      headerCount: headers().length,
      // A new section pushes state, so the phone highlight follows (ISC-159).
      section: currentVisibleIndex,
      fontSize,
      // Reading elapsedSeconds registers it as a dependency, so a running rehearsal pushes
      // state once a second. Deliberate: without it the remote clock would sit stale until
      // some other value happened to change.
      elapsed: elapsedSeconds,
      // A take ending (or its card clearing) pushes state, so the phone shows it at once.
      take: takeCardShown,
      // An on/off setting the Stream Deck shows on a key pushes when it changes, wherever it was
      // changed (toolbar, hotkey, other window), so the key never waits for an unrelated push (ISC-210).
      eyeline: showEyeline,
      focus: focusMode,
      pinned: isPinned,
      keepAwake: isKeepAwake,
      fullScreen: isFullScreen,
      autoPause: autoPauseOnEdit,
      mirror: flipHorizontal,
      upsideDown: flipVertical,
      minimap: showMinimap,
      view: viewMode,
      // The Stream Deck's read-aloud key follows the style and whose turn it is (ISC-247).
      readAloud: [ttsStyle, ttsPlaybackState, ttsPhase],
    }

    // Broadcast after a short debounce
    const timer = setTimeout(() => {
      broadcastStateToWebSocket()
    }, 100)

    return () => clearTimeout(timer)
  })

  // NOTE: Cross-window state sync is handled by individual broadcastState() calls
  // in each handler function (togglePlay, setSpeed, etc.). We do NOT use $effect()
  // for broadcasting because it creates infinite loops:
  // 1. Window A changes state → $effect fires → broadcasts
  // 2. Window B receives → updates state → $effect fires → broadcasts back
  // 3. Infinite loop
  //
  // The correct pattern: broadcast only on explicit user actions, not on state changes.

  // Add global mouse and keyboard event listeners
  onMount(() => {
    // A pop-out opened to float: pin its note before the active-note load can replace it.
    const floatRequest = isInPopoutWindow() ? plugin.floatingSession.takeRequest() : null
    if (floatRequest?.notePath) {
      isPinned = true
      pinnedNotePath = floatRequest.notePath
    }
    loadActiveNote()
    if (floatRequest) void beginFloating(floatRequest)

    let wasFloating = plugin.floatingSession.active
    const syncFloatingSession = () => {
      floatingSessionActive = plugin.floatingSession.active
      floatingSessionLocked = plugin.floatingSession.locked
      // The floating window closed: nothing is left to mirror (ISC-142).
      if (!plugin.floatingSession.active) stopMirror()
      // It held the main view on its note (ISC-148); now the main view follows the active note again.
      if (wasFloating && !plugin.floatingSession.active && !isFloating) loadActiveNote()
      // The read-aloud state shown here mirrored the floating reading. Once that window is gone, nothing
      // reads, so "Reading aloud 5/27" and the Pause button must not stay on screen (list item #7, ISC-154).
      if (wasFloating && !plugin.floatingSession.active && !isFloating && (ttsService?.getState().playbackState ?? "idle") === "idle") {
        ttsPlaybackState = "idle"
        ttsCurrentSentence = 0
        ttsError = ""
        clearTTSHighlight()
      }
      // A script started floating: the main view moves onto that note so its controls drive it.
      if (!wasFloating && plugin.floatingSession.active && !isFloating) loadActiveNote()
      if (wasFloating && !plugin.floatingSession.active && !isFloating) broadcastStateToWebSocket()
      wasFloating = plugin.floatingSession.active
    }
    syncFloatingSession()
    const stopFloatingSync = plugin.floatingSession.subscribe(syncFloatingSession)
    const stopSectionFollow = plugin.floatingSession.onSection(followFloatingSection)
    const stopPositionFollow = plugin.floatingSession.onPosition(followFloatingPosition)

    // Auto-start playing if setting is enabled
    if (settings.autoStartPlaying) {
      // Delay slightly to ensure content is loaded
      setTimeout(() => {
        beginPlayback(false)
      }, 500)
    }

    // Listen for active file changes
    const eventRef = app.workspace.on('active-leaf-change', () => {
      loadActiveNote()
    })

    // Live refresh: a save to the note on screen, pinned or not, updates the script in place
    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    const modifyRef = app.vault.on('modify', (file) => {
      if (file.path !== currentSourcePath()) return
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => void reloadPromptedNote(), 250)
    })
    const renameRef = app.vault.on('rename', (file, oldPath) => {
      if (currentNotePath === oldPath) currentNotePath = file.path
      plugin.floatingSession.renamed(oldPath, file.path)
      if (pinnedNotePath === oldPath) pinnedNotePath = file.path
    })
    const handleStageCuesChanged = (event: Event): void => {
      stageCueDisplay = (event as CustomEvent<{ display: 'hide' | 'dim' | 'show' }>).detail.display
    }
    document.addEventListener('teleprompter:stage-cues-changed', handleStageCuesChanged)
    const handleCalloutsChanged = (event: Event): void => {
      hideCallouts = (event as CustomEvent<{ hide: boolean }>).detail.hide === true
    }
    document.addEventListener('teleprompter:callouts-changed', handleCalloutsChanged)

    // Get actual document/window from mounted element for popout window support
    // IMPORTANT: Must use getActualDocument() here, NOT activeDoc from props
    // because props are captured before element is moved to popout DOM
    const actualDoc = getActualDocument()
    const actualWin = getActualWindow()

    // Add resize listeners
    actualDoc.addEventListener('mousemove', handleMouseMove)
    actualDoc.addEventListener('mouseup', stopResize)

    // Add eyeline drag listeners
    actualDoc.addEventListener('mousemove', handleEyelineDrag)
    actualDoc.addEventListener('mouseup', stopDragEyeline)

    // Add window resize listener to recalculate eyeline position
    const handleResize = () => {
      calculateEyelinePixelPosition()
    }
    actualWin.addEventListener('resize', handleResize)

    // Calculate initial eyeline position
    calculateEyelinePixelPosition()

    // Add keyboard listeners
    actualDoc.addEventListener('keydown', handleKeyPress)
    actualDoc.addEventListener('keydown', handleFullScreenKeyPress)
    actualDoc.addEventListener('keyup', handleFullScreenKeyRelease)

    // Add scroll listener to track current section (debounced for performance)
    let scrollTimeout: ReturnType<typeof setTimeout> | null = null
    const handleScroll = () => {
      // The floating view tells the main view where its reader is on every scroll event, so the
      // main script can glide with it frame by frame (ISC-141, ISC-142). The line table is cached,
      // so a report costs a binary search, not a walk of the script.
      if (isFloating) reportFloatingPosition()
      if (scrollTimeout) clearTimeout(scrollTimeout)
      scrollTimeout = setTimeout(() => {
        updateCurrentVisibleHeader()
      }, 50) // Debounce scroll events by 50ms
      if (notePositionTimer) clearTimeout(notePositionTimer)
      notePositionTimer = setTimeout(saveNotePosition, 2000)
    }
    if (contentArea) {
      contentArea.addEventListener('scroll', handleScroll, { passive: true })
      // The reader's own wheel or swipe in the main view wins over the mirror for a moment. Only
      // user gestures fire these; the mirror's scrollTop writes never do (ISC-142).
      contentArea.addEventListener('wheel', holdMirror, { passive: true })
      contentArea.addEventListener('touchmove', holdMirror, { passive: true })
    }

    // Load initial font size from plugin settings
    if (plugin?.settings?.fontSize) {
      fontSize = plugin.settings.fontSize
    }

    // Load initial colors from plugin settings
    if (plugin?.settings?.textColor) {
      textColor = plugin.settings.textColor
    }
    if (plugin?.settings?.backgroundColor) {
      backgroundColor = plugin.settings.backgroundColor
    }

    // Load initial transparency settings from plugin settings
    if (plugin?.settings?.backgroundOpacity !== undefined) {
      backgroundOpacity = plugin.settings.backgroundOpacity
    }
    if (plugin?.settings?.enableBackgroundTransparency !== undefined) {
      enableBackgroundTransparency = plugin.settings.enableBackgroundTransparency
    }

    // Load initial font family from plugin settings
    if (plugin?.settings?.fontFamily) {
      fontFamily = plugin.settings.fontFamily
    }

    // Load initial flip settings from plugin settings
    if (plugin?.settings?.flipHorizontal !== undefined) {
      flipHorizontal = plugin.settings.flipHorizontal
    }
    if (plugin?.settings?.flipVertical !== undefined) {
      flipVertical = plugin.settings.flipVertical
    }

    // Load initial scroll sync setting from plugin settings
    if (plugin?.settings?.scrollSyncEnabled !== undefined) {
      scrollSyncEnabled = plugin.settings.scrollSyncEnabled
    }

    // Load initial minimap setting from plugin settings
    if (plugin?.settings?.showMinimap !== undefined) {
      showMinimap = plugin.settings.showMinimap
    }

    // Load focus mode settings
    if (plugin?.settings?.focusMode !== undefined) {
      focusMode = plugin.settings.focusMode
    }
    if (plugin?.settings?.focusModeOpacity !== undefined) {
      focusModeOpacity = plugin.settings.focusModeOpacity
    }
    if (plugin?.settings?.focusModeRange !== undefined) {
      focusModeRange = plugin.settings.focusModeRange
    }

    // Every command event in commands.ts that is not dormant, on this view's own window
    LISTENED_COMMAND_EVENTS.forEach(eventType => {
      actualWin.addEventListener(eventType, handleCommandEvent)
    })

    // Initial state broadcast
    broadcastStateToWebSocket()

    // BroadcastChannel listener for syncing between main and popout windows
    function handleBroadcastMessage(event: MessageEvent) {
      if (event.data?.type === 'state-update') {
        isReceivingBroadcast = true
        const data = event.data.data as SyncState
        debugLog('[Broadcast] RECEIVED:', data)

        // Apply received state changes
        if (data.isPlaying !== undefined) isPlaying = data.isPlaying
        if (data.targetSeconds !== undefined) targetSeconds = data.targetSeconds
        if (data.targetSource !== undefined) targetSource = data.targetSource
        if (data.voiceTrackingActive !== undefined) voiceTrackingActive = data.voiceTrackingActive
        if (data.clockSnapshot !== undefined) {
          // Adopt the other window's anchor verbatim, then tick locally from it.
          rehearsalClock.restore(data.clockSnapshot)
          elapsedSeconds = rehearsalClock.elapsedSeconds
        }
        if (data.sessionState !== undefined) {
          sessionState = data.sessionState
          updatePaceState()
        }
        if (data.speed !== undefined) speed = data.speed
        if (data.takeCard !== undefined) takeCardShown = data.takeCard
        if (data.fontSize !== undefined) fontSize = data.fontSize
        if (data.showEyeline !== undefined) showEyeline = data.showEyeline
        if (data.eyelinePosition !== undefined) eyelinePosition = data.eyelinePosition
        if (data.focusMode !== undefined) focusMode = data.focusMode
        if (data.showNavigation !== undefined) showNavigation = data.showNavigation
        if (data.autoPauseOnEdit !== undefined) autoPauseOnEdit = data.autoPauseOnEdit
        if (data.textColor !== undefined) textColor = data.textColor
        if (data.backgroundColor !== undefined) backgroundColor = data.backgroundColor
        if (data.lineHeight !== undefined) lineHeight = data.lineHeight
        if (data.letterSpacing !== undefined) letterSpacing = data.letterSpacing
        if (data.opacity !== undefined) opacity = data.opacity
        if (data.textAlignment !== undefined) textAlignment = data.textAlignment as 'left' | 'center' | 'right' | 'rtl'
        if (data.countdownSeconds !== undefined) countdownSeconds = data.countdownSeconds
        // A floating script stays pinned to its own note whatever the main window does.
        if (data.isPinned !== undefined && !isFloating) isPinned = data.isPinned
        if (data.isKeepAwake !== undefined) {
          isKeepAwake = data.isKeepAwake
          // Also start/stop keep awake based on received state
          if (isKeepAwake) startKeepAwake()
          else stopKeepAwake()
        }
        if (data.flipHorizontal !== undefined) flipHorizontal = data.flipHorizontal
        if (data.flipVertical !== undefined) flipVertical = data.flipVertical
        if (data.viewMode !== undefined) viewMode = data.viewMode as 'rendered' | 'plain'
        if (data.progressIndicatorStyle !== undefined) progressIndicatorStyle = data.progressIndicatorStyle as 'progress-bar' | 'scrollbar' | 'none'
        if (data.fontFamily !== undefined) fontFamily = data.fontFamily
        if (data.paddingTop !== undefined) paddingTop = data.paddingTop
        if (data.paddingRight !== undefined) paddingRight = data.paddingRight
        if (data.paddingBottom !== undefined) paddingBottom = data.paddingBottom
        if (data.paddingLeft !== undefined) paddingLeft = data.paddingLeft
        if (data.showMinimap !== undefined) showMinimap = data.showMinimap
        if (data.isFullScreen !== undefined) isFullScreen = data.isFullScreen
        if (data.ttsPlaybackState !== undefined) ttsPlaybackState = data.ttsPlaybackState
        if (data.ttsCurrentSentence !== undefined) ttsCurrentSentence = data.ttsCurrentSentence
        if (data.ttsTotalSentences !== undefined) ttsTotalSentences = data.ttsTotalSentences
        // Apply rate and voice to this view's own speech, not just the number on screen: the main
        // window's choices never reached the Elgato's reading (list item #5, ISC-152).
        if (data.ttsRate !== undefined) {
          ttsRate = data.ttsRate
          ttsService?.setRate(data.ttsRate)
        }
        if (data.ttsVoice !== undefined && data.ttsVoice !== ttsCurrentVoice) {
          ttsCurrentVoice = data.ttsVoice
          ttsService?.setVoice(data.ttsVoice)
        }
        if (data.ttsLoop !== undefined) {
          ttsLoop = data.ttsLoop
          ttsService?.setLoop(data.ttsLoop)
        }
        if (data.ttsStyle !== undefined) {
          ttsStyle = data.ttsStyle
          ttsService?.setReadingStyle(data.ttsStyle)
        }
        if (data.ttsPhase !== undefined) ttsPhase = data.ttsPhase
        // The floating view reads; this one lights the same sentence (ISC-250)
        if (data.ttsPlaybackState !== undefined || data.ttsCurrentSentence !== undefined) mirrorTTSHighlight()
        // The reading view failed (or reads again): its badge shows it, and the main window says it
        if (data.ttsError !== undefined) {
          ttsError = data.ttsError
          if (!data.ttsError) {
            ttsErrorNotice?.hide()
            ttsErrorNotice = null
          } else if (!isFloating) {
            showTTSErrorNotice(data.ttsError)
          }
        }

        // Allow broadcasting again after state is applied
        setTimeout(() => { isReceivingBroadcast = false }, 50)
      }
    }
    stateChannel.addEventListener('message', handleBroadcastMessage)

    // Cleanup (use actualDoc/actualWin captured above for popout window support)
    return () => {
      saveNotePosition()
      app.workspace.offref(eventRef)
      app.vault.offref(modifyRef)
      app.vault.offref(renameRef)
      if (refreshTimer) clearTimeout(refreshTimer)
      document.removeEventListener('teleprompter:stage-cues-changed', handleStageCuesChanged)
      document.removeEventListener('teleprompter:callouts-changed', handleCalloutsChanged)
      actualDoc.removeEventListener('mousemove', handleMouseMove)
      actualDoc.removeEventListener('mouseup', stopResize)
      actualDoc.removeEventListener('mousemove', handleEyelineDrag)
      actualDoc.removeEventListener('mouseup', stopDragEyeline)
      actualWin.removeEventListener('resize', handleResize)
      actualDoc.removeEventListener('keydown', handleKeyPress)
      actualDoc.removeEventListener('keydown', handleFullScreenKeyPress)
      actualDoc.removeEventListener('keyup', handleFullScreenKeyRelease)

      if (contentArea) {
        contentArea.removeEventListener('scroll', handleScroll)
        contentArea.removeEventListener('wheel', holdMirror)
        contentArea.removeEventListener('touchmove', holdMirror)
      }

      // Remove WebSocket event listeners
      LISTENED_COMMAND_EVENTS.forEach(eventType => {
        actualWin.removeEventListener(eventType, handleCommandEvent)
      })

      // A countdown outliving the view would set state on a dead component.
      countdown.cancel()

      // Cleanup keep awake
      stopKeepAwake()

      // Stop listening when the view goes away. Nothing did this before, so closing the
      // teleprompter left the speech sidecar running with the microphone open, and a stale
      // view kept answering voice events with an empty script.
      if (ownsVoice() && isVoiceEngaged({ active: voiceTrackingActive, status: voiceTrackingStatus }) && voiceTrackingService) {
        voiceTrackingService.stop()
        voiceTrackingActive = false
        pauseSession()
        // The main view shows what the other windows report, so it must hear this one stop.
        stateChannel.postMessage({ type: 'state-update', data: { voiceTrackingActive: false } })
      }
      voiceErrorNotice?.hide()
      endFloating()
      stopFloatingSync()
      stopSectionFollow()
      stopPositionFollow()
      stopMirror()

      // Cleanup TTS
      ttsErrorNotice?.hide()
      if (ttsService) {
        // Its own reading: ttsPlaybackState can be the floating window's, which goes on
        const wasReading = ttsService.getState().playbackState !== 'idle'
        ttsService.destroy()
        ttsService = null
        ttsInitialized = false
        // Its listeners are gone, so nothing else tells the remotes that this reading is over
        if (wasReading) plugin?.broadcastState({ readAloudState: 'idle', readAloudPhase: null })
      }

      // Cleanup BroadcastChannel
      stateChannel.removeEventListener('message', handleBroadcastMessage)
      stateChannel.close()
    }
  })

  function updateCurrentVisibleHeader() {
    if (!contentArea) return

    // Update scroll position for minimap viewport indicator
    scrollPosition = contentArea.scrollTop

    // Calculate scroll percentage (0-100)
    const scrollableHeight = contentArea.scrollHeight - contentArea.clientHeight
    scrollPercentage = scrollableHeight > 0
      ? Math.round((contentArea.scrollTop / scrollableHeight) * 100)
      : 0

    const headerList = headers()
    if (headerList.length === 0) {
      currentVisibleIndex = -1
      jumpHold = null
      return
    }

    // The section is the one the reader is in: the last heading at or above the eyeline, where
    // read-aloud and the floating mirror also put the reading. It used to be measured at the top
    // third while the eyeline sits at 50%, so highlights ran ahead of the reading. Before the first
    // heading, the first section, as always.
    const scrollTop = contentArea.scrollTop
    const measured = sectionAtReadingLine(headingTops(headerList), scrollTop + readingOffset())
    const resolved = currentSection(measured, jumpHold, scrollTop)
    jumpHold = resolved.hold
    const index = Math.max(0, resolved.index)
    const currentHeader = headerList[index]

    currentVisibleIndex = index
    // The floating view is the one being read: tell the main view which section it is (ISC-139),
    // by line and title, so a repeated title names its own section.
    const ref = sectionRef(headerList, index)
    if (isFloating && ref) plugin.floatingSession.reportSection(ref)
    // Update the current header index for next/previous navigation
    // BUT only if this isn't a programmatic jump (to avoid overriding navigation commands).
    // While a script floats, the main view's scroll is the mirror's, and the section comes from the
    // floating view through followFloatingSection; recomputing it here would fight that (ISC-142).
    const mirroringFloating = !isFloating && plugin.floatingSession.active
    if (!isProgrammaticJump && !mirroringFloating) {
      currentHeaderIndex = index

      // Scroll synchronization: follow the prompter into each new section. Only on a change of
      // section: every scroll event used to pull the cursor back to the heading, which took it away
      // from a double-click jump and from anyone editing the note while it scrolled.
      if (scrollSyncEnabled && currentHeader.id !== lastSyncedHeaderId) {
        lastSyncedHeaderId = currentHeader.id
        syncToEditor(currentHeader.id)
      }
    }
  }

  /**
   * An element's top in the scrolled content's own coordinates, the space scrollTop moves through.
   * Measured from the rendered boxes like read-aloud's placement: offsetTop counts from whichever
   * ancestor is positioned, which is not the scroller for a heading inside a callout.
   */
  function contentTopOf(element: HTMLElement, origin: number): number {
    return element.getBoundingClientRect().top - origin
  }

  /** Each heading's top in content coordinates, in list order; NaN for one not in the DOM. */
  function headingTops(list: ScriptHeading[]): number[] {
    if (!contentArea) return list.map(() => Number.NaN)
    const origin = contentArea.getBoundingClientRect().top - contentArea.scrollTop
    return list.map((h) => {
      const element = headerElements.get(h.id)
      return element ? contentTopOf(element, origin) : Number.NaN
    })
  }

  /**
   * Find the MarkdownView showing the note we are prompting from. The teleprompter is the
   * active leaf whenever the user clicks inside it, so `getActiveViewOfType` returns null
   * in exactly the case that matters — search every leaf by file path instead.
   */
  function resolveMarkdownViewForCurrentNote(): MarkdownView | null {
    const targetPath = currentSourcePath()
    if (!targetPath) return null

    // The active view is only a valid target if it is showing the note we are prompting.
    // Autoscroll fires scroll-sync without changing focus, so a different note's editor can
    // be the active leaf — scrolling that one would move the wrong document.
    const active = app.workspace.getActiveViewOfType(MarkdownView)
    if (active && active.file?.path === targetPath) return active

    const panes: NotePane<MarkdownView>[] = []
    app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view
      if (view instanceof MarkdownView && view.file?.path === targetPath) {
        panes.push({ view, shown: view.containerEl.isShown() })
      }
    })
    return paneToScroll(panes)
  }

  /**
   * Scroll the note's editor pane to a 0-based source line. `focus` is opt-in: navigation
   * and scroll-sync must leave the teleprompter focused, only double-click-to-edit steals it.
   */
  const EDITOR_TOP_MARGIN_PX = 12

  function jumpEditorToSourceLine(sourceLine: number, options: { focus?: boolean; align?: 'top' | 'center' } = {}): boolean {
    if (sourceLine < 0) return false

    const view = resolveMarkdownViewForCurrentNote()
    if (!view) {
      debugLog('[EditorSync] No MarkdownView found for the current note')
      return false
    }

    if (view.getMode() === 'preview') {
      view.previewMode.applyScroll(sourceLine)
      debugLog(`[EditorSync] Preview scrolled to line ${sourceLine}`)
      return true
    }

    const editor = view.editor
    if (!editor) return false

    const pos = { line: sourceLine, ch: 0 }
    editor.setCursor(pos)
    // Section sync puts the heading at the top of the note pane, the way the prompter shows it
    // (Américo, 2026-11-25: "can the head line show on the top instead of the middle"). The
    // CodeMirror view is read through the editor instead of imported, so no second copy of
    // @codemirror/view is bundled. Double-click-to-edit keeps the centred cursor.
    // lineBlockAt() is measured from the document's first line, but Obsidian puts the inline
    // title and properties above it (about 320 px on 2026-11-25), so add that offset or the
    // heading lands mid-pane.
    const cm = (editor as unknown as { cm?: { lineBlockAt(pos: number): { top: number }; documentTop: number; scrollDOM: HTMLElement; state: { doc: { lines: number; line(n: number): { from: number } } } } }).cm
    if (options.align === 'top' && cm && sourceLine < cm.state.doc.lines) {
      const docOffset = cm.documentTop - cm.scrollDOM.getBoundingClientRect().top + cm.scrollDOM.scrollTop
      const top = cm.lineBlockAt(cm.state.doc.line(sourceLine + 1).from).top + docOffset
      editor.scrollTo(null, Math.max(0, top - EDITOR_TOP_MARGIN_PX))
    } else {
      editor.scrollIntoView({ from: pos, to: pos }, true)
    }
    if (options.focus) editor.focus()

    debugLog(`[EditorSync] Editor scrolled to line ${sourceLine}`)
    return true
  }

  /** 0-based line in the note body (after frontmatter) for a heading ordinal, or -1 when unresolvable. */
  function contentLineForHeader(headerId: string): number {
    const ordinal = parseInt(headerId.replace('header-', ''), 10)
    const contentLine = headerSourceLines[ordinal]
    return contentLine === undefined || contentLine < 0 ? -1 : contentLine
  }

  /** 0-based line in the file for a heading ordinal, or -1 when unresolvable. */
  function sourceLineForHeader(headerId: string): number {
    const contentLine = contentLineForHeader(headerId)
    if (contentLine < 0) return -1
    return contentLine + yamlLineOffset
  }

  function syncToEditor(headerId: string) {
    const sourceLine = sourceLineForHeader(headerId)
    if (sourceLine < 0) {
      debugLog(`[ScrollSync] No source line mapped for ${headerId}`)
      return
    }
    jumpEditorToSourceLine(sourceLine, { align: 'top' })
  }

  /**
   * Find the voice-tracking word index for the first tracked word at or after a heading element.
   * Voice tracking wraps each word in a `.voice-word` span carrying its matcher index in
   * `data-word-index`; the heading's own words are wrapped too, so its first span is the section
   * anchor. Falls back to the next `.voice-word` in document order. Returns -1 if none / not tracking.
   */
  function firstTrackedWordIndexAtOrAfter(headerEl: HTMLElement): number {
    if (!contentArea) return -1
    let span = headerEl.querySelector<HTMLElement>('.voice-word')
    if (!span) {
      // No word span inside the heading — take the first one that follows it in the document.
      const all = contentArea.querySelectorAll<HTMLElement>('.voice-word')
      for (const el of all) {
        if (headerEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
          span = el
          break
        }
      }
    }
    if (!span) return -1
    const idx = parseInt(span.dataset.wordIndex ?? '', 10)
    return Number.isNaN(idx) ? -1 : idx
  }

  /**
   * The main view mirrors the section the floating view reports: its Jump to Section list
   * highlights and follows it, and the note pane moves with it when scroll sync is on. The main
   * script itself does not scroll, so nothing pauses or re-anchors voice tracking (ISC-139).
   */
  function followFloatingSection(section: SectionRef) {
    if (isFloating) return
    const list = headers()
    // By line, then title and occurrence: the second "Situation" is not the first (sections.ts).
    const index = findSection(list, section)
    if (index < 0) return
    currentHeaderIndex = index
    currentVisibleIndex = index
    // The main script itself glides in followFloatingPosition (ISC-141, ISC-142); a section
    // scroll here would fight it.
    if (scrollSyncEnabled && list[index].id !== lastSyncedHeaderId) {
      lastSyncedHeaderId = list[index].id
      syncToEditor(list[index].id)
    }
  }

  /**
   * Where the floating eyeline is, as a fractional word index in its own lines: the word it is on
   * plus how far it has moved toward the next line's first word (ISC-142).
   */
  function reportFloatingPosition() {
    const layout = passageLayout()
    if (!contentArea || !layout || layout.values.length === 0) return
    const position = positionAtY(layout.table, contentArea.scrollTop + readingOffset())
    const word = Math.min(Math.floor(position), layout.values.length - 1)
    plugin.floatingSession.reportPosition(makeAnchor(layout.values, word), position - word)
  }

  /** Share of the remaining distance the mirror covers per 60 Hz frame; the same at any refresh rate. */
  const MIRROR_SHARE = 0.25
  /** How long the reader's own wheel or swipe in the main view keeps the mirror away. */
  const MIRROR_HOLD_MS = 2000
  /** Closer than this, the mirror has arrived and stops asking for frames. */
  const MIRROR_SETTLE_PX = 0.5

  let mirrorTarget: number | null = null
  /** Kept as a float between frames: scrollTop rounds, and re-reading it would stall slow glides. */
  let mirrorPosition = 0
  let mirrorLastFrame: number | null = null
  let mirrorFrame: number | null = null
  let mirrorWindow: Window | null = null
  let mirrorHeldUntil = 0

  /**
   * The main script glides to where the floating one is: the same fractional word goes to this
   * view's eyeline, in this view's own lines (ISC-141, ISC-142). A plain scroll, never
   * jumpToHeader, which pauses playback and re-anchors voice; voice lives in the floating view.
   * Every report only moves the target; the frames below move the script.
   */
  function followFloatingPosition(anchor: ReturnType<typeof makeAnchor>, within: number) {
    if (isFloating || !contentArea) return
    if (Date.now() < mirrorHeldUntil) return
    const layout = passageLayout()
    if (!layout || layout.values.length === 0) return
    const position = resolveAnchor(anchor, layout.values) + within
    const furthest = Math.max(0, contentArea.scrollHeight - contentArea.clientHeight)
    mirrorTarget = Math.min(furthest, Math.max(0, yAtPosition(layout.table, position) - readingOffset()))
    if (mirrorFrame !== null) return
    mirrorPosition = contentArea.scrollTop
    mirrorLastFrame = null
    // This view's own window: a bare requestAnimationFrame belongs to the main window's realm.
    mirrorWindow = getActualWindow()
    mirrorFrame = mirrorWindow.requestAnimationFrame(stepMirror)
  }

  function stepMirror(now: number) {
    mirrorFrame = null
    if (!contentArea || mirrorTarget === null || isFloating || !plugin.floatingSession.active) {
      stopMirror()
      return
    }
    const elapsed = mirrorLastFrame === null ? REFERENCE_FRAME_MS : now - mirrorLastFrame
    mirrorLastFrame = now
    const gap = mirrorTarget - mirrorPosition
    // Far away (a section jump on the Prompter): gliding there would sweep the whole script past.
    if (Math.abs(gap) > contentArea.clientHeight * 2) mirrorPosition = mirrorTarget
    else mirrorPosition += gap * followShare(MIRROR_SHARE, elapsed)
    const arrived = Math.abs(mirrorTarget - mirrorPosition) < MIRROR_SETTLE_PX
    if (arrived) mirrorPosition = mirrorTarget
    contentArea.scrollTop = mirrorPosition
    // The 50 ms scroll debounce never fires while the script keeps moving, so the progress
    // readouts are set here.
    scrollPosition = contentArea.scrollTop
    const scrollable = contentArea.scrollHeight - contentArea.clientHeight
    scrollPercentage = scrollable > 0 ? Math.round((contentArea.scrollTop / scrollable) * 100) : 0
    if (arrived) {
      mirrorTarget = null
      return
    }
    mirrorFrame = (mirrorWindow ?? getActualWindow()).requestAnimationFrame(stepMirror)
  }

  function stopMirror() {
    if (mirrorFrame !== null) (mirrorWindow ?? getActualWindow()).cancelAnimationFrame(mirrorFrame)
    mirrorFrame = null
    mirrorTarget = null
    mirrorLastFrame = null
  }

  /** The reader scrolled the main view by hand: stop gliding, and ignore reports for a moment. */
  function holdMirror() {
    if (isFloating || !plugin.floatingSession.active) return
    stopMirror()
    mirrorHeldUntil = Date.now() + MIRROR_HOLD_MS
  }

  /**
   * A click in the Jump to Section list. While a script floats, the floating view is the one
   * being read (on the Elgato Prompter), so it must jump too; commands already reach it through
   * handleCommandEvent, but this click called jumpToHeader directly and never left the main
   * view (Américo, 2026-11-25, ISC-138). The section travels as its line and title (sections.ts):
   * ids are this view's render ordinals, and a title alone finds the first of a repeated title.
   * forwardToFloating also stops a glide in flight, which would pull this view back to where it
   * was; the floating view's next report starts a fresh one from the heading.
   */
  function jumpFromNavigation(headerId: string) {
    forwardToFloating('teleprompter:jump-to-header-by-id', { headerId, section: sectionOfHeader(headerId) })
    jumpToHeader(headerId)
  }

  /** The same for one bullet of a section. */
  function jumpFromBullet(headerId: string, bullet: number) {
    forwardToFloating('teleprompter:jump-to-header-by-id', { headerId, section: sectionOfHeader(headerId), bullet })
    jumpToHeader(headerId, bullet)
  }

  /** The cross-view reference for one of this view's heading ids, or null when it is not listed. */
  function sectionOfHeader(headerId: string): SectionRef | null {
    const list = headers()
    return sectionRef(list, list.findIndex(h => h.id === headerId))
  }

  /**
   * The heading id in this view for a section another view or a remote named: by line and title
   * when a reference came along, else the id as sent (same note, same ordinals). Null when neither
   * names a heading here.
   */
  function headerIdForSection(detail: { headerId?: unknown; section?: Partial<SectionRef> | null } | undefined): string | null {
    const list = headers()
    const index = findSection(list, detail?.section)
    if (index >= 0) return list[index].id
    return typeof detail?.headerId === 'string' && detail.headerId ? detail.headerId : null
  }

  /** To a section, or to one of its bullets. */
  function jumpToHeader(headerId: string, bullet?: number) {
    const bulletEl = bullet === undefined ? null : bulletElement(headerId, bullet)
    const element = bulletEl ?? headerElements.get(headerId)
    if (element && contentArea) {
      // Set flag to prevent scroll handler from overriding index
      isProgrammaticJump = true

      // A section jump pauses playback and cancels a countdown, which would otherwise start it again.
      stopPlayback('section jump')
      // A section jump re-anchors the matcher, including backwards — the verdict goes quiet
      // until speech settles rather than flipping to "behind" mid-sentence.
      bumpProgressEpoch()

      // The heading lands on the eyeline, where read-aloud and the floating mirror put the reading.
      // It used to land about 50 px from the top, half a screen above where he reads.
      const origin = contentArea.getBoundingClientRect().top - contentArea.scrollTop
      contentArea.scrollTop = scrollTopForHeading(
        contentTopOf(element, origin),
        readingOffset(),
        contentArea.scrollHeight - contentArea.clientHeight,
      )

      // The section is the one jumped to. Near the end (or the top) of the script the heading
      // cannot reach the eyeline; the hold keeps it current until the reader moves (sections.ts).
      const headerList = headers()
      const headerIndex = headerList.findIndex(h => h.id === headerId)
      const landed = sectionAtReadingLine(headingTops(headerList), contentArea.scrollTop + readingOffset())
      if (headerIndex !== -1) {
        jumpHold = holdAfterJump(headerIndex, landed, contentArea.scrollTop)
        currentVisibleIndex = headerIndex
      } else {
        // A heading the section list does not show (h4 and deeper): the eyeline decides.
        jumpHold = null
        currentVisibleIndex = headerList.length > 0 ? Math.max(0, landed) : -1
      }

      // Sync currentHeaderIndex with the header we jumped to
      if (headerIndex !== -1) {
        currentHeaderIndex = headerIndex
        debugLog(`[jumpToHeader] Synced currentHeaderIndex to ${currentHeaderIndex}`)
      }

      // Reset flag after a brief delay to allow scroll events to settle
      setTimeout(() => {
        isProgrammaticJump = false
      }, 100)

      // If TTS is active, also jump TTS to this section. While a script floats, the jump reaches
      // the floating view's reading through the forwarded jump; this view's own service is not it.
      if (ownsTTS() && ttsService && ttsPlaybackState !== 'idle') {
        const sentence = bulletEl ? sentenceOfBullet(bulletEl) : -1
        void (sentence >= 0 ? ttsService.jumpToSentence(sentence) : ttsService.jumpToSection(headerId))
      }

      // If voice tracking is listening, move its attention to this section too, so it follows your
      // voice from here instead of staying locked on the section you left. We anchor on the heading's
      // first tracked word (a hair before the body, which is safe — matching is forward-only).
      const jumpWordIndex = firstTrackedWordIndexAtOrAfter(element)
      if (ownsVoice() && voiceTrackingActive && voiceTrackingService && jumpWordIndex >= 0) {
        voiceTrackingService.seekToWord(jumpWordIndex)
      }
      // Restart the rehearsal from this heading whether or not the mic is on — picking a
      // section is how he starts practising it. Without word spans (voice off) the scope falls
      // back to the top and progress comes from scroll position instead.
      setRehearsalStart(jumpWordIndex >= 0 ? jumpWordIndex : 0)

      // Also jump to the heading in the note's editor pane, without taking focus.
      syncToEditor(headerId)
    }
  }

  // Start TTS from a specific section, or one of its bullets (right-click on nav item)
  async function startTTSFromSection(headerId: string, bullet?: number): Promise<void> {
    // The section travels by line and title with the id (see jump-to-header-by-id)
    if (sendTTSToFloating('teleprompter:tts-from-section', { headerId, section: sectionOfHeader(headerId), bullet })) return
    if (!ttsInitialized) {
      await initTTS()
    }
    if (!ttsService) return

    // Prepare document if not already done
    if (ttsPlaybackState === 'idle') {
      prepareTTSDocument()
      // Wait a tick for async bib loading to complete
      await new Promise(resolve => setTimeout(resolve, 100))
    }

    // Stop current playback if any
    if (ttsPlaybackState === 'playing') {
      ttsService.stop()
    }

    // Stop auto-scroll
    if (isPlaying) {
      isPlaying = false
      broadcastState({ isPlaying: false })
    }

    // Jump to the section and start playing. A jump: the take open elsewhere is not a read of one section.
    takeTracker.discard()
    const bulletEl = bullet === undefined ? null : bulletElement(headerId, bullet)
    const sentence = bulletEl ? sentenceOfBullet(bulletEl) : -1
    if (sentence >= 0) await ttsService.jumpToSentence(sentence)
    else await ttsService.jumpToSection(headerId)
    if (ttsPlaybackState !== 'playing') {
      await ttsService.play()
    }
  }

  /** Read one sentence of the script and stop. Not a rehearsal: no take and no clock. */
  async function hearSentence(sentence: string): Promise<void> {
    if (sendTTSToFloating('teleprompter:tts-sentence', { sentence })) return
    cancelCountdown('one sentence read aloud')
    if (!ttsInitialized) await initTTS()
    if (!ttsService || !contentArea) return
    const words = (text: string): string => wordsOf(stripStageCues(text)).join(' ')
    const index = readTTSDocument(contentArea, ttsService.getState().engineName).doc.allSentences.findIndex(spoken => words(spoken) === words(sentence))
    if (index < 0) {
      new Notice('That sentence is no longer in this script.', 4000)
      return
    }
    if (isPlaying) {
      isPlaying = false
      broadcastState({ isPlaying })
    }
    takeTracker.discard()
    pauseSession()
    ttsService.stop()
    prepareTTSDocument()
    await ttsService.playOnly(index)
  }

  function registerHeader(element: HTMLElement, headerId: string) {
    headerElements.set(headerId, element)
    return {
      destroy() {
        headerElements.delete(headerId)
      }
    }
  }

  /**
   * Handle double-click on teleprompter content to jump to that location in the editor
   */
  /** Opens the prompted note in a new tab of the main area, never over the prompter or a pop-out. */
  async function openPromptedNoteInPane(): Promise<void> {
    const file = currentSourceFile()
    if (!file) return
    const recent = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)
    if (recent) app.workspace.setActiveLeaf(recent, { focus: false })
    await app.workspace.getLeaf('tab').openFile(file)
  }

  async function handleDoubleClickToEdit(event: MouseEvent) {
    // Check if feature is enabled (default to true if setting not found)
    if (settings.doubleClickToEdit === false) {
      return
    }

    // Don't trigger on double-click of interactive elements
    const target = event.target as HTMLElement
    if (target.tagName === 'A' || target.tagName === 'BUTTON' || target.tagName === 'INPUT') {
      return
    }

    // The word under the pointer knows its own place; searching for its text finds the first copy
    let foundLine = -1
    if (contentArea) {
      const words = renderedWords(contentArea)
      const wordIndex = wordAtPoint(contentArea, words, event.clientX, event.clientY)
      if (wordIndex >= 0) {
        foundLine = sourceLineOfWord(words.map(w => w.value), wordIndex, content)
        if (ownsVoice() && voiceTrackingActive && voiceTrackingService) voiceTrackingService.seekToWord(wordIndex)
      }
    }
    if (foundLine === -1) foundLine = findLineOfClickedText(target)
    if (foundLine === -1) {
      debugLog('[DoubleClick] Text not found in source content')
      return
    }

    // Account for YAML frontmatter offset
    const actualLineNumber = foundLine + yamlLineOffset
    debugLog(`[DoubleClick] Jumping to line ${actualLineNumber}`)

    if (!resolveMarkdownViewForCurrentNote()) await openPromptedNoteInPane()

    // Focus the editor so the user can start editing immediately — this is the one
    // caller that should steal focus.
    jumpEditorToSourceLine(actualLineNumber, { focus: true })
  }

  /** For text with no tracked words, such as a code block: the first line holding the selection. */
  function findLineOfClickedText(target: HTMLElement): number {
    // Get the clicked text (use actual window for popout window support)
    const selection = getActualWindow().getSelection()
    let clickedText = ''

    // Try to get selected text (double-click usually selects a word)
    if (selection && selection.toString().trim()) {
      clickedText = selection.toString().trim()
    } else {
      // Fallback: get the innerText of the clicked element
      clickedText = target.innerText?.trim().substring(0, 100) || ''
    }

    if (!clickedText || clickedText.length < 2) {
      debugLog('[DoubleClick] No meaningful text to search for')
      return -1
    }

    debugLog(`[DoubleClick] Searching for: "${clickedText.substring(0, 50)}..."`)

    // Search for the text in the source content
    const lines = content.split('\n')
    let foundLine = -1

    // First, try exact match
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(clickedText)) {
        foundLine = i
        break
      }
    }

    // If not found, try with stripped markdown formatting
    if (foundLine === -1) {
      const plainClickedText = clickedText.replace(/[*_`#\[\]]/g, '').trim()
      for (let i = 0; i < lines.length; i++) {
        const plainLine = lines[i].replace(/[*_`#\[\]]/g, '').trim()
        if (plainLine.includes(plainClickedText)) {
          foundLine = i
          break
        }
      }
    }

    // If still not found, try word-by-word for the first few words
    if (foundLine === -1 && clickedText.length > 10) {
      const words = clickedText.split(/\s+/).slice(0, 5).join('\\s+')
      const pattern = new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      for (let i = 0; i < lines.length; i++) {
        if (pattern.test(lines[i])) {
          foundLine = i
          break
        }
      }
    }

    return foundLine
  }

  function jumpToNextSection() {
    if (forwardToFloating('teleprompter:next-section')) return
    const headerList = headers()
    debugLog(`[Nav] Next: ${headerList.length} headers available`)
    // Stops at the last section: wrapping sent a double pedal press at the end to the top, paused and reset the clock.
    const next = stepSection(currentHeaderIndex, headerList.length, 1)
    if (next === null) {
      debugLog('[Nav] Already at the last section')
      return
    }
    currentHeaderIndex = next

    debugLog(`[Nav] Jumping to ${currentHeaderIndex}: ${headerList[currentHeaderIndex].text.substring(0,30)}`)
    jumpToHeader(headerList[currentHeaderIndex].id)
  }

  function jumpToPreviousSection() {
    if (forwardToFloating('teleprompter:previous-section')) return
    const headerList = headers()
    debugLog(`[Nav] Prev: ${headerList.length} headers available`)
    // Stops at the first section instead of wrapping to the last.
    const previous = stepSection(currentHeaderIndex, headerList.length, -1)
    if (previous === null) {
      debugLog('[Nav] Already at the first section')
      return
    }
    currentHeaderIndex = previous

    debugLog(`[Nav] Jumping to ${currentHeaderIndex}: ${headerList[currentHeaderIndex].text.substring(0,30)}`)
    jumpToHeader(headerList[currentHeaderIndex].id)
  }

  // Auto-scroll effect - watching isPlaying (optimized with requestAnimationFrame)
  $effect(() => {
    // While a script floats, the main view shows the play state but never scrolls itself: it
    // glides with the floating script, and its own scroll ran on after a pause (ISC-151).
    const mirroring = !isFloating && floatingSessionActive
    if (isPlaying && contentArea && !mirroring) {
      // Every frame advances by elapsed time from a float position (./playback AutoScroller): no
      // 16.67 ms gate that skipped 60 Hz frames, and no whole-pixel steps at slow speeds.
      const area = contentArea
      const frameWindow = getActualWindow()
      let animationFrameId = 0
      autoScroller.start()
      // A take starts (or, resumed where it paused, goes on) with the scroll. untrack: the tracker
      // reads layout and the clock, and none of it may make this effect run again.
      untrack(() => {
        takeTracker.begin(takeFrame(area))
        showTake(null)
      })

      const scroll = (timestamp: number) => {
        const frame = autoScroller.step(timestamp, area, speed)

        // Update scroll position and percentage in real-time during auto-scroll
        scrollPosition = area.scrollTop
        scrollPercentage = Math.round(scrollFraction(area.scrollTop, maxScrollOf(area)) * 100)

        // A heading reaching the eyeline ends that section's take (./takes)
        const crossed = takeTracker.step(takeFrame(area), plugin.settings.sectionStopMode ?? 'targeted')

        if (frame.finished) {
          // The end of the script: scrolling stops and the clock freezes on the final time.
          finishPlayback(crossed)
          return
        }
        if (crossed && endSectionTake(crossed)) return
        if (isPlaying) {
          animationFrameId = frameWindow.requestAnimationFrame(scroll)
        }
      }

      animationFrameId = frameWindow.requestAnimationFrame(scroll)

      // Cleanup when this effect re-runs or component unmounts
      return () => frameWindow.cancelAnimationFrame(animationFrameId)
    }
  })

  // Network Broadcast effect - broadcasts scroll position to WebSocket for multi-device sync
  $effect(() => {
    // Only broadcast when playing and network broadcast is enabled
    if (!isPlaying || !settings.networkBroadcastEnabled) return

    const wsServer = plugin?.getWebSocketServer?.()
    if (!wsServer) return

    const broadcastInterval = settings.networkBroadcastInterval || 100

    debugLog(`[Network Broadcast] Starting broadcast at ${broadcastInterval}ms interval`)

    const intervalId = setInterval(() => {
      if (!contentArea) return
      // While a script floats only the floating view reports, as in broadcastStateToWebSocket: the
      // main view mirrors isPlaying, so both pushed here and alternated 10 times a second (ISC-158).
      if (!isFloating && plugin.floatingSession.active) return

      const scrollableHeight = contentArea.scrollHeight - contentArea.clientHeight
      const currentScrollPercentage = scrollableHeight > 0
        ? Math.round((contentArea.scrollTop / scrollableHeight) * 100)
        : 0

      // Broadcast current state to all connected WebSocket clients
      wsServer.updateState({
        isPlaying,
        speed,
        scrollPosition: contentArea.scrollTop,
        maxScroll: scrollableHeight,
        scrollPercentage: currentScrollPercentage,
        currentNote: pinnedNotePath || null,
        currentNoteTitle: pinnedNotePath?.split('/').pop()?.replace(/\.[^.]+$/, '') || null,
      })
    }, broadcastInterval)

    // Cleanup when effect re-runs or component unmounts
    return () => {
      debugLog('[Network Broadcast] Stopping broadcast')
      clearInterval(intervalId)
    }
  })
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="teleprompter-plus"
  class:teleprompter-focused={isTeleprompterFocused}
  class:tp-floating={isFloating}
  class:tp-phone={showsMobileInterface()}
  class:tp-floating-locked={floatingLocked}
  class:tp-floating-prompter={floatingOnPrompter}
  bind:this={teleprompterContainer}
  tabindex="0"
  onfocus={handleTeleprompterFocus}
  onblur={handleTeleprompterBlur}
  role="application"
  aria-label="Teleprompter - Click to enable keyboard shortcuts"
>
  {#if isFloating}
    {#if floatingLocked}
      <button
        class="tp-floating-handle"
        title="Unlock floating window"
        onmouseenter={() => floatingController?.setHandleHovered(true)}
        onmouseleave={() => floatingController?.setHandleHovered(false)}
        onclick={() => plugin.floatingSession.unlock()}
      >
        <span class="tp-floating-handle-label">Unlock</span>
      </button>
    {:else}
      <div class="tp-floating-bar">
        <button onclick={() => floatingController?.lock()} title="Clicks pass through to the app underneath">Lock</button>
        <label class="tp-floating-see-through" title={floatingOnPrompter ? 'Lower it to see a call window placed on the Prompter display behind the script' : 'How much of the apps underneath shows through'}>
          See-through
          <input
            type="range"
            min={MIN_SEE_THROUGH_PERCENT}
            max={MAX_SEE_THROUGH_PERCENT}
            value={floatingOnPrompter ? floatingPrompterSeeThrough : floatingSeeThrough}
            oninput={(event) => setFloatingSeeThrough(Number(event.currentTarget.value))}
          />
          <span class="tp-floating-see-through-value">{floatingOnPrompter ? floatingPrompterSeeThrough : floatingSeeThrough}%</span>
        </label>
        <label class="tp-floating-hide-share" title="Asks macOS to leave this window out of screen capture. Measured sharing an entire screen in Zoom, Google Meet in Chrome and Microsoft Teams on macOS 26.5; other versions and apps may differ, so test yours.">
          <input type="checkbox" checked={floatingHideFromShare} onchange={toggleFloatingHideFromShare} />
          Hide from capture
        </label>
        {#if floatingHasPrompter}
          <button onclick={togglePrompterPlacement}>{floatingOnPrompter ? 'Move to main screen' : 'Move to Prompter'}</button>
        {/if}
        <button onclick={toggleFloating}>Close</button>
      </div>
    {/if}
    {#if floatingVoiceError}
      <div class="tp-floating-error" role="alert">
        <span>{floatingVoiceError}</span>
        {#if floatingLocked}
          <span>Unlock to retry.</span>
        {:else}
          <button onclick={retryFloatingVoice}>Retry</button>
        {/if}
      </div>
    {/if}
  {:else if floatingSessionLocked}
    <button class="tp-floating-main-unlock" onclick={() => plugin.floatingSession.unlock()}>Unlock floating window</button>
  {/if}

  <!-- Keyboard shortcuts state lives on the bar (.tp-keys-btn), not over the script (ISC-156). -->

  <!-- Countdown Overlay -->
  {#if isCountingDown}
    <div class="countdown-overlay">
      <div class="countdown-number">{currentCountdown}</div>
      <div class="countdown-text">Get ready...</div>
    </div>
  {/if}

  <!--
    ════════════════════════════════════════════════════════════════════════
    READING-VIEW TOOLBAR (redesigned — see docs/toolbar.md)
    ────────────────────────────────────────────────────────────────────────
    Structure:
      • HERO        play-pause is visually dominant (.is-hero), Playback zone, first.
      • ZONES       controls are grouped into scannable zones (Playback · Display/
                    type · View · Capture · System) separated by 1px dividers; a
                    divider only ever sits between two non-empty zones.
      • READOUT     time-display renders right-aligned in its own zone after a flex
                    spacer — a status readout (tabular-nums), never a toggle button.
      • MORE        low-frequency controls collapse behind a ⋯ more-horizontal
                    popover, grouped with uppercase sub-labels (progressive
                    disclosure). A control only collapses if flagged defaultMore AND
                    the user did not pin it to `toolbarLayout.primary` — user intent
                    always wins.
      • TOGGLES     one active-state language everywhere: filled accent + ring
                    (.icon-btn.active / .btn-*.active) — see styles below.
    Every control body is rendered through the single `renderControl` snippet so
    that the main bar and the More menu share identical handlers, popups, keyboard
    shortcuts, and fullscreen show/hide behavior — zero duplication, no regressions.
    Visibility and order remain fully configurable via Settings > Toolbar.
    ════════════════════════════════════════════════════════════════════════
  -->

  {#snippet renderControl(control: ToolbarControlDef)}
      {#if control.id === 'fullscreen'}
        <button
          use:setIconAction={toggleIcon('tp-fullscreen', isFullScreen)}
          onclick={toggleFullScreen}
          class="btn-fullscreen icon-btn"
          class:active={isFullScreen}
          title={isFullScreen ? 'Exit full-screen mode (f)' : 'Enter full-screen mode (f)'}
        >
        </button>
      {:else if control.id === 'navigation'}
        <button
          use:setIconAction={toggleIcon('tp-nav-panel', showNavigation)}
          onclick={toggleNavigation}
          class="btn-nav icon-btn"
          class:active={showNavigation}
          title="Toggle navigation panel (n)"
        >
        </button>
      {:else if control.id === 'eyeline'}
        <button
          use:setIconAction={toggleIcon('tp-eyeline', showEyeline)}
          onclick={toggleEyeline}
          class="btn-eyeline icon-btn"
          class:active={showEyeline}
          title="Toggle eyeline indicator"
        >
        </button>
      {:else if control.id === 'focus-mode'}
        <button
          use:setIconAction={toggleIcon(CONTROL_ICONS.focusMode.lucide, focusMode)}
          onclick={toggleFocusMode}
          class="btn-focus-mode icon-btn"
          class:active={focusMode}
          title={focusMode ? 'Focus mode: ON (dims text outside eyeline)' : 'Focus mode: OFF (click to dim text outside eyeline)'}
        >
        </button>
      {:else if control.id === 'pin'}
        <button
          use:setIconAction={toggleIcon('tp-pin', isPinned)}
          onclick={togglePin}
          class="btn-pin icon-btn"
          class:active={isPinned}
          title={isPinned ? `Pinned: ${currentFileName}` : 'Pin current note (lock content)'}
        >
        </button>
      {:else if control.id === 'keep-awake'}
        <button
          use:setIconAction={toggleIcon('tp-keep-awake', isKeepAwake)}
          onclick={toggleKeepAwake}
          class="btn-keep-awake icon-btn"
          class:active={isKeepAwake}
          title={isKeepAwake ? 'Keep awake: ON (screen won\'t sleep)' : 'Keep awake: OFF (click to prevent sleep)'}
        >
        </button>
      {:else if control.id === 'voice-tracking'}
        <div class="control-with-popup voice-control-group">
          <button
            use:setIconAction={voiceTrackingActive ? 'mic' : 'mic-off'}
            onclick={toggleVoiceTracking}
            oncontextmenu={(e) => { e.preventDefault(); toggleVoiceSettings() }}
            class="btn-voice icon-btn"
            class:unavailable={!settings.voiceTrackingEnabled}
            aria-disabled={!settings.voiceTrackingEnabled}
            class:active={voiceTrackingActive}
            class:loading={voiceTrackingStatus === 'initializing'}
            class:error={voiceTrackingStatus === 'error'}
            title={!settings.voiceTrackingEnabled ? 'Voice tracking (disabled in settings) — Right-click for options' : voiceTrackingActive ? 'Stop voice tracking (V)' : voiceTrackingStatus === 'initializing' ? 'Initializing...' : 'Start voice tracking (V) — Right-click for options'}
          >
          </button>
          {#if settings.voiceTrackingEnabled}
            <button
              use:setIconAction={'settings'}
              onclick={toggleVoiceSettings}
              class="btn-voice-settings icon-btn"
              class:active={showVoiceSettings}
              title="Voice tracking options"
            >
            </button>
          {/if}
          {#if showVoiceSettings}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="tts-backdrop" onclick={toggleVoiceSettings}></div>
            <div class="popup-panel voice-preset-panel">
              <div class="preset-header">VOICE TRACKING</div>
              {#each VOICE_OPTION_LABELS as [option, label]}
                <label class="voice-option">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={voiceOptions[option]}
                    onchange={(e) => plugin?.setVoiceOption(option, (e.target as HTMLInputElement).checked)}
                  />
                </label>
                {#if option === 'voiceCommands' && voiceOptions.voiceCommands}
                  <p class="voice-option-hint">Say "Prompter" and: pause, resume, next, back, again or find me. English scripts only.</p>
                {/if}
              {/each}
              <div class="voice-panel-actions">
                <button class="tts-speed-btn" onclick={() => { showVoiceSettings = false; void plugin?.showPracticeWords() }}>Words to practise</button>
                <button class="tts-speed-btn" onclick={() => { showVoiceSettings = false; plugin?.openVoiceSettings() }}>All voice settings</button>
              </div>
              <div class="preset-header">PACE</div>
              <div class="preset-grid">
                <button
                  class="preset-item"
                  class:active={settings.voiceTrackingPacePreset === 'conservative'}
                  onclick={() => applyVoicePreset('conservative')}
                >
                  <div class="preset-icon conservative">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
                      <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                      <line x1="12" y1="19" x2="12" y2="22"/>
                    </svg>
                  </div>
                  <div class="preset-text">
                    <span class="preset-name">Conservative</span>
                    <span class="preset-desc">Non-native speakers, careful reading</span>
                  </div>
                  {#if settings.voiceTrackingPacePreset === 'conservative'}
                    <div class="preset-check">✓</div>
                  {/if}
                </button>

                <button
                  class="preset-item"
                  class:active={settings.voiceTrackingPacePreset === 'balanced'}
                  onclick={() => applyVoicePreset('balanced')}
                >
                  <div class="preset-icon balanced">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
                      <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                      <line x1="12" y1="19" x2="12" y2="22"/>
                    </svg>
                  </div>
                  <div class="preset-text">
                    <span class="preset-name">Balanced</span>
                    <span class="preset-desc">Most speakers, normal pace</span>
                  </div>
                  {#if settings.voiceTrackingPacePreset === 'balanced'}
                    <div class="preset-check">✓</div>
                  {/if}
                </button>

                <button
                  class="preset-item"
                  class:active={settings.voiceTrackingPacePreset === 'responsive'}
                  onclick={() => applyVoicePreset('responsive')}
                >
                  <div class="preset-icon responsive">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
                      <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                      <line x1="12" y1="19" x2="12" y2="22"/>
                    </svg>
                  </div>
                  <div class="preset-text">
                    <span class="preset-name">Responsive</span>
                    <span class="preset-desc">Fast speakers, larger movements</span>
                  </div>
                  {#if settings.voiceTrackingPacePreset === 'responsive'}
                    <div class="preset-check">✓</div>
                  {/if}
                </button>

                <button
                  class="preset-item"
                  class:active={settings.voiceTrackingPacePreset === 'rehearsal'}
                  onclick={() => applyVoicePreset('rehearsal')}
                >
                  <div class="preset-icon rehearsal">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
                      <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                      <line x1="12" y1="19" x2="12" y2="22"/>
                    </svg>
                  </div>
                  <div class="preset-text">
                    <span class="preset-name">Rehearsal</span>
                    <span class="preset-desc">Ad-lib / interview practice, anti-jump</span>
                  </div>
                  {#if settings.voiceTrackingPacePreset === 'rehearsal'}
                    <div class="preset-check">✓</div>
                  {/if}
                </button>
              </div>
            </div>
          {/if}
        </div>
      {:else if control.id === 'tts'}
        <div class="control-with-popup tts-control-group">
          <button
            bind:this={btnTTS}
            onclick={toggleTTS}
            oncontextmenu={(e) => { e.preventDefault(); toggleTTSControls() }}
            class="btn-tts icon-btn"
            class:active={ttsPlaybackState === 'playing'}
            class:paused={ttsPlaybackState === 'paused'}
            title={ttsPlaybackState === 'playing' ? 'Pause TTS (T)' : ttsPlaybackState === 'paused' ? 'Resume TTS (T)' : 'Start TTS reading (T) — Right-click for voice & controls'}
          >
          </button>
          {#if ttsPlaybackState !== 'idle'}
            <button
              use:setIconAction={'tp-tts-stop'}
              onclick={stopTTS}
              class="btn-tts-stop icon-btn-small"
              title="Stop TTS"
            >
            </button>
          {/if}
          {#if showTTSControls}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="tts-backdrop" onclick={toggleTTSControls}></div>
            <div class="popup-panel tts-controls-panel">
              <div class="tts-panel-header">
                <span class="tts-panel-title">Read aloud</span>
                <button class="tts-panel-close" onclick={toggleTTSControls} title="Close">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>

              {#if ttsVoices.length > 0}
                <div class="tts-field">
                  <label class="tts-field-label" for="tts-voice-select">Voice</label>
                  <select
                    id="tts-voice-select"
                    class="tts-voice-dropdown"
                    value={ttsCurrentVoice}
                    onchange={(e) => setTTSVoice((e.target as HTMLSelectElement).value)}
                  >
                    {#each ttsVoices as voice}
                      <option value={voice.id}>{voice.name}</option>
                    {/each}
                  </select>
                </div>
              {/if}

              <div class="tts-field">
                <label class="tts-field-label">Speed</label>
                <div class="tts-speed-row">
                  <div class="tts-speed-presets">
                    {#each [0.75, 1, 1.25, 1.5, 2] as preset}
                      <button
                        class="tts-speed-btn"
                        class:active={ttsRate === preset}
                        onclick={() => { ttsRate = preset; onTTSRateChange() }}
                      >{preset}x</button>
                    {/each}
                  </div>
                  <input type="range" class="tts-speed-slider" bind:value={ttsRate} oninput={onTTSRateChange} min="0.5" max="2.0" step="0.05" />
                </div>
              </div>

              <div class="tts-field">
                <span class="tts-field-label">Style</span>
                <div class="tts-speed-presets" role="group" aria-label="Read-aloud style">
                  {#each READING_STYLES as style}
                    <button
                      class="tts-speed-btn"
                      class:active={ttsStyle === style}
                      aria-pressed={ttsStyle === style}
                      title={style === 'off' ? 'One sentence after another' : style === 'practice' ? 'Silence after each sentence, to say it back' : 'Whole passages in one performance (ElevenLabs)'}
                      onclick={() => plugin?.setReadingStyle(style)}
                    >{READING_STYLE_LABELS[style]}</button>
                  {/each}
                </div>
                {#if ttsStyle === 'flow' && settings.ttsEngine !== 'elevenlabs'}
                  <p class="tts-field-hint">Flow needs the ElevenLabs engine. This voice reads one sentence after another.</p>
                {/if}
              </div>

              <div class="tts-sentence-nav">
                <button onclick={ttsPrevSentence} class="tts-nav-btn" title="Previous sentence">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>
                </button>
                <button onclick={ttsRepeat} class="tts-nav-btn" title="Repeat this sentence" aria-label="Repeat this sentence" use:lucideIcon={'rotate-ccw'}></button>
                <span class="tts-sentence-counter">{ttsCurrentSentence + 1} / {ttsTotalSentences}</span>
                <button
                  onclick={ttsToggleLoop}
                  class="tts-nav-btn"
                  class:active={ttsLoop}
                  aria-pressed={ttsLoop}
                  title={ttsLoop ? 'Stop looping this sentence' : 'Loop this sentence'}
                  aria-label={ttsLoop ? 'Stop looping this sentence' : 'Loop this sentence'}
                  use:lucideIcon={'repeat-1'}
                ></button>
                <button onclick={ttsNextSentence} class="tts-nav-btn" title="Next sentence">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
                </button>
              </div>
            </div>
          {/if}
        </div>
      {:else if control.id === 'play-pause'}
        <button
          bind:this={btnPlay}
          onclick={togglePlay}
          class="btn-play icon-btn is-hero"
          class:active={isPlaying || isCountingDown}
          aria-label={isPlaying ? 'Pause' : isCountingDown ? 'Cancel countdown' : 'Play'}
          title={isPlaying ? 'Pause (Space)' : isCountingDown ? 'Cancel countdown (Space)' : 'Play (Space)'}
        >
        </button>
      {:else if control.id === 'reset'}
        <button use:setIconAction={'tp-reset-top'} onclick={resetToTop} class="btn-reset icon-btn" title="Reset to top (Home)">
        </button>
      {:else if control.id === 'speed'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-speed-up'}
            onclick={toggleSpeedSlider}
            class="icon-btn"
            class:active={showSpeedSlider}
            title="Speed: {speed}{speedWordsPerMinute !== null ? ` · ${formatWordsPerMinute(speedWordsPerMinute)}` : ''} (click to adjust)"
          ></button>
          {#if showSpeedSlider}
            <div class="popup-slider">
              <label class="slider-label">
                <span>Speed: {speed}{#if speedWordsPerMinute !== null}<span class="speed-wpm"> · {formatWordsPerMinute(speedWordsPerMinute)}</span>{/if}</span>
                <input
                  type="range"
                  bind:value={speed}
                  oninput={() => broadcastState({ speed })}
                  min={speedLimits(settings).min}
                  max={speedLimits(settings).max}
                  step={speedLimits(settings).step}
                />
              </label>
              <button
                class="btn-fit-target"
                onclick={fitSpeedToTarget}
                title="Set the speed so the rest of this section (or the script) ends on its target"
              >Fit to target</button>
            </div>
          {/if}
        </div>
      {:else if control.id === 'countdown'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-countdown-up'}
            onclick={toggleCountdownSlider}
            class="icon-btn"
            class:active={showCountdownSlider}
            title="Countdown: {countdownSeconds}s (click to adjust)"
          ></button>
          {#if showCountdownSlider}
            <div class="popup-slider">
              <label class="slider-label">
                <span>Countdown: {countdownSeconds}s</span>
                <input
                  type="range"
                  bind:value={countdownSeconds}
                  oninput={() => broadcastState({ countdownSeconds })}
                  min="0"
                  max="30"
                  step="1"
                />
              </label>
            </div>
          {/if}
        </div>
      {:else if control.id === 'font-size'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-font-up'}
            onclick={toggleFontSizeSlider}
            class="icon-btn"
            class:active={showFontSizeSlider}
            title="Font size: {fontSize}px (click to adjust)"
          ></button>
          {#if showFontSizeSlider}
            <div class="popup-slider">
              <label class="slider-label">
                <span>Font size: {fontSize}px</span>
                <input
                  type="range"
                  bind:value={fontSize}
                  oninput={() => broadcastState({ fontSize })}
                  min="12"
                  max="72"
                  step="1"
                />
              </label>
            </div>
          {/if}
        </div>
      {:else if control.id === 'flip-h'}
        <button
          use:setIconAction={toggleIcon('tp-flip-h', flipHorizontal)}
          onclick={toggleFlipHorizontal}
          class="btn-flip-h icon-btn"
          class:active={flipHorizontal}
          title={flipHorizontal ? 'Flip horizontal: ON' : 'Flip horizontal: OFF'}
        >
        </button>
      {:else if control.id === 'flip-v'}
        <button
          use:setIconAction={toggleIcon('tp-flip-v', flipVertical)}
          onclick={toggleFlipVertical}
          class="btn-flip-v icon-btn"
          class:active={flipVertical}
          title={flipVertical ? 'Flip vertical: ON' : 'Flip vertical: OFF'}
        >
        </button>
      {:else if control.id === 'minimap'}
        <button
          use:setIconAction={toggleIcon('tp-minimap', showMinimap)}
          onclick={toggleMinimap}
          class="btn-minimap icon-btn"
          class:active={showMinimap}
          title={showMinimap ? 'Minimap: ON' : 'Minimap: OFF'}
        >
        </button>
      {:else if control.id === 'float'}
        {#if floatSupported}
          <button
            use:setIconAction={toggleIcon('tp-float', isFloating || floatingSessionActive)}
            onclick={toggleFloating}
            class="btn-float icon-btn"
            class:active={isFloating || floatingSessionActive}
            title={isFloating || floatingSessionActive ? 'Stop floating' : 'Float over other apps'}
          >
          </button>
        {/if}
      {:else if control.id === 'detach'}
        <button
          use:setIconAction={isInPopoutWindow() ? 'x' : 'tp-detach'}
          onclick={detachWindow}
          class="btn-detach icon-btn"
          title={isInPopoutWindow() ? 'Close window' : 'Open in new window'}
        >
        </button>
      {:else if control.id === 'line-height'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-line-height'}
            onclick={toggleLineHeightSlider}
            class="icon-btn"
            class:active={showLineHeightSlider}
            title="Line height: {lineHeight} (click to adjust)"
          ></button>
          {#if showLineHeightSlider}
            <div class="popup-slider">
              <label class="slider-label">
                <span>Line height: {lineHeight}</span>
                <input type="range" bind:value={lineHeight} oninput={() => broadcastState({ lineHeight })} min="1.0" max="3.0" step="0.1" />
              </label>
            </div>
          {/if}
        </div>
      {:else if control.id === 'letter-spacing'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-letter-spacing'}
            onclick={toggleLetterSpacingSlider}
            class="icon-btn"
            class:active={showLetterSpacingSlider}
            title="Letter spacing: {letterSpacing}px (click to adjust)"
          ></button>
          {#if showLetterSpacingSlider}
            <div class="popup-slider">
              <label class="slider-label">
                <span>Letter spacing: {letterSpacing}px</span>
                <input type="range" bind:value={letterSpacing} oninput={() => broadcastState({ letterSpacing })} min="-5" max="20" step="0.5" />
              </label>
            </div>
          {/if}
        </div>
      {:else if control.id === 'opacity'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-opacity'}
            onclick={toggleOpacitySlider}
            class="icon-btn"
            class:active={showOpacitySlider}
            title="Opacity: {opacity}% (click to adjust)"
          ></button>
          {#if showOpacitySlider}
            <div class="popup-slider">
              <label class="slider-label">
                <span>Opacity: {opacity}%</span>
                <input type="range" bind:value={opacity} oninput={() => broadcastState({ opacity })} min="0" max="100" step="5" />
              </label>
            </div>
          {/if}
        </div>
      {:else if control.id === 'padding'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-padding'}
            onclick={togglePaddingSliders}
            class="icon-btn"
            class:active={showPaddingSliders}
            title="Padding (click to adjust)"
          ></button>
          {#if showPaddingSliders}
            <div class="popup-padding">
              <div class="padding-header">Padding</div>
              <div class="padding-sliders">
                <label class="slider-label"><span>Top: {paddingTop}px</span><input type="range" bind:value={paddingTop} oninput={() => broadcastState({ paddingTop })} min="0" max="200" step="5" /></label>
                <label class="slider-label"><span>Right: {paddingRight}px</span><input type="range" bind:value={paddingRight} oninput={() => broadcastState({ paddingRight })} min="0" max="200" step="5" /></label>
                <label class="slider-label"><span>Bottom: {paddingBottom}px</span><input type="range" bind:value={paddingBottom} oninput={() => broadcastState({ paddingBottom })} min="0" max="200" step="5" /></label>
                <label class="slider-label"><span>Left: {paddingLeft}px</span><input type="range" bind:value={paddingLeft} oninput={() => broadcastState({ paddingLeft })} min="0" max="200" step="5" /></label>
              </div>
              <div class="popup-buttons">
                <button onclick={resetPadding} class="btn-reset-popup">Reset</button>
                <button onclick={togglePaddingSliders} class="btn-close-popup">Close</button>
              </div>
            </div>
          {/if}
        </div>
      {:else if control.id === 'font-family'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-font-system'}
            onclick={toggleFontFamilyList}
            class="icon-btn"
            class:active={showFontFamilyList}
            title="Font family (click to choose)"
          ></button>
          {#if showFontFamilyList}
            <div class="popup-font-list">
              <div class="font-list-header">Font family</div>
              <div class="font-options">
                <button class="font-option" class:selected={fontFamily === 'inherit'} onclick={() => setFontFamily('inherit')}><span style="font-family: inherit;">System default</span></button>
                <button class="font-option" class:selected={fontFamily === 'Arial, "Helvetica Neue", Helvetica, sans-serif'} onclick={() => setFontFamily('Arial, "Helvetica Neue", Helvetica, sans-serif')}><span style="font-family: Arial, sans-serif;">Arial</span></button>
                <button class="font-option" class:selected={fontFamily === '"Courier New", Courier, Monaco, "Lucida Console", monospace'} onclick={() => setFontFamily('"Courier New", Courier, Monaco, "Lucida Console", monospace')}><span style="font-family: 'Courier New', monospace;">Courier New</span></button>
                <button class="font-option" class:selected={fontFamily === 'Georgia, "Times New Roman", Times, serif'} onclick={() => setFontFamily('Georgia, "Times New Roman", Times, serif')}><span style="font-family: Georgia, serif;">Georgia</span></button>
                <button class="font-option" class:selected={fontFamily === 'Helvetica, "Helvetica Neue", Arial, sans-serif'} onclick={() => setFontFamily('Helvetica, "Helvetica Neue", Arial, sans-serif')}><span style="font-family: Helvetica, Arial, sans-serif;">Helvetica</span></button>
                <button class="font-option" class:selected={fontFamily === 'Roboto, "Segoe UI", Arial, sans-serif'} onclick={() => setFontFamily('Roboto, "Segoe UI", Arial, sans-serif')}><span style="font-family: Roboto, 'Segoe UI', Arial, sans-serif;">Roboto</span></button>
                <button class="font-option" class:selected={fontFamily === 'Tahoma, "Segoe UI", Geneva, sans-serif'} onclick={() => setFontFamily('Tahoma, "Segoe UI", Geneva, sans-serif')}><span style="font-family: Tahoma, Geneva, sans-serif;">Tahoma</span></button>
                <button class="font-option" class:selected={fontFamily === '"Times New Roman", Times, Georgia, serif'} onclick={() => setFontFamily('"Times New Roman", Times, Georgia, serif')}><span style="font-family: 'Times New Roman', serif;">Times New Roman</span></button>
                <button class="font-option" class:selected={fontFamily === '"Trebuchet MS", "Lucida Grande", "Lucida Sans Unicode", sans-serif'} onclick={() => setFontFamily('"Trebuchet MS", "Lucida Grande", "Lucida Sans Unicode", sans-serif')}><span style="font-family: 'Trebuchet MS', sans-serif;">Trebuchet MS</span></button>
                <button class="font-option" class:selected={fontFamily === 'Verdana, Geneva, Tahoma, sans-serif'} onclick={() => setFontFamily('Verdana, Geneva, Tahoma, sans-serif')}><span style="font-family: Verdana, sans-serif;">Verdana</span></button>
              </div>
              <div class="popup-buttons"><button onclick={toggleFontFamilyList} class="btn-close-popup">Close</button></div>
            </div>
          {/if}
        </div>
      {:else if control.id === 'text-color'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-text-color'}
            onclick={toggleTextColorPicker}
            class="icon-btn"
            class:active={showTextColorPicker}
            title="Text color (click to choose)"
          ></button>
          {#if showTextColorPicker}
            <div class="popup-color-picker">
              <div class="color-picker-header">Text color</div>
              <div class="color-preview" style="background-color: {textColor};"></div>
              <div class="color-presets">
                {#each textColorPresets as preset}
                  <button
                    class="color-swatch"
                    class:active={textColor.toLowerCase() === preset.color.toLowerCase()}
                    style="background-color: {preset.color};"
                    onclick={() => applyTextColorPreset(preset.color)}
                    title={preset.name}
                  ></button>
                {/each}
              </div>
              <div class="color-sliders">
                <label class="slider-label"><span>Hue: {pickerHue}°</span><input type="range" bind:value={pickerHue} min="0" max="360" step="1" oninput={updateColorFromPicker} /></label>
                <label class="slider-label"><span>Saturation: {pickerSaturation}%</span><input type="range" bind:value={pickerSaturation} min="0" max="100" step="1" oninput={updateColorFromPicker} /></label>
                <label class="slider-label"><span>Brightness: {pickerBrightness}%</span><input type="range" bind:value={pickerBrightness} min="0" max="100" step="1" oninput={updateColorFromPicker} /></label>
              </div>
              <div class="color-hex-input"><label><span>Hex:</span><input type="text" bind:value={textColor} class="hex-input" placeholder="#000000" /></label></div>
              <div class="popup-buttons"><button onclick={toggleTextColorPicker} class="btn-close-popup">Close</button></div>
            </div>
          {/if}
        </div>
      {:else if control.id === 'bg-color'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-bg-color'}
            onclick={toggleBgColorPicker}
            class="icon-btn"
            class:active={showBgColorPicker}
            title="Background color (click to choose)"
          ></button>
          {#if showBgColorPicker}
            <div class="popup-color-picker">
              <div class="color-picker-header">Background color</div>
              <div class="color-preview" style="background-color: {backgroundColor};"></div>
              <div class="color-presets">
                {#each backgroundColorPresets as preset}
                  <button
                    class="color-swatch"
                    class:active={backgroundColor.toLowerCase() === preset.color.toLowerCase()}
                    style="background-color: {preset.color};"
                    onclick={() => applyBackgroundColorPreset(preset.color)}
                    title={preset.name}
                  ></button>
                {/each}
              </div>
              <div class="color-sliders">
                <label class="slider-label"><span>Hue: {pickerHue}°</span><input type="range" bind:value={pickerHue} min="0" max="360" step="1" oninput={updateColorFromPicker} /></label>
                <label class="slider-label"><span>Saturation: {pickerSaturation}%</span><input type="range" bind:value={pickerSaturation} min="0" max="100" step="1" oninput={updateColorFromPicker} /></label>
                <label class="slider-label"><span>Brightness: {pickerBrightness}%</span><input type="range" bind:value={pickerBrightness} min="0" max="100" step="1" oninput={updateColorFromPicker} /></label>
              </div>
              <div class="color-hex-input"><label><span>Hex:</span><input type="text" bind:value={backgroundColor} class="hex-input" placeholder="#000000" /></label></div>
              <div class="popup-buttons"><button onclick={toggleBgColorPicker} class="btn-close-popup">Close</button></div>
            </div>
          {/if}
        </div>
      {:else if control.id === 'auto-pause'}
        <button
          use:setIconAction={toggleIcon('tp-auto-pause', autoPauseOnEdit)}
          onclick={toggleAutoPauseOnEdit}
          class="btn-auto-pause icon-btn"
          class:active={autoPauseOnEdit}
          title={autoPauseOnEdit ? 'Auto-pause: ON (pauses when you edit)' : 'Auto-pause: OFF (click to enable)'}
        >
        </button>
      {:else if control.id === 'progress-indicator'}
        <button
          bind:this={btnProgressIndicator}
          onclick={cycleProgressIndicatorStyle}
          class="btn-progress-indicator icon-btn"
          class:active={progressIndicatorStyle !== 'none'}
          title={`Progress indicator: ${progressIndicatorStyle === 'progress-bar' ? 'bar' : progressIndicatorStyle === 'scrollbar' ? 'scrollbar' : 'off'} (click to cycle)`}
        >
          {progressIndicatorStyle === 'progress-bar' ? '▔' : progressIndicatorStyle === 'scrollbar' ? '▮' : '○'}
        </button>
      {:else if control.id === 'alignment'}
        <button
          bind:this={btnAlignment}
          onclick={cycleTextAlignment}
          class="btn-alignment icon-btn"
          title={`Text alignment: ${textAlignment.toUpperCase()} (click to cycle)`}
        >
          {textAlignment === 'left' ? '⊣' : textAlignment === 'center' ? '☰' : textAlignment === 'right' ? '⊢' : 'ﺭ'}
        </button>
      {:else if control.id === 'quick-presets'}
        <div class="control-with-popup">
          <button
            use:setIconAction={'tp-quick-presets'}
            onclick={toggleQuickPresetsMenu}
            class="icon-btn"
            class:active={showQuickPresetsMenu}
            title="Quick setup presets - one-click configurations"
          ></button>
          {#if showQuickPresetsMenu}
            <div class="popup-preset-menu">
              <div class="preset-menu-header">Quick setup presets</div>
              <div class="preset-menu-list">
                {#each quickSetupPresets as preset}
                  <button class="preset-menu-item" onclick={() => { applyQuickPreset(preset); toggleQuickPresetsMenu(); }} title={preset.desc}>
                    <div class="preset-preview" style="background: {preset.config.backgroundColor}; color: {preset.config.textColor};">
                      <span class="preview-text" style="font-size: 10px;">Aa</span>
                    </div>
                    <div class="preset-info">
                      <div class="preset-menu-name">{preset.name}</div>
                      <div class="preset-menu-desc">{preset.desc}</div>
                    </div>
                    <div class="preset-menu-icon" use:setIconAction={preset.icon}></div>
                  </button>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      {:else if control.id === 'time-display'}
        <!-- Time Display -->
        {#if targetSeconds !== null}
          <!-- Target mode: stage time against the target this script is budgeted for.
               It replaces the WPM estimate rather than sitting beside it — two different
               "remaining" numbers on screen at once is worse than none. -->
          <div class="control-with-popup">
            <button
              class="time-display time-display-target"
              class:large={largeTimeDisplay}
              class:warning={isTimeWarning}
              class:overtime={isOvertime}
              class:behind={paceStatus === 'behind'}
              class:ahead={paceStatus === 'ahead'}
              onclick={toggleTargetPopup}
              title={`Elapsed ${formatClock(elapsedSeconds)} of ${formatClock(targetSeconds)} (${targetSource}) — click to change the target`}
            >
              <span class="time-value elapsed">{formatClock(elapsedSeconds)}</span>
              <span class="time-separator">/</span>
              <span class="time-value remaining">{formatClock(remainingSeconds, { signed: true })}</span>
              {#if paceStatus === 'behind' || paceStatus === 'ahead'}
                <span class="pace-badge">{paceStatus === 'behind' ? 'behind' : 'ahead'}</span>
              {/if}
            </button>
            {#if showTargetPopup}
              <div class="popup-slider popup-target">
                <div class="color-picker-header">Target time</div>
                <div class="target-value">{formatClock(targetSeconds)}</div>
                <div class="target-steps">
                  <button onclick={() => nudgeTarget(-300)} title="−5 min">−5m</button>
                  <button onclick={() => nudgeTarget(-60)} title="−1 min">−1m</button>
                  <button onclick={() => nudgeTarget(-30)} title="−30 s">−30s</button>
                  <button onclick={() => nudgeTarget(30)} title="+30 s">+30s</button>
                  <button onclick={() => nudgeTarget(60)} title="+1 min">+1m</button>
                  <button onclick={() => nudgeTarget(300)} title="+5 min">+5m</button>
                </div>
                <div class="target-source">
                  {targetSource === 'override' ? 'Set just now' : targetSource === 'frontmatter' ? 'Set in the note' : 'Default from settings'}
                </div>
                <div class="popup-buttons">
                  {#if targetOverrideSeconds !== null}
                    <button onclick={() => setTargetOverride(null)} class="btn-close-popup">Use the note's target</button>
                  {/if}
                  <button onclick={toggleTargetPopup} class="btn-close-popup">Close</button>
                </div>
              </div>
            {/if}
          </div>
        {:else if showElapsedTime || showTimeEstimation}
          <!-- No target on this script: offer one. Without this the target feature is only
               reachable by editing frontmatter, which is not a discoverable path. -->
          <div class="control-with-popup">
            <button
              class="btn-set-target icon-btn"
              use:setIconAction={'alarm-clock-plus'}
              onclick={() => setTargetOverride(120)}
              title="Set a target time for this rehearsal (starts at 2:00)"
              aria-label="Set target time"
            ></button>
          </div>
          {#if timeDisplayStyle === 'compact'}
            <!-- Compact: Click to toggle between elapsed/remaining -->
            <button
              class="time-display time-display-toggle"
              onclick={toggleTimeDisplayMode}
              title={timeDisplayMode === 'elapsed' ? 'Elapsed time (click for remaining)' : `Remaining time at ${speakingPaceWPM} WPM (click for elapsed)`}
            >
              {#if timeDisplayMode === 'elapsed'}
                <span class="time-value">{formatTime(elapsedSeconds)}</span>
                <span class="time-toggle-arrow">&#9654;</span>
              {:else}
                <span class="time-toggle-arrow">&#9664;</span>
                <span class="time-value">~{formatEstimatedTime(estimatedRemainingMinutes)}</span>
              {/if}
            </button>
          {:else}
            <!-- Full: Show both elapsed and remaining -->
            <div class="time-display time-display-full">
              {#if showElapsedTime}
                <span class="time-value elapsed">{formatTime(elapsedSeconds)}</span>
              {/if}
              {#if showElapsedTime && showTimeEstimation}
                <span class="time-separator">|</span>
              {/if}
              {#if showTimeEstimation}
                <span class="time-value remaining">~{formatEstimatedTime(estimatedRemainingMinutes)}</span>
              {/if}
            </div>
          {/if}
        {/if}
      {/if}
  {/snippet}

  <!-- Show controls always (including in full-screen mode) -->
  <!-- Controls visibility and order is configurable via Settings > Toolbar -->
  <div
    class="controls"
    bind:this={controlsEl}
    class:fullscreen-controls={isFullScreen}
    class:density-comfortable={toolbarDensity === 'comfortable'}
    class:show-zone-labels={showZoneLabels}
  >
    {#key iconStyle}
    <!-- Main-bar zones, separated by 1px dividers (only between non-empty zones) -->
    {#each mainBarZones as group, groupIndex (group.zone)}
      {#if groupIndex > 0}
        <div class="tp-divider" aria-hidden="true"></div>
      {/if}
      <div class="tp-zone" data-zone={group.zone} data-zone-label={group.label}>
        {#if showZoneLabels}
          <span class="tp-zone-label">{group.label}</span>
        {/if}
        <div class="tp-zone-controls">
          {#if group.zone === 'display' && !showsMobileInterface()}
            <div class="control-with-popup tp-appearance">
              <button
                use:setIconAction={'palette'}
                onclick={toggleAppearance}
                class="btn-appearance icon-btn"
                class:active={showAppearance}
                aria-label="Appearance"
                aria-haspopup="true"
                aria-expanded={showAppearance}
                title="Appearance: font size, font, spacing, colors, opacity"
              ></button>
              {#if showAppearance}
                <div class="popup-panel tp-appearance-panel">
                  {#each group.controls as control (control.id)}
                    <div class="tp-appearance-item">
                      {@render renderControl(control)}
                      <span class="tp-appearance-name">{control.name}</span>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {:else}
          {#each group.controls as control (control.id)}
            <!-- Slot wraps each control so comfortable density can show a label under it -->
            <span class="tp-control-slot" data-control-label={control.name}>
              {@render renderControl(control)}
              {#if toolbarDensity === 'comfortable' && control.zone !== 'readout'}
                <span class="tp-control-label">{control.name}</span>
              {/if}
            </span>
          {/each}
          {/if}
        </div>
      </div>
    {/each}

    <!-- Refresh button (only when note is pinned) -->
    {#if isPinned}
      <button
        use:setIconAction={'tp-refresh'}
        onclick={refreshPinnedNote}
        class="btn-refresh icon-btn"
        title="Refresh pinned note"
      >
      </button>
    {/if}

    <!-- Flex spacer separates the button stream from the right-aligned readout -->
    <div class="tp-spacer" bind:this={readoutSpacerEl}></div>

    <!-- Keyboard shortcuts: dimmed with an amber dot while the prompter does not have the keyboard;
         one click gives it the keyboard. Replaces the hint and badge that sat on the script (ISC-156). -->
    {#if !showsMobileInterface()}
      <div class="control-with-popup tp-keys">
        <button
          class="tp-keys-btn icon-btn"
          class:tp-keys-off={!isTeleprompterFocused}
          class:active={showShortcutsList}
          aria-label={isTeleprompterFocused ? 'Keyboard shortcuts on: show the list' : 'Keyboard shortcuts off: click to turn on and show the list'}
          title={isTeleprompterFocused ? 'Keyboard shortcuts on: click for the list' : 'Keyboard shortcuts off: click to turn on and show the list'}
          aria-haspopup="dialog"
          aria-expanded={showShortcutsList}
          onclick={toggleShortcutsList}
        >
          <span class="tp-inline-icon" use:lucideIcon={'keyboard'}></span>
          {#if !isTeleprompterFocused}<span class="tp-keys-dot"></span>{/if}
        </button>
        {#if showShortcutsList}
          <div class="popup-panel tp-keys-panel" role="dialog" aria-label="Keyboard shortcuts">
            <div class="tp-keys-title">Keyboard shortcuts</div>
            <div class="tp-keys-note">{isTeleprompterFocused ? 'They work now.' : 'Click the script to turn them on.'}</div>
            <table class="tp-keys-table">
              <tbody>
                {#each shortcutRows(customHotkeys, plugin?.settings?.pedalArrowKeys === true) as row (row.action)}
                  <tr><td class="tp-keys-keys">{row.keys}</td><td>{row.action}</td></tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>
    {/if}

    <!-- The clock, on the bar while it fits (fitReadout) -->
    {#if readoutControl && (showElapsedTime || showTimeEstimation || targetSeconds !== null) && readoutInBar && !showsMobileInterface()}
      <div class="tp-readout-zone" data-zone="readout">
        {@render renderControl(readoutControl)}
      </div>
    {/if}

    <!-- ⋯ More overflow menu: progressive disclosure for low-frequency controls -->
    {#if moreMenuGroups.length > 0}
      <div class="control-with-popup tp-more">
        <button
          use:setIconAction={'more-horizontal'}
          onclick={toggleMoreMenu}
          class="btn-more icon-btn"
          class:active={showMoreMenu}
          aria-label="More controls"
          aria-haspopup="true"
          aria-expanded={showMoreMenu}
          title="More controls"
        ></button>
        {#if showMoreMenu}
          <div class="popup-panel tp-more-menu">
            {#each moreMenuGroups as group (group.zone)}
              <div class="tp-more-group-label">{group.label}</div>
              <div class="tp-more-group">
                {#each group.controls as control (control.id)}
                  {@render renderControl(control)}
                {/each}
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
    {/key}

  </div>

  <!-- Readout row: its own strip under the buttons. Inside the button bar it competed for
       width with every pinned icon and got clipped off the right edge in a narrow window. -->
  {#if readoutControl && (showElapsedTime || showTimeEstimation || targetSeconds !== null) && (!readoutInBar || showsMobileInterface())}
    <div class="tp-readout-row" data-zone="readout">
      {@render renderControl(readoutControl)}
    </div>
  {/if}

  <div class="main-content">
    <!-- Rehearsal clock over the reading area. Anchored to .main-content (not the window) so it
         never lands on the toolbar or behind the section panel, and mirrored with the same flip
         as the script, because this screen feeds the prompter glass. -->
    {#if targetSeconds !== null && sessionState !== 'idle' && showTimeOverlay}
      <div
        class="rehearsal-overlay"
        class:warning={isTimeWarning}
        class:overtime={isOvertime}
        class:paused={sessionState === 'paused'}
        style={`top: 12px; ${flipHorizontal ? 'left' : 'right'}: ${!flipHorizontal && showNavigation ? navigationWidth + 18 : 18}px; transform: ${flipHorizontal ? 'scaleX(-1) ' : ''}${flipVertical ? 'scaleY(-1)' : ''};`}
      >
        <span class="rehearsal-remaining">{formatClock(remainingSeconds, { signed: true })}</span>
        <span class="rehearsal-meta">
          {formatClock(elapsedSeconds)} / {formatClock(targetSeconds)}
          {#if sessionState === 'paused'}· pausado{/if}
        </span>
      </div>
    {/if}
    <!-- Voice status: in the reading area (bottom left), never over the toolbar or the clock (ISC-184). -->
    {#if (voiceTrackingActive || voiceTrackingStatus === 'initializing') && (settings.voiceTrackingShowIndicator || voicePaused)}
      <div class="voice-status-overlay">
        <div class="voice-status-indicator" class:listening={voiceTrackingStatus === 'listening' && !voicePaused}>
          <span class="voice-icon" use:lucideIcon={voicePaused ? 'pause' : 'mic'}></span>
          <span class="voice-status-text">
            {#if voicePaused}
              Paused. Say "Prompter, resume"
            {:else if voiceTrackingStatus === 'listening'}
              Listening...
            {:else if voiceTrackingStatus === 'initializing'}
              {#if voiceDownloadProgress > 0 && voiceDownloadProgress < 100}
                Downloading model... {voiceDownloadProgress}%
              {:else}
                Initializing...
              {/if}
            {:else}
              Voice Active
            {/if}
          </span>
        </div>
        {#if voiceTrackingStatus === 'initializing' && voiceDownloadProgress > 0}
          <div class="voice-progress-bar">
            <div class="voice-progress-fill" style="width: {voiceDownloadProgress}%"></div>
          </div>
        {/if}
        {#if lastRecognizedText}
          <div class="voice-recognized-text">"{lastRecognizedText}"</div>
        {/if}
      </div>
    {/if}

    <!-- Read-aloud status: in the reading area, bottom centre. At the top it sat behind the toolbar, unseen (ISC-244).
         Mirrored with the script, because "Your turn" has to be read on the prompter glass. -->
    {#if ttsPlaybackState !== 'idle' || ttsError}
      <div
        class="tts-status-overlay"
        role="status"
        style={`transform: translateX(-50%)${flipHorizontal ? ' scaleX(-1)' : ''}${flipVertical ? ' scaleY(-1)' : ''};`}
      >
        <div class="tts-status-indicator" class:playing={ttsPlaybackState === 'playing' && !ttsError} class:failed={!!ttsError} class:your-turn={ttsPlaybackState === 'playing' && ttsPhase === 'your-turn' && !ttsError}>
          <span class="tts-status-icon" use:lucideIcon={ttsError ? 'alert-triangle' : ttsPlaybackState !== 'playing' ? 'pause' : ttsPhase === 'your-turn' ? 'mic' : ttsPhase === 'preparing' ? 'loader' : 'volume-2'}></span>
          <span class="tts-status-text">
            {ttsError ? 'Read aloud stopped' : ttsPlaybackState !== 'playing' ? 'TTS paused' : ttsPhase === 'your-turn' ? 'Your turn' : ttsPhase === 'preparing' ? 'Preparing voice' : 'Reading aloud'}
          </span>
          {#if ttsPlaybackState !== 'idle'}
            <span class="tts-sentence-info">{ttsCurrentSentence + 1}/{ttsTotalSentences}</span>
          {/if}
          {#if ttsLoop && !ttsError}
            <span class="tts-status-icon" use:lucideIcon={'repeat-1'} title="Looping this sentence"></span>
          {/if}
        </div>
        {#if ttsError}
          <div class="tts-status-error">{ttsError}</div>
        {/if}
      </div>
    {/if}

    <!-- The take that just ended: one line, the same text the other window and the phone show.
         Mirrored with the script, like the clock, because this screen feeds the prompter glass. -->
    {#if takeCardShown}
      <div
        class="take-card"
        class:on-target={takeCardShown.verdict === 'on-target'}
        class:over={takeCardShown.verdict === 'over'}
        class:under={takeCardShown.verdict === 'under'}
        class:partial={!takeCardShown.complete}
        role="status"
        style={`top: ${targetSeconds !== null && sessionState !== 'idle' && showTimeOverlay ? 88 : 12}px; transform: translateX(-50%)${flipHorizontal ? ' scaleX(-1)' : ''}${flipVertical ? ' scaleY(-1)' : ''};`}
      >
        <span class="take-card-line">{takeCardShown.text}</span>
        <button
          class="take-card-close clickable-icon"
          use:setIconAction={'x'}
          onclick={() => showTake(null)}
          aria-label="Dismiss the take"
        ></button>
      </div>
    {/if}
    <div
      class="content-area"
      class:tp-show-cues={stageCueDisplay === 'dim'}
      class:tp-plain-cues={stageCueDisplay === 'show'}
      class:focus-mode-active={focusMode && showEyeline}
      style="--focus-eyeline-pos: {eyelinePosition}%; --focus-opacity: {focusModeOpacity}; --focus-range: {focusModeRange * 5}%;"
      bind:this={contentArea}>
      <!-- Eyeline Indicator -->
      {#if showEyeline}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="eyeline-indicator"
          class:dragging={isDraggingIndicator}
          style="top: {eyelinePixelTop}px;"
          onmousedown={startDragEyeline}
        >
          <svg class="eyeline-triangle" viewBox="0 0 100 100">
            <!-- Arrow pointing RIGHT -->
            <path d="M 90,50 10,90 10,10 Z" />
          </svg>
        </div>
      {/if}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="markdown-content"
        class:align-left={textAlignment === 'left'}
        class:align-center={textAlignment === 'center'}
        class:align-right={textAlignment === 'right'}
        class:align-rtl={textAlignment === 'rtl'}
        ondblclick={handleDoubleClickToEdit}
        style="--base-font-size: {fontSize}px; --line-height: {lineHeight}; padding: {paddingTop}px {paddingRight}px {paddingBottom}px {paddingLeft}px; letter-spacing: {letterSpacing}px; opacity: {opacity / 100}; color: {textColor}; background-color: {backgroundColor};"
        style:font-family={fontFamily}>
        {#if viewMode === 'rendered'}
          {@html renderedHTML}
        {:else}
          <pre class="plain-text-content">{content}</pre>
        {/if}
      </div>
    </div>

    {#if showNavigation}
      <div class="navigation-panel" style="width: {navigationWidth}px;">
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="resize-handle" onmousedown={startResize} role="separator" aria-label="Resize navigation panel"></div>
        <div class="nav-header">
          <strong>Jump to Section</strong>
          {#if sectionBullets.size > 0}
            {@const allOpen = [...sectionBullets.keys()].every(id => openBullets.has(id))}
            <button
              class="bullets-toggle"
              class:open={allOpen}
              onclick={() => { openBullets = toggleAllBullets(sectionBullets.keys(), openBullets) }}
              title={allOpen ? 'Hide all bullets' : 'Show all bullets'}
              aria-label={allOpen ? 'Hide all bullets' : 'Show all bullets'}
            ><span use:setIconAction={'list'}></span></button>
          {/if}
        </div>

        <!-- Progress summary: one compact row, so the section titles get the room (ISC-135) -->
        <div class="nav-progress-summary" title="Progress, time remaining and word count">
          <div class="nav-progress-bar-container" aria-hidden="true">
            <div class="nav-progress-bar-fill" style="width: {scrollPercentage}%"></div>
          </div>
          <span class="nav-progress-line">{progressLine(
            scrollPercentage,
            showTimeEstimation && targetSeconds === null && estimatedRemainingMinutes > 0 ? estimatedRemainingMinutes : null,
            totalWordCount
          )}</span>
        </div>

        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="nav-items"
          bind:this={navItemsEl}
          onwheel={markNavManualScroll}
          ontouchmove={markNavManualScroll}
        >
          {#each headers() as header}
            {#if isHeaderVisible(header)}
              <div class="nav-item-wrapper level-{header.level}" class:active={header.id === navHighlightId} data-nav-id={header.id}>
                {#if header.hasChildren}
                  <button
                    class="collapse-toggle"
                    onclick={(e) => {
                      e.stopPropagation()
                      toggleHeaderCollapse(header.id)
                    }}
                  >
                    {collapsedHeaders.has(header.id) ? '▶' : '▼'}
                  </button>
                {:else}
                  <span class="collapse-spacer"></span>
                {/if}
                <button
                  class="nav-item"
                  class:active={header.id === navHighlightId}
                  aria-current={header.id === navHighlightId ? 'location' : undefined}
                  onclick={() => jumpFromNavigation(header.id)}
                  oncontextmenu={(e) => { e.preventDefault(); void startTTSFromSection(header.id) }}
                  title="Click: jump to section | Right-click: read from here"
                >
                  {header.text}
                </button>
                {#if sectionBullets.has(header.id)}
                  <button
                    class="bullets-toggle"
                    class:open={openBullets.has(header.id)}
                    aria-expanded={openBullets.has(header.id)}
                    onclick={() => toggleBullets(header.id)}
                    title={openBullets.has(header.id) ? 'Hide bullets' : 'Show bullets'}
                    aria-label="{openBullets.has(header.id) ? 'Hide' : 'Show'} bullets of {header.text}"
                  ><span use:setIconAction={'list'}></span></button>
                {/if}
              </div>
              {#if openBullets.has(header.id)}
                {#each sectionBullets.get(header.id) ?? [] as label, bullet}
                  {#if label}
                    <button
                      class="nav-bullet level-{header.level}"
                      onclick={() => jumpFromBullet(header.id, bullet)}
                      oncontextmenu={(e) => { e.preventDefault(); void startTTSFromSection(header.id, bullet) }}
                      title="Click: jump to bullet | Right-click: read from here"
                    >{label}</button>
                  {/if}
                {/each}
              {/if}
            {/if}
          {/each}
        </div>
      </div>
    {/if}
  </div>

  <!-- Progress Indicator - Three styles: progress-bar, scrollbar, none -->

  <!-- Option A: Simple Progress Bar (horizontal at bottom) -->
  {#if progressIndicatorStyle === 'progress-bar' && !showNavigation}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="progress-bar-container"
      onclick={handleProgressBarClick}
      role="progressbar"
      tabindex="0"
      aria-valuenow={scrollPercentage}
      aria-valuemin="0"
      aria-valuemax="100"
      aria-label="Reading progress - click to jump to position"
    >
      <!-- Progress fill -->
      <div class="progress-bar-fill" style="width: {scrollPercentage}%"></div>

      <!-- Section markers -->
      {#each headers() as header, index}
        {@const markerPosition = contentArea && headerElements.get(header.id)
          ? (headerElements.get(header.id)!.offsetTop / Math.max(contentArea.scrollHeight, 1)) * 100
          : (index / Math.max(headers().length - 1, 1)) * 100
        }
        <div
          class="progress-bar-marker"
          style="left: {markerPosition}%"
          data-level={header.level}
          title={header.text}
        ></div>
      {/each}

      <!-- Progress info overlay -->
      <div class="progress-bar-info">
        <span class="progress-percentage">{scrollPercentage}%</span>
        {#if showTimeEstimation && targetSeconds === null && estimatedRemainingMinutes > 0}
          <span class="progress-time-remaining">
            {estimatedRemainingMinutes < 1 ? '< 1' : Math.round(estimatedRemainingMinutes)} min left
          </span>
        {/if}
      </div>
    </div>
  {/if}

  <!-- Option B: Enhanced Scrollbar (vertical on right side) -->
  {#if progressIndicatorStyle === 'scrollbar' && !showNavigation}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      class="progress-scrollbar"
      bind:this={minimapElement}
      onclick={handleMinimapClick}
      role="button"
      tabindex="0"
      aria-label="Document overview - click to jump to position"
    >
      <!-- Viewport indicator -->
      {#if contentArea}
        <div
          class="progress-scrollbar-viewport"
          style="
            top: {(scrollPosition / Math.max(contentArea.scrollHeight, 1)) * 100}%;
            height: {Math.max((contentArea.clientHeight / Math.max(contentArea.scrollHeight, 1)) * 100, 5)}%;
          "
        >
          <span class="progress-scrollbar-percentage">{scrollPercentage}%</span>
        </div>
      {/if}

      <!-- Section markers -->
      {#each headers() as header, index}
        {@const markerPosition = contentArea && headerElements.get(header.id)
          ? (headerElements.get(header.id)!.offsetTop / Math.max(contentArea.scrollHeight, 1)) * 100
          : (index / Math.max(headers().length - 1, 1)) * 100
        }
        <div
          class="progress-scrollbar-marker"
          style="top: {markerPosition}%"
          data-level={header.level}
          title={header.text}
        ></div>
      {/each}
    </div>
  {/if}

  <!-- Option C: None - No progress indicator shown -->

  <!-- No status bar of its own: Obsidian's status bar covered it, and the note name and play state
       are on the tab and the Play button (ISC-157). -->
</div>

<style>
  /* Floating window. The whole window fades, so the text needs an edge to stay readable. */
  .tp-floating .content-area {
    text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000;
  }

  .tp-floating .focus-hint,
  .tp-floating-locked .controls {
    display: none;
  }

  /* The Prompter has 600 pixels and is read from a distance: the script gets them. */
  .tp-floating-prompter .controls,
  .tp-floating-prompter .tp-readout-row,
  .tp-floating-prompter .navigation-panel {
    display: none;
  }

  .tp-floating-bar {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.25rem 0.5rem;
    flex-shrink: 0;
    background: var(--background-secondary);
    font-size: var(--font-ui-small);
    /* Same stacking as .controls: the root starts under Obsidian's view header, which covers anything lower. */
    position: relative;
    z-index: 10;
  }

  .tp-floating-see-through {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex: 1;
  }

  .tp-floating-handle {
    position: absolute;
    top: 0.5rem;
    left: 0.5rem;
    z-index: 1000;
    min-width: 28px;
    height: 28px;
    padding: 0 0.5rem;
    border-radius: 14px;
    background: var(--interactive-accent);
    color: var(--text-on-accent);
    opacity: 0.6;
  }

  .tp-floating-handle-label {
    display: none;
  }

  .tp-floating-handle:hover {
    opacity: 1;
  }

  .tp-floating-handle:hover .tp-floating-handle-label {
    display: inline;
  }

  .tp-floating-error {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem;
    flex-shrink: 0;
    background: var(--background-modifier-error);
    color: var(--text-on-accent);
  }

  .tp-floating-main-unlock {
    flex-shrink: 0;
    margin: 0.25rem;
  }

  /* Phone: clear the status bar at the top, and put the controls at the bottom where a thumb
     reaches them, above Obsidian's own navigation bar. The variables are Obsidian's; each falls
     back to the system safe area, then to nothing. */
  .teleprompter-plus.tp-phone {
    padding-top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
    padding-bottom: calc(var(--navbar-height, 0px) + var(--navbar-bottom-offset, env(safe-area-inset-bottom, 0px)) + 8px);
    box-sizing: border-box;
  }

  /* Below Obsidian's own floating header buttons, not just the status bar: on a phone Obsidian
     publishes that height as --view-top-spacing. */
  .teleprompter-plus.tp-phone {
    padding-top: var(--view-top-spacing, var(--safe-area-inset-top, env(safe-area-inset-top, 0px)));
  }

  /* A phone column is narrow: the desktop margins (2rem plus 40px each side) left a strip of text
     in the middle of empty black. Keep only room for the reading arrow on the left. */
  .teleprompter-plus.tp-phone .content-area {
    padding: 0.5rem 0.5rem 0.5rem 0;
  }

  .teleprompter-plus.tp-phone .markdown-content {
    padding-left: min(var(--padding-horizontal, 40px), 2.5rem);
    padding-right: min(var(--padding-horizontal, 40px), 0.75rem);
  }

  .teleprompter-plus.tp-phone > .controls {
    order: 10;
    border-bottom: none;
    border-top: 1px solid var(--background-modifier-border);
  }

  .teleprompter-plus.tp-phone > .tp-readout-row {
    order: 9;
  }

  /* With the bar at the bottom, a menu that drops down lands under Obsidian's navigation bar.
     On the phone every menu opens upward instead, as a sheet across the screen above the bar,
     anchored to the bar rather than its button so none is cut off at the screen edge. */
  .teleprompter-plus.tp-phone > .controls .control-with-popup {
    position: static;
  }

  .teleprompter-plus.tp-phone > .controls :is(.popup-slider, .popup-panel, .popup-padding, .popup-font-list, .popup-color-picker, .popup-preset-menu) {
    top: auto;
    bottom: calc(100% + 0.5rem);
    left: 0.5rem;
    right: 0.5rem;
    transform: none;
    min-width: 0;
    max-height: 60vh;
    overflow-y: auto;
    animation: none;
  }

  .teleprompter-plus {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
    background: var(--background-primary);
    color: var(--text-normal);
    overflow: hidden;
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    outline: none; /* Remove default focus outline */
    transition: box-shadow 0.2s ease;
  }

  /* Focus state - visual indicator when keyboard shortcuts are active */
  .teleprompter-plus.teleprompter-focused {
    box-shadow: inset 0 0 0 3px var(--interactive-accent);
  }

  /* Unfocused hint - shown when teleprompter is not focused */
  .focus-hint {
    position: absolute;
    bottom: 1rem;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(0, 0, 0, 0.7);
    color: #fff;
    padding: 0.5rem 1rem;
    border-radius: 20px;
    font-size: 0.8rem;
    z-index: 100;
    pointer-events: none;
    opacity: 0.8;
    animation: pulse-hint 2s ease-in-out infinite;
  }

  @keyframes pulse-hint {
    0%, 100% { opacity: 0.6; }
    50% { opacity: 0.9; }
  }

  /* Shortcuts active badge - shown when teleprompter has focus */
  .shortcuts-active-badge {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    background: var(--interactive-accent);
    color: var(--text-on-accent);
    padding: 0.25rem 0.5rem;
    border-radius: 4px;
    font-size: 0.7rem;
    font-weight: 600;
    z-index: 100;
    pointer-events: none;
    animation: fadeIn 0.2s ease;
  }

  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  .controls {
    display: flex;
    gap: 0.5rem;
    padding: 0.75rem;
    border-bottom: 1px solid var(--background-modifier-border);
    align-items: center;
    /* Redesigned bar never wraps to a second row — overflow goes to ⋯ More.
       The clock is no longer in here at all: it has its own strip below (.tp-readout-row). */
    flex-wrap: nowrap;
    background: var(--background-primary);
    position: relative;
    /* Above the fixed eyeline arrow (200): a toolbar popup used to open underneath it. */
    z-index: 250;
    flex-shrink: 0;
    min-width: 0;
  }

  /* ── Redesigned toolbar: zones, dividers, spacer, readout ─────────────── */
  .tp-zone {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
  }

  /* 1px divider between two non-empty zones */
  .tp-divider {
    flex: 0 0 1px;
    align-self: stretch;
    margin: 0.15rem 0.1rem;
    background: var(--background-modifier-border);
  }

  /* Flex spacer pushes the readout + More to the right edge */
  .tp-spacer {
    flex: 1 1 auto;
    min-width: 0.25rem;
  }

  .tp-keys {
    flex: 0 0 auto;
  }

  .tp-keys-btn {
    position: relative;
    flex: 0 0 auto;
    color: var(--interactive-accent);
  }

  .tp-keys-btn.tp-keys-off {
    color: var(--text-muted);
  }

  /* The button sits at the bar's right edge: the list opens inward from it, not centred on it. */
  .tp-keys-panel {
    right: 0;
    left: auto;
    transform: none;
    min-width: 270px;
    animation: none;
  }

  .tp-keys-title {
    font-weight: 600;
    margin-bottom: 0.1rem;
  }

  .tp-keys-note {
    color: var(--text-muted);
    font-size: 0.75rem;
    margin-bottom: 0.4rem;
  }

  .tp-keys-table {
    border-collapse: collapse;
    width: 100%;
  }

  .tp-keys-table td {
    padding: 0.15rem 0.4rem 0.15rem 0;
    font-size: 0.8rem;
    white-space: nowrap;
  }

  .tp-keys-keys {
    font-family: var(--font-monospace);
    color: var(--interactive-accent);
    padding-right: 0.9rem;
  }

  .tp-keys-dot {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--color-orange, #f5a623);
  }

  .tp-readout-zone {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  /* Its own strip under the buttons: the clock stays fully visible however many icons are
     pinned, and the button bar keeps its original no-wrap layout. */
  .tp-readout-row {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    padding: 0.35rem 0.75rem;
    border-bottom: 1px solid var(--background-modifier-border);
    background: var(--background-primary);
    flex-shrink: 0;
    position: relative;
    z-index: 9;
  }

  .tp-more {
    flex: 0 0 auto;
  }

  /* The first zone sits at the bar's left edge: its popups (speed, countdown) open left-aligned, or a
     centred popup is cut off by the pane edge (list item #7, ISC-154). */
  .tp-zone[data-zone="playback"] :global(.popup-slider),
  .tp-zone[data-zone="playback"] :global(.popup-panel) {
    left: 0;
    transform: none;
  }

  /* Appearance panel: no overflow clipping, so each control's own popup can open below it. */
  .tp-appearance-panel {
    left: 0;
    transform: none;
    display: grid;
    grid-template-columns: repeat(2, minmax(150px, auto));
    gap: 0.35rem 0.75rem;
    padding: 0.6rem;
  }

  .tp-appearance-item {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    position: relative;
  }

  /* A control opened from the panel drops its own popup left-aligned under it, not centred off the pane edge. */
  .tp-appearance-item :global(.popup-slider),
  .tp-appearance-item :global(.popup-panel) {
    left: 0;
    transform: none;
  }

  .tp-appearance-name {
    font-size: 0.8rem;
    color: var(--text-muted);
    white-space: nowrap;
  }

  /* Per-control slot — base layout is just the control; comfortable density
     turns it into an icon-over-label column. */
  .tp-zone-controls {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
  }

  .tp-control-slot {
    display: inline-flex;
    align-items: center;
  }

  .tp-control-label {
    display: none;
  }

  /* ── Zone sub-labels (toolbarShowZoneLabels) ───────────────────────────── */
  .tp-zone {
    flex-direction: row;
  }

  .controls.show-zone-labels .tp-zone {
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
  }

  .tp-zone-label {
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-muted);
    line-height: 1;
    padding-left: 0.1rem;
  }

  /* When zone labels show, the divider should span the taller two-row zone. */
  .controls.show-zone-labels .tp-divider {
    margin: 0.1rem;
  }

  /* ── Comfortable density (toolbarDensity) ──────────────────────────────── */
  .controls.density-comfortable .tp-control-slot {
    flex-direction: column;
    gap: 0.15rem;
  }

  .controls.density-comfortable .tp-control-label {
    display: block;
    font-size: 0.6rem;
    font-weight: 600;
    line-height: 1;
    color: var(--text-muted);
    white-space: nowrap;
    max-width: 4.5rem;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: center;
  }

  /* HERO: play-pause is visually dominant — larger, filled accent, own emphasis. */
  .btn-play.is-hero {
    min-width: 2.5rem;
    min-height: 2.5rem;
    padding: 0.45rem;
    border-radius: 6px;
    background: var(--interactive-accent);
    border-color: var(--interactive-accent);
    color: var(--text-on-accent);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  }

  .btn-play.is-hero:hover {
    background: var(--interactive-accent-hover);
    border-color: var(--interactive-accent-hover);
    color: var(--text-on-accent);
    filter: brightness(1.03);
  }

  .btn-play.is-hero :global(svg) {
    width: 1.25rem;
    height: 1.25rem;
  }

  /* ── ONE toggle-state language (active = filled accent + soft ring) ────── */
  /* Applied to every toggle button on the bar and in the More menu. */
  .controls .icon-btn.active,
  .controls .btn-nav.active,
  .controls .btn-eyeline.active,
  .controls .btn-pin.active,
  .controls .btn-keep-awake.active,
  .controls .btn-auto-pause.active,
  .controls .btn-fullscreen.active,
  .controls .btn-progress-indicator.active,
  .controls .btn-focus-mode.active,
  .controls .btn-flip-h.active,
  .controls .btn-flip-v.active,
  .controls .btn-minimap.active,
  .controls .btn-voice.active,
  .controls .btn-tts.active,
  .controls .btn-more.active {
    background: var(--interactive-accent);
    border-color: var(--interactive-accent);
    color: var(--text-on-accent);
    box-shadow: 0 0 0 2px var(--background-primary), 0 0 0 4px var(--interactive-accent);
  }

  .controls .icon-btn.active :global(svg),
  .controls .icon-btn.active :global(svg *) {
    color: var(--text-on-accent);
  }

  /* The hero keeps its dominant fill even when active (playing) — no extra ring. */
  .btn-play.is-hero.active {
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  }

  /* ── ⋯ More overflow menu ──────────────────────────────────────────────── */
  .tp-more-menu {
    right: 0;
    left: auto;
    transform: none;
    min-width: 200px;
    max-height: 60vh;
    overflow-y: auto;
    padding: 0.4rem;
  }

  .tp-more-group-label {
    font-size: 0.65rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-muted);
    padding: 0.5rem 0.4rem 0.25rem;
  }

  .tp-more-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    padding: 0 0.2rem 0.3rem;
  }

  /* Popups opened from inside the More menu should anchor to the menu, not the
     viewport edge, so keep nested control-with-popup positioning relative. */
  .tp-more-menu .control-with-popup {
    position: relative;
  }

  /* Temporarily shown controls in full-screen mode */
  .fullscreen-controls {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    z-index: 500;
    background: rgba(var(--background-primary-rgb), 0.95);
    backdrop-filter: blur(5px);
    animation: fadeIn 0.2s ease-in;
  }

  .btn-nav,
  .btn-eyeline,
  .btn-play,
  .btn-reset,
  .btn-fullscreen,
  .btn-pin,
  .btn-keep-awake,
  .btn-auto-pause,
  .btn-refresh,
  .btn-progress-indicator,
  .btn-alignment {
    padding: 0.4rem 0.75rem;
    border-radius: 4px;
    border: 1px solid var(--background-modifier-border);
    background: var(--interactive-normal);
    color: var(--text-normal);
    cursor: pointer;
    transition: all 0.2s;
    font-size: 0.9rem;
  }

  .btn-nav:hover,
  .btn-eyeline:hover,
  .btn-play:hover,
  .btn-reset:hover,
  .btn-pin:hover,
  .btn-keep-awake:hover,
  .btn-auto-pause:hover,
  .btn-refresh:hover,
  .btn-fullscreen:hover,
  .btn-progress-indicator:hover,
  .btn-alignment:hover {
    background: var(--interactive-hover);
  }

  .btn-nav.active,
  .btn-eyeline.active,
  .btn-pin.active,
  .btn-keep-awake.active,
  .btn-auto-pause.active,
  .btn-fullscreen.active,
  .btn-progress-indicator.active {
    background: var(--interactive-accent);
    color: var(--text-on-accent);
  }

  /* Text alignment styles */
  .markdown-content.align-left {
    text-align: left;
  }

  .markdown-content.align-center {
    text-align: center;
  }

  .markdown-content.align-right {
    text-align: right;
  }

  .markdown-content.align-rtl {
    direction: rtl;
    text-align: right;
  }

  /* Embedded notes styles */
  .embedded-note {
    margin: 1em 0;
    padding: 1em;
    background: rgba(var(--background-modifier-border-rgb, 128, 128, 128), 0.15);
    border-left: 3px solid var(--interactive-accent);
    border-radius: 4px;
  }

  .embedded-note-title {
    font-size: 0.85em;
    font-weight: 600;
    color: var(--text-muted);
    margin-bottom: 0.75em;
    padding-bottom: 0.5em;
    border-bottom: 1px solid rgba(var(--background-modifier-border-rgb, 128, 128, 128), 0.3);
  }

  /* Dynamically created via JavaScript template strings */
  :global(.embedded-note-content) {
    font-size: 0.95em;
  }

  :global(.embedded-note-content h1),
  :global(.embedded-note-content h2),
  :global(.embedded-note-content h3) {
    font-size: 1.1em;
    margin-top: 0.5em;
  }

  .embed-error {
    color: var(--text-error);
    font-style: italic;
    padding: 0.5em;
    background: rgba(var(--color-red-rgb, 255, 0, 0), 0.1);
    border-radius: 4px;
  }

  /* Diagram placeholder styles */
  :global(.diagram-placeholder) {
    display: flex;
    align-items: center;
    gap: 0.5em;
    margin: 1em 0;
    padding: 1em 1.5em;
    background: linear-gradient(135deg,
      rgba(var(--interactive-accent-rgb, 124, 58, 237), 0.1) 0%,
      rgba(var(--interactive-accent-rgb, 124, 58, 237), 0.05) 100%);
    border: 1px dashed rgba(var(--interactive-accent-rgb, 124, 58, 237), 0.3);
    border-radius: 8px;
    color: var(--text-muted);
    font-size: 1.1em;
  }

  :global(.diagram-placeholder .diagram-type) {
    font-weight: 600;
    color: var(--interactive-accent);
  }

  /* Time Display Styles - Click to toggle */
  .time-display {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.4rem 0.75rem;
    background: var(--background-secondary);
    border: 1px solid var(--background-modifier-border);
    border-radius: 10px;
    font-size: 0.95rem;
    font-weight: 700;
    /* Tabular numerals so the readout doesn't jitter as digits change. */
    font-variant-numeric: tabular-nums;
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    color: var(--text-normal);
    cursor: pointer;
    transition: background 0.15s ease, transform 0.1s ease;
  }

  .time-display:hover {
    background: rgba(var(--interactive-accent-rgb), 0.2);
  }

  .time-display:active {
    transform: scale(0.97);
  }

  .time-value {
    color: var(--interactive-accent);
  }

  .time-toggle-arrow {
    color: var(--text-muted);
    opacity: 0.5;
    font-size: 0.65rem;
    transition: opacity 0.15s ease;
  }

  .time-display:hover .time-toggle-arrow {
    opacity: 0.8;
  }

  /* Full display mode (both times) */
  .time-display-full {
    cursor: default;
    gap: 0.5rem;
  }

  .time-display-full .time-value.elapsed {
    color: var(--interactive-accent);
  }

  .time-display-full .time-value.remaining {
    color: var(--text-muted);
  }

  /* ===== Target mode: elapsed / remaining against the script's budgeted duration ===== */
  .time-display-target {
    gap: 0.35rem;
    border-color: var(--background-modifier-border);
  }

  /* Readable from presenting distance without taking the toolbar over. */
  .time-display-target.large {
    font-size: 1.45rem;
    padding: 0.45rem 0.9rem;
  }

  .time-display-target .time-value.elapsed {
    color: var(--text-normal);
  }

  .time-display-target .time-value.remaining {
    color: var(--interactive-accent);
  }

  /* Amber inside the warning band, red once the target is passed. Colour is a background
     wash rather than a flashing animation — this sits in frame while he is presenting. */
  .time-display-target.warning {
    background: rgba(224, 168, 0, 0.18);
    border-color: rgba(224, 168, 0, 0.55);
  }

  .time-display-target.warning .time-value.remaining {
    color: #e0a800;
  }

  .time-display-target.overtime {
    background: rgba(220, 70, 70, 0.2);
    border-color: rgba(220, 70, 70, 0.6);
  }

  .time-display-target.overtime .time-value.remaining {
    color: #dc4646;
  }

  .pace-badge {
    font-size: 0.65em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 0.1em 0.4em;
    border-radius: 6px;
    background: var(--background-modifier-border);
    color: var(--text-muted);
  }

  .time-display-target.behind .pace-badge {
    background: rgba(220, 70, 70, 0.22);
    color: #dc4646;
  }

  .time-display-target.ahead .pace-badge {
    background: rgba(70, 160, 220, 0.22);
    color: #46a0dc;
  }

  /* Clock over the reading area: big enough to read at distance, translucent so it never
     hides a line of script, and out of the way of pointer events. */
  .rehearsal-overlay {
    position: absolute;
    /* top / left / right and the mirror transform come from the style attribute: they depend on
       the section panel's live width and on the prompter flip. */
    z-index: 40;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.1rem;
    padding: 0.4rem 0.8rem;
    border-radius: 12px;
    background: rgba(0, 0, 0, 0.55);
    border: 1px solid rgba(255, 255, 255, 0.14);
    backdrop-filter: blur(4px);
    pointer-events: none;
    font-variant-numeric: tabular-nums;
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
  }

  .rehearsal-remaining {
    font-size: 2rem;
    font-weight: 700;
    line-height: 1;
    color: #ffffff;
  }

  .rehearsal-meta {
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.68);
  }

  .rehearsal-overlay.warning .rehearsal-remaining {
    color: #ffc233;
  }

  .rehearsal-overlay.overtime {
    background: rgba(120, 20, 20, 0.6);
    border-color: rgba(255, 90, 90, 0.5);
  }

  .rehearsal-overlay.overtime .rehearsal-remaining {
    color: #ff6b6b;
  }

  .rehearsal-overlay.paused {
    opacity: 0.6;
  }

  /* The take that just ended: centred at the top of the reading area, below the clock when the
     clock shows (top comes from the style attribute), so a narrow window never stacks the two. */
  .take-card {
    position: absolute;
    left: 50%;
    z-index: 41;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    max-width: calc(100% - 32px);
    padding: 0.45rem 0.5rem 0.45rem 0.9rem;
    border-radius: 12px;
    background: rgba(0, 0, 0, 0.7);
    border: 1px solid rgba(255, 255, 255, 0.18);
    backdrop-filter: blur(4px);
    color: #ffffff;
    font-size: 1.1rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .take-card.on-target {
    background: rgba(20, 90, 50, 0.75);
    border-color: rgba(90, 220, 140, 0.55);
  }

  .take-card.over {
    background: rgba(120, 20, 20, 0.7);
    border-color: rgba(255, 90, 90, 0.5);
  }

  .take-card.under {
    background: rgba(25, 55, 110, 0.72);
    border-color: rgba(120, 170, 255, 0.5);
  }

  .take-card.partial {
    opacity: 0.8;
  }

  .take-card-line {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .take-card-close {
    flex: 0 0 auto;
    color: rgba(255, 255, 255, 0.8);
  }

  .speed-wpm {
    color: var(--text-muted);
  }

  .btn-fit-target {
    width: 100%;
    margin-top: 0.4rem;
  }

  .btn-set-target {
    font-size: 0.85rem;
    letter-spacing: -0.05em;
  }

  .popup-target {
    min-width: 220px;
    text-align: center;
  }

  .target-value {
    font-size: 1.6rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    margin: 0.35rem 0 0.5rem;
    color: var(--interactive-accent);
  }

  .target-steps {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.25rem;
    margin-bottom: 0.5rem;
  }

  .target-steps button {
    padding: 0.3rem 0.2rem;
    border-radius: 6px;
    border: 1px solid var(--background-modifier-border);
    background: var(--background-secondary);
    color: var(--text-normal);
    font-size: 0.8rem;
    cursor: pointer;
  }

  .target-steps button:hover {
    background: var(--background-modifier-hover);
  }

  .target-source {
    font-size: 0.75rem;
    color: var(--text-muted);
    margin-bottom: 0.4rem;
  }

  .time-separator {
    color: var(--text-muted);
    opacity: 0.5;
  }

  .main-content {
    display: flex;
    flex: 1 1 0;
    min-height: 0;
    overflow: hidden;
    /* Anchor for the rehearsal clock overlay. */
    position: relative;
  }

  .navigation-panel {
    border-left: 1px solid var(--background-modifier-border);
    display: flex;
    flex-direction: column;
    position: relative;
    flex-shrink: 0;
    min-height: 0;
  }

  .resize-handle {
    position: absolute;
    left: -2px;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
    background: transparent;
    transition: background 0.2s;
    z-index: 10;
  }

  .resize-handle::before {
    content: '';
    position: absolute;
    left: 2px;
    top: 0;
    bottom: 0;
    width: 2px;
    background: transparent;
  }

  .resize-handle:hover {
    background: rgba(var(--interactive-accent-rgb), 0.1);
  }

  .resize-handle:hover::before {
    background: var(--interactive-accent);
  }

  .resize-handle:active {
    background: rgba(var(--interactive-accent-rgb), 0.2);
  }

  .resize-handle:active::before {
    background: var(--interactive-accent);
  }

  .nav-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1rem;
    border-bottom: 1px solid var(--background-modifier-border);
    font-size: 0.9rem;
    flex-shrink: 0;
  }

  /* Navigation Progress Summary */
  /* ISC-135: one compact row, so the titles below get the room */
  .nav-progress-summary {
    padding: 6px 12px;
    background: var(--background-secondary);
    border-bottom: 1px solid var(--background-modifier-border);
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex-shrink: 0;
  }

  .nav-progress-bar-container {
    position: relative;
    height: 4px;
    background: var(--background-modifier-border);
    border-radius: 2px;
    overflow: hidden;
  }

  .nav-progress-bar-fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: var(--interactive-accent);
    border-radius: 2px;
    transition: width 0.2s ease-out;
  }

  .nav-progress-line {
    font-size: 0.72rem;
    color: var(--text-muted);
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .nav-items {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    padding: 0.5rem 0 2rem 0;
  }

  .nav-item-wrapper {
    display: flex;
    align-items: center;
    width: 100%;
  }

  .nav-item-wrapper.level-1 {
    padding-left: 0.25rem;
  }

  .nav-item-wrapper.level-2 {
    padding-left: 1rem;
  }

  .nav-item-wrapper.level-3 {
    padding-left: 2rem;
  }

  .collapse-toggle {
    width: 20px;
    height: 20px;
    padding: 0;
    margin-right: 0.25rem;
    border: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 0.7rem;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .collapse-toggle:hover {
    color: var(--text-normal);
    background: var(--background-modifier-hover);
    border-radius: 2px;
  }

  .collapse-spacer {
    width: 20px;
    margin-right: 0.25rem;
    flex-shrink: 0;
  }

  .nav-item {
    flex: 1;
    text-align: left;
    padding: 0.4rem 0.5rem;
    border: none;
    background: transparent;
    color: var(--text-normal);
    cursor: pointer;
    transition: all 0.2s ease;
    font-size: 0.9rem;
    border-radius: 3px;
    border-left: 3px solid transparent;
  }

  /* ISC-249: the bullets of a section, closed until asked for */
  .bullets-toggle {
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    padding: 0;
    margin: 0 0.25rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    box-shadow: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    border-radius: 3px;
  }

  .bullets-toggle span {
    display: flex;
  }

  .bullets-toggle :global(svg) {
    width: 16px;
    height: 16px;
  }

  .bullets-toggle:hover {
    color: var(--text-normal);
    background: var(--background-modifier-hover);
  }

  .bullets-toggle.open {
    color: var(--interactive-accent);
  }

  .nav-bullet {
    display: block;
    width: 100%;
    height: auto;
    padding: 0.3rem 0.5rem 0.3rem 2.75rem;
    border: none;
    box-shadow: none;
    border-radius: 3px;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1.3;
    text-align: left;
    white-space: normal;
    cursor: pointer;
  }

  .nav-bullet.level-2 {
    padding-left: 3.5rem;
  }

  .nav-bullet.level-3 {
    padding-left: 4.5rem;
  }

  .nav-bullet:hover {
    color: var(--text-normal);
    background: var(--background-modifier-hover);
  }

  .nav-item:hover {
    background: var(--background-modifier-hover);
  }

  /* ISC-136: the current section reads from teleprompter distance: strong fill, CSS triangle marker, no emoji.
     The marker sits on the row, in the gutter left of the title, so a vault snippet that restyles the title
     button (its own fill, padding or numbering) cannot hide it or push it over the text. */
  .nav-item.active {
    background: rgba(var(--interactive-accent-rgb), 0.32);
    color: var(--text-normal);
    font-weight: 700;
    border-left-color: var(--interactive-accent);
    box-shadow: 0 0 0 1px rgba(var(--interactive-accent-rgb), 0.45);
  }

  .nav-item-wrapper {
    position: relative;
  }

  .nav-item-wrapper.active::before {
    content: '';
    position: absolute;
    left: 2px;
    top: 50%;
    transform: translateY(-50%);
    border-top: 0.42rem solid transparent;
    border-bottom: 0.42rem solid transparent;
    border-left: 0.6rem solid var(--interactive-accent);
    pointer-events: none;
  }

  .nav-item.active:hover {
    background: rgba(var(--interactive-accent-rgb), 0.4);
  }

  .nav-item-wrapper.level-1 .nav-item {
    font-weight: bold;
  }

  .nav-item-wrapper.level-3 .nav-item {
    font-size: 0.85rem;
  }

  label {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }

  input[type="range"] {
    width: 200px;
  }

  .content-area {
    /* Lets headings size against the reading column, so a phone gets a heading that fits */
    container-type: inline-size;
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 2rem;
    padding-top: 4rem; /* Add extra top padding to avoid control bar overlap */
    position: relative;
  }

  /* Focus Mode - dims text outside the eyeline area */
  .content-area.focus-mode-active {
    --focus-gradient: linear-gradient(
      to bottom,
      rgba(0, 0, 0, var(--focus-opacity, 0.3)) 0%,
      rgba(0, 0, 0, var(--focus-opacity, 0.3)) calc(var(--focus-eyeline-pos, 50%) - var(--focus-range, 15%)),
      rgba(0, 0, 0, 0) calc(var(--focus-eyeline-pos, 50%) - calc(var(--focus-range, 15%) / 2)),
      rgba(0, 0, 0, 0) calc(var(--focus-eyeline-pos, 50%) + calc(var(--focus-range, 15%) / 2)),
      rgba(0, 0, 0, var(--focus-opacity, 0.3)) calc(var(--focus-eyeline-pos, 50%) + var(--focus-range, 15%)),
      rgba(0, 0, 0, var(--focus-opacity, 0.3)) 100%
    );
  }

  .content-area.focus-mode-active::after {
    content: '';
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    pointer-events: none;
    z-index: 5;
    background: var(--focus-gradient);
    transition: opacity 0.3s ease;
  }

  .markdown-content {
    max-width: 100%;
    margin: 0 auto;
    /* A word wider than a phone screen breaks instead of running off the edge */
    overflow-wrap: break-word;
    padding-top: var(--padding-vertical, 20px);
    padding-bottom: calc(var(--padding-vertical, 20px) + 100vh); /* Extra bottom for scrolling */
    padding-left: var(--padding-horizontal, 40px);
    padding-right: var(--padding-horizontal, 40px);
    /* Add extra height to ensure scrollable content */
    min-height: 200vh;
  }

  /* Plain text view mode */
  .plain-text-content {
    font-family: inherit;
    font-size: inherit;
    line-height: inherit;
    white-space: pre-wrap;
    word-wrap: break-word;
    margin: 0;
    padding: 0;
    background: transparent;
    color: inherit;
  }

  .markdown-content :global(h1) {
    font-size: min(calc(var(--base-font-size) * 1.8), 9cqw);
    font-weight: bold;
    margin: 1.2em 0 0.4em 0;
    line-height: 1.3;
    color: var(--text-accent);
  }

  .markdown-content :global(h2) {
    font-size: min(calc(var(--base-font-size) * 1.4), 8cqw);
    font-weight: bold;
    margin: 1.0em 0 0.35em 0;
    line-height: 1.3;
    color: var(--text-accent);
  }

  .markdown-content :global(h3) {
    font-size: calc(var(--base-font-size) * 1.2);
    font-weight: bold;
    margin: 0.8em 0 0.3em 0;
    line-height: 1.3;
    color: var(--text-normal);
  }

  /* Markdown content styles - using :global() for dynamically rendered HTML */
  /* Spacing is in `em`, NOT `rem`, on purpose. Text here scales with
     --base-font-size (px, user-set, often 40-80px for reading distance) while
     `rem` is pinned to the 16px root — so a rem margin shrinks to nothing
     relative to the text as the prompter font grows. At 40px/1.8 a 0.5rem
     margin made the paragraph gap only 22% wider than the line gap, which
     erased the blank-line-as-pause convention the script format depends on.
     `em` resolves against this element's own font-size, so the beat scales. */
  .markdown-content :global(p) {
    font-size: var(--base-font-size) !important;
    line-height: var(--line-height, 1.8);
    margin: 0.8em 0;
  }

  /* Lists */
  .markdown-content :global(ul),
  .markdown-content :global(ol) {
    font-size: var(--base-font-size) !important;
    line-height: var(--line-height, 1.8);
    margin: 0.5rem 0;
    padding-left: 2rem;
  }

  .markdown-content :global(li) {
    margin: 0.25rem 0;
  }

  /* Inline formatting */
  .markdown-content :global(strong) {
    font-weight: bold;
    color: var(--text-accent);
  }

  .markdown-content :global(em) {
    font-style: italic;
    color: var(--text-accent-hover);
  }

  .markdown-content :global(del) {
    text-decoration: line-through;
    opacity: 0.7;
  }

  /* Inline code */
  .markdown-content :global(code) {
    font-family: var(--font-monospace, 'Monaco', 'Courier New', monospace);
    font-size: calc(var(--base-font-size) * 0.9);
    background: var(--background-secondary);
    padding: 0.2rem 0.4rem;
    border-radius: 4px;
    color: var(--text-accent);
  }

  /* Code blocks */
  .markdown-content :global(pre) {
    background: var(--background-secondary);
    border: 2px solid var(--background-modifier-border);
    border-radius: 12px;
    padding: 2rem;
    margin: 2rem 0;
    overflow-x: auto;
    line-height: 1.7;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  }

  .markdown-content :global(pre code) {
    font-family: 'SF Mono', 'Monaco', 'Inconsolata', 'Fira Code', 'Consolas', monospace;
    font-size: calc(var(--base-font-size) * 0.9);
    background: transparent;
    padding: 0;
    border-radius: 0;
    color: var(--text-normal);
    display: block;
    font-weight: 500;
    letter-spacing: 0.02em;
  }

  /* Syntax highlighting */
  .markdown-content :global(.hljs-keyword),
  .markdown-content :global(.hljs-selector-tag),
  .markdown-content :global(.hljs-literal),
  .markdown-content :global(.hljs-section),
  .markdown-content :global(.hljs-link) {
    color: #c678dd; /* Purple for keywords */
  }

  .markdown-content :global(.hljs-string),
  .markdown-content :global(.hljs-title),
  .markdown-content :global(.hljs-name),
  .markdown-content :global(.hljs-type) {
    color: #98c379; /* Green for strings */
  }

  .markdown-content :global(.hljs-number),
  .markdown-content :global(.hljs-symbol),
  .markdown-content :global(.hljs-bullet),
  .markdown-content :global(.hljs-built_in) {
    color: #d19a66; /* Orange for numbers */
  }

  .markdown-content :global(.hljs-comment),
  .markdown-content :global(.hljs-quote) {
    color: #5c6370; /* Gray for comments */
    font-style: italic;
  }

  .markdown-content :global(.hljs-function),
  .markdown-content :global(.hljs-class) {
    color: #61afef; /* Blue for functions */
  }

  .markdown-content :global(.hljs-variable),
  .markdown-content :global(.hljs-attr) {
    color: #e06c75; /* Red for variables */
  }

  /* Links */
  .markdown-content :global(a) {
    color: var(--text-accent);
    text-decoration: underline;
    cursor: pointer;
  }

  .markdown-content :global(a:hover) {
    color: var(--text-accent-hover);
  }

  /* Images */
  .markdown-content :global(img) {
    max-width: 100%;
    height: auto;
    display: block;
    margin: 1.5rem auto;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
  }

  /* Blockquotes */
  .markdown-content :global(blockquote) {
    border-left: 4px solid var(--interactive-accent);
    padding-left: 1.5rem;
    margin: 1rem 0;
    color: var(--text-muted);
    font-style: italic;
  }

  /* Obsidian Callouts */
  .markdown-content :global(.callout) {
    margin: 1.5rem 0;
    padding: 0;
    border-radius: 8px;
    overflow: hidden;
    font-style: normal;
  }

  .markdown-content :global(.callout-title) {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    font-weight: 600;
    font-size: calc(var(--base-font-size) * 0.95);
  }

  .markdown-content :global(.callout-icon) {
    font-size: calc(var(--base-font-size) * 1.1);
    line-height: 1;
  }

  .markdown-content :global(.callout-title-text) {
    flex: 1;
  }

  .markdown-content :global(.callout-content) {
    padding: 0.75rem 1rem 1rem 1rem;
    font-size: var(--base-font-size);
    line-height: var(--line-height, 1.6);
  }

  .markdown-content :global(.callout-content p) {
    margin: 0.5rem 0;
  }

  /* Bodies are full markdown now: a list or a nested callout can open or close the body too. */
  .markdown-content :global(.callout-content > :first-child) {
    margin-top: 0;
  }

  .markdown-content :global(.callout-content > :last-child) {
    margin-bottom: 0;
  }

  /* Callout color variants */
  .markdown-content :global(.callout-info) {
    background: rgba(59, 130, 246, 0.15);
    border-left: 4px solid #3b82f6;
  }
  .markdown-content :global(.callout-info .callout-title) {
    background: rgba(59, 130, 246, 0.2);
    color: #60a5fa;
  }

  .markdown-content :global(.callout-tip) {
    background: rgba(34, 197, 94, 0.15);
    border-left: 4px solid #22c55e;
  }
  .markdown-content :global(.callout-tip .callout-title) {
    background: rgba(34, 197, 94, 0.2);
    color: #4ade80;
  }

  .markdown-content :global(.callout-warning) {
    background: rgba(245, 158, 11, 0.15);
    border-left: 4px solid #f59e0b;
  }
  .markdown-content :global(.callout-warning .callout-title) {
    background: rgba(245, 158, 11, 0.2);
    color: #fbbf24;
  }

  .markdown-content :global(.callout-note) {
    background: rgba(148, 163, 184, 0.15);
    border-left: 4px solid #94a3b8;
  }
  .markdown-content :global(.callout-note .callout-title) {
    background: rgba(148, 163, 184, 0.2);
    color: #cbd5e1;
  }

  .markdown-content :global(.callout-success) {
    background: rgba(34, 197, 94, 0.15);
    border-left: 4px solid #22c55e;
  }
  .markdown-content :global(.callout-success .callout-title) {
    background: rgba(34, 197, 94, 0.2);
    color: #4ade80;
  }

  .markdown-content :global(.callout-question) {
    background: rgba(168, 85, 247, 0.15);
    border-left: 4px solid #a855f7;
  }
  .markdown-content :global(.callout-question .callout-title) {
    background: rgba(168, 85, 247, 0.2);
    color: #c084fc;
  }

  .markdown-content :global(.callout-danger) {
    background: rgba(239, 68, 68, 0.15);
    border-left: 4px solid #ef4444;
  }
  .markdown-content :global(.callout-danger .callout-title) {
    background: rgba(239, 68, 68, 0.2);
    color: #f87171;
  }

  .markdown-content :global(.callout-example) {
    background: rgba(139, 92, 246, 0.15);
    border-left: 4px solid #8b5cf6;
  }
  .markdown-content :global(.callout-example .callout-title) {
    background: rgba(139, 92, 246, 0.2);
    color: #a78bfa;
  }

  .markdown-content :global(.callout-quote) {
    background: rgba(148, 163, 184, 0.1);
    border-left: 4px solid #64748b;
  }
  .markdown-content :global(.callout-quote .callout-title) {
    background: rgba(148, 163, 184, 0.15);
    color: #94a3b8;
  }
  .markdown-content :global(.callout-quote .callout-content) {
    font-style: italic;
  }

  .markdown-content :global(.callout-abstract) {
    background: rgba(6, 182, 212, 0.15);
    border-left: 4px solid #06b6d4;
  }
  .markdown-content :global(.callout-abstract .callout-title) {
    background: rgba(6, 182, 212, 0.2);
    color: #22d3ee;
  }

  .markdown-content :global(.callout-todo) {
    background: rgba(59, 130, 246, 0.15);
    border-left: 4px solid #3b82f6;
  }
  .markdown-content :global(.callout-todo .callout-title) {
    background: rgba(59, 130, 246, 0.2);
    color: #60a5fa;
  }

  .markdown-content :global(.callout-video) {
    background: rgba(236, 72, 153, 0.15);
    border-left: 4px solid #ec4899;
  }
  .markdown-content :global(.callout-video .callout-title) {
    background: rgba(236, 72, 153, 0.2);
    color: #f472b6;
  }

  .markdown-content :global(.callout-default) {
    background: rgba(148, 163, 184, 0.15);
    border-left: 4px solid #94a3b8;
  }
  .markdown-content :global(.callout-default .callout-title) {
    background: rgba(148, 163, 184, 0.2);
    color: #cbd5e1;
  }

  /* Horizontal rules */
  .markdown-content :global(hr) {
    border: none;
    border-top: 2px solid var(--background-modifier-border);
    margin: 2rem 0;
  }

  /* Tables */
  .markdown-content :global(table) {
    border-collapse: collapse;
    width: 100%;
    margin: 1rem 0;
    font-size: var(--base-font-size);
  }

  .markdown-content :global(th),
  .markdown-content :global(td) {
    border: 1px solid var(--background-modifier-border);
    padding: 0.75rem;
    text-align: left;
  }

  .markdown-content :global(th) {
    background: var(--background-secondary);
    font-weight: bold;
  }

  .markdown-content :global(tr:nth-child(even)) {
    background: var(--background-secondary-alt);
  }

  /* Error state */
  .markdown-content :global(.error) {
    color: var(--text-error);
    font-style: italic;
    padding: 0.5rem;
    background: var(--background-modifier-error);
    border-radius: 4px;
    margin: 0.5rem 0;
  }

  /* Countdown Overlay */
  .countdown-overlay {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.85);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    z-index: 1000;
    animation: fadeIn 0.3s ease-in;
  }

  .countdown-number {
    font-size: 10rem;
    font-weight: bold;
    color: var(--interactive-accent);
    text-shadow: 0 0 20px var(--interactive-accent);
    animation: pulse 1s ease-in-out infinite;
  }

  .countdown-text {
    font-size: 2rem;
    color: var(--text-normal);
    margin-top: 2rem;
  }

  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes pulse {
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.05); }
  }

  /* Voice Tracking Status Overlay. Bottom left of the reading area (.main-content), which sits below
     the toolbar and above the progress bar, so it cannot cover the keyboard button or the clock; it
     used to sit at the top right of the whole window, on both (ISC-184). Same place in the floating view. */
  .voice-status-overlay {
    position: absolute;
    bottom: 1rem;
    left: 1rem;
    pointer-events: none;
    background: rgba(0, 0, 0, 0.8);
    border-radius: 8px;
    padding: 0.75rem 1rem;
    z-index: 500;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    max-width: 250px;
    animation: fadeIn 0.3s ease-in;
  }

  .voice-status-indicator {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: #ffffff; /* White text on dark background */
  }

  .voice-status-indicator.listening {
    color: #4ade80; /* Bright green when actively listening */
  }

  .voice-status-indicator.listening .voice-icon {
    animation: micPulse 1s ease-in-out infinite;
  }

  @keyframes micPulse {
    0%, 100% { transform: scale(1); opacity: 1; }
    50% { transform: scale(1.1); opacity: 0.8; }
  }

  .voice-icon {
    font-size: 1.25rem;
  }

  .voice-status-text {
    font-size: 0.875rem;
    font-weight: 500;
  }

  .voice-recognized-text {
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.7); /* Light gray on dark background */
    font-style: italic;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .voice-progress-bar {
    width: 100%;
    height: 6px;
    background: rgba(255, 255, 255, 0.2);
    border-radius: 3px;
    overflow: hidden;
  }

  .voice-progress-fill {
    height: 100%;
    background: linear-gradient(90deg, #4CAF50, #8BC34A);
    border-radius: 3px;
    transition: width 0.3s ease;
  }

  /* Karaoke word highlighting - use :global() for dynamically created elements */
  :global(.voice-word) {
    transition: all 0.15s ease-out;
    border-radius: 3px;
    padding: 1px 3px;
    margin: 0 -2px;
  }

  :global(.voice-word.voice-active) {
    background: linear-gradient(135deg, rgba(138, 43, 226, 0.5), rgba(75, 0, 130, 0.5));
    color: #fff !important;
    text-shadow: 0 0 10px rgba(138, 43, 226, 0.8);
    box-shadow: 0 0 15px rgba(138, 43, 226, 0.4), inset 0 0 10px rgba(255, 255, 255, 0.1);
    animation: karaokeGlow 0.4s ease-out;
  }

  @keyframes karaokeGlow {
    0% {
      background: rgba(138, 43, 226, 0.7);
      transform: scale(1.08);
      box-shadow: 0 0 20px rgba(138, 43, 226, 0.6);
    }
    100% {
      background: linear-gradient(135deg, rgba(138, 43, 226, 0.5), rgba(75, 0, 130, 0.5));
      transform: scale(1);
      box-shadow: 0 0 15px rgba(138, 43, 226, 0.4);
    }
  }

  /* Alternative highlight styles based on theme */
  :global(.theme-light .voice-word.voice-active) {
    background: linear-gradient(135deg, rgba(138, 43, 226, 0.35), rgba(75, 0, 130, 0.3));
    color: #4a0080 !important;
    text-shadow: none;
    box-shadow: 0 2px 10px rgba(138, 43, 226, 0.25);
  }

  /* Voice button states */
  .btn-voice.loading {
    opacity: 0.6;
    cursor: wait;
  }

  .btn-voice.error {
    color: var(--text-error);
  }

  .btn-voice.unavailable {
    opacity: 0.4;
    cursor: not-allowed;
  }

  /* TTS Status Overlay */
  .tts-status-overlay {
    position: absolute;
    bottom: 1rem;
    left: 50%;
    z-index: 50;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    max-width: calc(100% - 32px);
    pointer-events: none;
  }

  .tts-status-overlay .tts-status-indicator.your-turn {
    background: var(--interactive-accent);
    color: var(--text-on-accent);
    font-size: 1.1rem;
    font-weight: 600;
  }

  .tts-status-indicator {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    background: rgba(0, 0, 0, 0.7);
    border-radius: 6px;
    font-size: 0.8rem;
    color: rgba(255, 255, 255, 0.9);
    backdrop-filter: blur(4px);
    border: 1px solid rgba(255, 255, 255, 0.1);
  }

  .tts-status-indicator.playing {
    border-color: rgba(76, 175, 80, 0.5);
  }

  .tts-status-indicator.failed {
    border-color: rgba(244, 67, 54, 0.7);
  }

  .tts-status-error {
    max-width: 360px;
    padding: 4px 10px;
    background: rgba(0, 0, 0, 0.7);
    border: 1px solid rgba(244, 67, 54, 0.7);
    border-radius: 6px;
    font-size: 0.75rem;
    line-height: 1.35;
    color: rgba(255, 255, 255, 0.9);
    backdrop-filter: blur(4px);
  }

  .tts-status-icon {
    font-size: 0.9rem;
  }

  .tts-status-text {
    font-weight: 500;
  }

  .tts-sentence-info {
    margin-left: 4px;
    font-size: 0.7rem;
    color: rgba(255, 255, 255, 0.6);
  }

  /* The sentence being read (ISC-248). Painted by the browser over the text, so the page is not changed. */
  :global(::highlight(tp-read-aloud)) {
    background-color: rgba(33, 150, 243, 0.42);
  }

  /* Its block: lit whole only when the sentence could not be found in it */
  :global(.tp-tts-active-sentence) {
    background: linear-gradient(135deg, rgba(33, 150, 243, 0.3), rgba(30, 136, 229, 0.18));
    border-radius: 4px;
    padding: 2px 6px;
    margin: -2px -6px;
    box-shadow: 0 0 16px rgba(33, 150, 243, 0.25);
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }

  :global(.theme-light .tp-tts-active-sentence) {
    background: linear-gradient(135deg, rgba(33, 150, 243, 0.2), rgba(30, 136, 229, 0.1));
    box-shadow: 0 2px 8px rgba(33, 150, 243, 0.15);
  }

  :global(.tp-tts-active-sentence.tp-tts-sentence-painted),
  :global(.theme-light .tp-tts-active-sentence.tp-tts-sentence-painted) {
    background: none;
    box-shadow: none;
  }

  /* TTS Toolbar Controls */
  .tts-control-group {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .btn-tts.active {
    color: #4CAF50;
  }

  .btn-tts.paused {
    color: #FF9800;
  }

  .tts-backdrop {
    position: fixed;
    inset: 0;
    z-index: 99;
  }

  .tts-controls-panel {
    width: 260px;
    right: 0;
    left: auto;
    transform: none;
    z-index: 100;
    padding: 0;
    overflow: hidden;
  }

  .tts-panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid var(--background-modifier-border);
    background: var(--background-secondary);
  }

  .tts-panel-title {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--text-normal);
  }

  .tts-panel-close {
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 2px;
    border-radius: 4px;
    display: flex;
    align-items: center;
  }

  .tts-panel-close:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
  }

  .tts-field {
    padding: 10px 14px;
    border-bottom: 1px solid var(--background-modifier-border);
  }

  .tts-field:last-of-type {
    border-bottom: none;
  }

  .tts-field-label {
    font-size: 0.7rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    display: block;
    margin-bottom: 6px;
  }

  .tts-field-hint {
    margin: 6px 0 0;
    font-size: 0.75rem;
    color: var(--text-muted);
  }

  .tts-voice-dropdown {
    width: 100%;
    padding: 6px 10px;
    border: 1px solid var(--background-modifier-border);
    border-radius: 6px;
    background: var(--background-primary);
    color: var(--text-normal);
    font-size: 0.85rem;
    cursor: pointer;
    appearance: auto;
  }

  .tts-voice-dropdown:focus {
    border-color: var(--interactive-accent);
    outline: none;
    box-shadow: 0 0 0 2px rgba(var(--interactive-accent-rgb), 0.2);
  }

  .tts-speed-row {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .tts-speed-presets {
    display: flex;
    gap: 4px;
  }

  .tts-speed-btn {
    flex: 1;
    padding: 4px 0;
    border: 1px solid var(--background-modifier-border);
    border-radius: 6px;
    background: var(--background-primary);
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s;
  }

  .tts-speed-btn:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
  }

  .tts-speed-btn.active {
    background: var(--interactive-accent);
    color: var(--text-on-accent);
    border-color: var(--interactive-accent);
  }

  .tts-speed-slider {
    width: 100%;
    height: 4px;
    accent-color: var(--interactive-accent);
  }

  .tts-sentence-nav {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 10px 14px;
    background: var(--background-secondary);
  }

  .tts-nav-btn {
    background: none;
    border: 1px solid var(--background-modifier-border);
    border-radius: 6px;
    color: var(--text-muted);
    cursor: pointer;
    padding: 4px 8px;
    display: flex;
    align-items: center;
    transition: all 0.15s;
  }

  .tts-nav-btn:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
  }

  .tts-nav-btn.active {
    background: var(--interactive-accent);
    border-color: var(--interactive-accent);
    color: var(--text-on-accent);
  }

  .tts-sentence-counter {
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
    min-width: 60px;
    text-align: center;
    color: var(--text-muted);
  }

  /* Control with Popup Slider */
  .control-with-popup {
    position: relative;
    display: inline-block;
  }

  .popup-slider {
    position: absolute;
    top: calc(100% + 0.5rem);
    left: 50%;
    transform: translateX(-50%);
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    border-radius: 8px;
    padding: 1rem;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    z-index: 100;
    min-width: 200px;
    animation: slideDown 0.2s ease-out;
  }

  @keyframes slideDown {
    from {
      opacity: 0;
      transform: translateX(-50%) translateY(-10px);
    }
    to {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
  }

  .slider-label {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .slider-label span {
    font-weight: 600;
    color: var(--text-normal);
    text-align: center;
  }

  .slider-label input[type="range"] {
    width: 100%;
    height: 6px;
    border-radius: 3px;
    background: var(--background-modifier-border);
    outline: none;
    -webkit-appearance: none;
  }

  .slider-label input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--interactive-accent);
    cursor: pointer;
    transition: all 0.2s;
  }

  .slider-label input[type="range"]::-webkit-slider-thumb:hover {
    transform: scale(1.2);
  }

  .slider-label input[type="range"]::-moz-range-thumb {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--interactive-accent);
    cursor: pointer;
    border: none;
    transition: all 0.2s;
  }

  .slider-label input[type="range"]::-moz-range-thumb:hover {
    transform: scale(1.2);
  }

  /* Voice control group with settings button */
  .voice-control-group {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .icon-btn-small {
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    background: transparent;
    cursor: pointer;
    color: var(--text-muted);
    opacity: 0.6;
    transition: all 0.2s;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .icon-btn-small:hover {
    opacity: 1;
    color: var(--text-normal);
  }

  .icon-btn-small.active {
    color: var(--interactive-accent);
    opacity: 1;
  }

  /* Voice Preset Panel */
  .popup-panel {
    position: absolute;
    top: calc(100% + 0.5rem);
    left: 50%;
    transform: translateX(-50%);
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    border-radius: 8px;
    padding: 0.75rem;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    z-index: 100;
    animation: slideDown 0.2s ease-out;
  }

  .voice-preset-panel {
    min-width: 260px;
  }

  .preset-header {
    font-weight: 500;
    color: var(--text-muted);
    text-align: left;
    margin-bottom: 0.5rem;
    font-size: 0.7rem;
    letter-spacing: 0.05em;
    padding-left: 0.25rem;
  }

  .voice-option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.35rem 0.25rem;
    font-size: 0.85rem;
    color: var(--text-normal);
    cursor: pointer;
  }

  .voice-option-hint {
    margin: 0 0 0.35rem 0.25rem;
    max-width: 250px;
    font-size: 0.75rem;
    color: var(--text-muted);
  }

  .voice-panel-actions {
    display: flex;
    gap: 0.5rem;
    margin: 0.35rem 0 0.75rem;
  }

  .preset-grid {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .preset-item {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.5rem 0.6rem;
    border: none;
    border-radius: 6px;
    background: transparent;
    cursor: pointer;
    transition: all 0.15s;
    text-align: left;
    width: 100%;
  }

  .preset-item:hover {
    background: var(--background-modifier-hover);
  }

  .preset-item.active {
    background: var(--interactive-accent);
  }

  .preset-item.active .preset-name,
  .preset-item.active .preset-desc {
    color: white;
  }

  .preset-item.active .preset-desc {
    opacity: 0.85;
  }

  .preset-item.active .preset-icon {
    background: rgba(255, 255, 255, 0.2);
    color: white;
  }

  .preset-icon {
    width: 28px;
    height: 28px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .preset-icon svg {
    width: 16px;
    height: 16px;
  }

  .preset-icon.conservative {
    background: rgba(100, 180, 100, 0.2);
    color: #64b464;
  }

  .preset-icon.balanced {
    background: rgba(100, 140, 200, 0.2);
    color: #648cc8;
  }

  .preset-icon.responsive {
    background: rgba(180, 100, 180, 0.2);
    color: #b464b4;
  }

  .preset-icon.rehearsal {
    background: rgba(220, 160, 60, 0.2);
    color: #dca03c;
  }

  .preset-text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .preset-name {
    font-weight: 500;
    font-size: 0.85rem;
    color: var(--text-normal);
  }

  .preset-desc {
    font-size: 0.72rem;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .preset-check {
    font-size: 0.85rem;
    color: white;
    opacity: 0.9;
    flex-shrink: 0;
  }

  /* Padding popup (larger with 4 sliders and buttons) */
  .popup-padding {
    position: absolute;
    top: calc(100% + 0.5rem);
    left: 50%;
    transform: translateX(-50%);
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    border-radius: 8px;
    padding: 1rem;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    z-index: 100;
    min-width: 250px;
    animation: slideDown 0.2s ease-out;
  }

  .padding-header {
    font-weight: 600;
    color: var(--text-normal);
    text-align: center;
    margin-bottom: 1rem;
    font-size: 1.1rem;
  }

  .padding-sliders {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    margin-bottom: 1rem;
  }

  .popup-buttons {
    display: flex;
    gap: 0.5rem;
    justify-content: space-between;
  }

  .btn-reset-popup,
  .btn-close-popup {
    flex: 1;
    padding: 0.5rem;
    border-radius: 4px;
    border: 1px solid var(--background-modifier-border);
    cursor: pointer;
    transition: all 0.2s;
    font-size: 0.9rem;
  }

  .btn-reset-popup {
    background: var(--interactive-accent);
    color: var(--text-on-accent);
  }

  .btn-reset-popup:hover {
    opacity: 0.8;
  }

  .btn-close-popup {
    background: var(--interactive-normal);
    color: var(--text-normal);
  }

  .btn-close-popup:hover {
    background: var(--interactive-hover);
  }

  /* Font Family popup (list of fonts) */
  .popup-font-list {
    position: absolute;
    top: calc(100% + 0.5rem);
    left: 50%;
    transform: translateX(-50%);
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    border-radius: 8px;
    padding: 1rem;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    z-index: 100;
    min-width: 220px;
    max-height: 400px;
    overflow-y: auto;
    animation: slideDown 0.2s ease-out;
  }

  .font-list-header {
    font-weight: 600;
    color: var(--text-normal);
    text-align: center;
    margin-bottom: 1rem;
    font-size: 1.1rem;
  }

  .font-options {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-bottom: 1rem;
  }

  .font-option {
    padding: 0.75rem;
    border-radius: 4px;
    border: 1px solid var(--background-modifier-border);
    background: var(--interactive-normal);
    color: var(--text-normal);
    cursor: pointer;
    transition: all 0.2s;
    text-align: left;
    font-size: 1rem;
  }

  .font-option:hover {
    background: var(--interactive-hover);
  }

  .font-option.selected {
    background: var(--interactive-accent);
    color: var(--text-on-accent);
    border-color: var(--interactive-accent);
  }

  .font-option span {
    display: block;
  }

  /* Color Picker popup */
  .popup-color-picker {
    position: absolute;
    top: calc(100% + 0.5rem);
    left: 50%;
    transform: translateX(-50%);
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    border-radius: 8px;
    padding: 1rem;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    z-index: 100;
    min-width: 250px;
    animation: slideDown 0.2s ease-out;
  }

  .color-picker-header {
    font-weight: 600;
    color: var(--text-normal);
    text-align: center;
    margin-bottom: 1rem;
    font-size: 1.1rem;
  }

  .color-preview {
    width: 100%;
    height: 60px;
    border-radius: 4px;
    border: 2px solid var(--background-modifier-border);
    margin-bottom: 1rem;
  }

  .color-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 1rem;
    padding: 0.5rem;
    background: var(--background-secondary);
    border-radius: 6px;
  }

  .color-swatch {
    width: 28px;
    height: 28px;
    border-radius: 4px;
    border: 2px solid var(--background-modifier-border);
    cursor: pointer;
    transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    padding: 0;
  }

  .color-swatch:hover {
    transform: scale(1.15);
    border-color: var(--text-accent);
    z-index: 1;
  }

  .color-swatch.active {
    border-color: var(--text-accent);
    box-shadow: 0 0 0 2px var(--text-accent);
    transform: scale(1.1);
  }

  .color-sliders {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    margin-bottom: 1rem;
  }

  .color-hex-input {
    margin-bottom: 1rem;
  }

  .color-hex-input label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .color-hex-input span {
    font-weight: 600;
    color: var(--text-normal);
  }

  .hex-input {
    flex: 1;
    padding: 0.5rem;
    border-radius: 4px;
    border: 1px solid var(--background-modifier-border);
    background: var(--background-primary-alt);
    color: var(--text-normal);
    font-family: monospace;
    font-size: 0.9rem;
  }

  /* Quick Preset Menu Popup - Professional List Style */
  .popup-preset-menu {
    position: absolute;
    top: calc(100% + 0.5rem);
    right: 0;
    background: var(--background-primary);
    border: 1px solid var(--background-modifier-border);
    border-radius: 8px;
    padding: 0.5rem;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
    z-index: 100;
    min-width: 280px;
    max-width: 320px;
    animation: slideDown 0.15s ease-out;
  }

  .preset-menu-header {
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    font-size: 0.7rem;
    padding: 0.5rem 0.75rem 0.25rem;
    border-bottom: 1px solid var(--background-modifier-border);
    margin-bottom: 0.25rem;
  }

  .preset-menu-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .preset-menu-item {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 0.75rem;
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    transition: background 0.15s ease;
    text-align: left;
    width: 100%;
  }

  .preset-menu-item:hover {
    background: var(--background-modifier-hover);
  }

  .preset-menu-item:active {
    background: var(--background-modifier-active-hover);
  }

  .preset-preview {
    width: 32px;
    height: 32px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-weight: 600;
    border: 1px solid var(--background-modifier-border);
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.1);
  }

  .preset-preview .preview-text {
    font-family: inherit;
    line-height: 1;
  }

  .preset-info {
    flex: 1;
    min-width: 0;
  }

  .preset-menu-icon {
    width: 1.25rem;
    height: 1.25rem;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
    flex-shrink: 0;
    opacity: 0.6;
  }

  .preset-menu-item:hover .preset-menu-icon {
    color: var(--interactive-accent);
    opacity: 1;
  }

  .preset-menu-icon :global(svg) {
    width: 1.25rem !important;
    height: 1.25rem !important;
    stroke-width: 2;
  }

  .preset-menu-icon :global(.svg-icon) {
    width: 1.25rem !important;
    height: 1.25rem !important;
  }

  .preset-menu-name {
    font-weight: 500;
    font-size: 0.85rem;
    color: var(--text-normal);
    line-height: 1.2;
  }

  .preset-menu-desc {
    font-size: 0.7rem;
    color: var(--text-muted);
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Icon buttons (compact style) */
  .icon-btn {
    padding: 0.35rem;
    min-width: 2rem;
    min-height: 2rem;
    border-radius: 4px;
    border: 1px solid var(--background-modifier-border);
    background: var(--interactive-normal);
    color: var(--text-normal);
    cursor: pointer;
    transition: all 0.2s;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* Ensure SVG icons inside buttons don't capture clicks */
  .icon-btn :global(svg),
  .icon-btn :global(svg *) {
    pointer-events: none;
  }

  .icon-btn:hover {
    background: var(--interactive-hover);
  }

  .icon-btn.active {
    background: var(--interactive-accent);
    color: var(--text-on-accent);
  }

  /* Spacing Controls (Line Height & Padding) */
  .spacing-controls {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0.75rem;
    background: var(--background-secondary);
    border-radius: 4px;
    border: 1px solid var(--background-modifier-border);
  }

  .spacing-controls button {
    padding: 0.25rem 0.5rem;
    border-radius: 4px;
    border: 1px solid var(--background-modifier-border);
    background: var(--interactive-normal);
    color: var(--text-normal);
    cursor: pointer;
    font-size: 0.875rem;
    transition: all 0.2s;
  }

  .spacing-controls button:hover {
    background: var(--interactive-hover);
  }

  .spacing-display {
    font-weight: 600;
    min-width: 3rem;
    text-align: center;
    color: var(--text-accent);
    font-size: 0.875rem;
  }

  /* Eyeline Indicator - Draggable Triangle Marker */
  .eyeline-indicator {
    position: fixed;
    left: 0;
    right: 0;
    height: 0;
    z-index: 200;
    cursor: ns-resize;
    pointer-events: auto;
    transform: translateY(-50%);
  }

  .eyeline-indicator::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    height: 3px;
    background: linear-gradient(
      90deg,
      transparent 0%,
      rgba(var(--interactive-accent-rgb), 0.4) 20%,
      rgba(var(--interactive-accent-rgb), 0.6) 50%,
      rgba(var(--interactive-accent-rgb), 0.4) 80%,
      transparent 100%
    );
    pointer-events: none;
  }

  .eyeline-indicator:hover::before {
    background: linear-gradient(
      90deg,
      transparent 0%,
      rgba(var(--interactive-accent-rgb), 0.6) 20%,
      rgba(var(--interactive-accent-rgb), 0.8) 50%,
      rgba(var(--interactive-accent-rgb), 0.6) 80%,
      transparent 100%
    );
  }

  .eyeline-indicator.dragging {
    cursor: grabbing;
  }

  .eyeline-indicator.dragging::before {
    height: 4px;
    background: linear-gradient(
      90deg,
      transparent 0%,
      rgba(var(--interactive-accent-rgb), 0.7) 20%,
      rgba(var(--interactive-accent-rgb), 0.9) 50%,
      rgba(var(--interactive-accent-rgb), 0.7) 80%,
      transparent 100%
    );
  }

  .eyeline-triangle {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    width: 40px;
    height: 40px;
    filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4));
    pointer-events: all;
  }

  .eyeline-triangle path {
    fill: var(--interactive-accent);
    stroke: var(--interactive-accent);
    stroke-width: 8;
    stroke-linejoin: round;
    stroke-linecap: round;
    transition: all 0.2s ease;
  }

  .eyeline-indicator:hover .eyeline-triangle path {
    fill: var(--interactive-accent-hover);
    stroke: var(--interactive-accent-hover);
    stroke-width: 10;
  }

  .eyeline-indicator.dragging .eyeline-triangle path {
    fill: var(--interactive-accent-hover);
    stroke: var(--interactive-accent-hover);
    stroke-width: 12;
  }

  /* ==============================================
     PROGRESS INDICATOR STYLES
     Option A: Progress Bar (horizontal at bottom)
     Option B: Enhanced Scrollbar (vertical on right)
     Option C: None (no indicator)
     ============================================== */

  /* Option A: Simple Progress Bar - At bottom, above status bar */
  .progress-bar-container {
    position: relative;
    width: 100%;
    height: 20px;
    background: var(--background-secondary);
    border-top: 1px solid var(--background-modifier-border);
    cursor: pointer;
    display: flex;
    align-items: center;
    transition: height 0.2s ease, background 0.2s ease;
    flex-shrink: 0;
    /* Natural flex order: after main-content */
  }

  .progress-bar-container:hover {
    height: 28px;
    background: var(--background-secondary-alt);
  }

  .progress-bar-fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: var(--interactive-accent);
    opacity: 0.75;
    transition: width 0.15s ease-out;
    pointer-events: none;
    border-radius: 0 4px 4px 0;
  }

  .progress-bar-container:hover .progress-bar-fill {
    opacity: 0.85;
  }

  .progress-bar-marker {
    position: absolute;
    top: 0;
    width: 2px;
    height: 100%;
    background: var(--text-accent);
    opacity: 0.5;
    pointer-events: none;
    transition: all 0.2s ease;
  }

  .progress-bar-marker[data-level="1"] {
    width: 3px;
    opacity: 0.7;
    background: var(--interactive-accent);
  }

  .progress-bar-marker[data-level="2"] {
    width: 2px;
    opacity: 0.6;
  }

  .progress-bar-marker[data-level="3"] {
    width: 1px;
    opacity: 0.4;
  }

  .progress-bar-container:hover .progress-bar-marker {
    opacity: 0.8;
  }

  .progress-bar-info {
    position: absolute;
    left: 12px; /* Left side to avoid Obsidian's status bar on right */
    display: flex;
    align-items: center;
    gap: 16px;
    z-index: 2;
    pointer-events: none;
  }

  .progress-percentage {
    font-size: 0.85rem;
    font-weight: 700;
    color: var(--text-normal);
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
  }

  .progress-time-remaining {
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--text-muted);
    background: var(--background-primary);
    padding: 2px 8px;
    border-radius: 10px;
  }

  /* Option B: Enhanced Scrollbar - Vertical bar on right */
  .progress-scrollbar {
    position: absolute;
    right: 0;
    top: 50px; /* Below toolbar */
    bottom: 54px; /* Above progress bar / status bar */
    width: 20px;
    background: rgba(var(--background-secondary-alt-rgb), 0.4);
    border-left: 1px solid var(--background-modifier-border);
    cursor: pointer;
    z-index: 100;
    opacity: 0.7;
    transition: all 0.2s ease;
    backdrop-filter: blur(4px);
  }

  .progress-scrollbar:hover {
    opacity: 1;
    width: 32px;
    background: rgba(var(--background-secondary-alt-rgb), 0.6);
    border-left: 2px solid var(--interactive-accent);
  }

  .progress-scrollbar-viewport {
    position: absolute;
    left: 2px;
    right: 2px;
    background: var(--interactive-accent);
    opacity: 0.5;
    border-radius: 4px;
    min-height: 30px;
    transition: all 0.15s ease;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 8px rgba(var(--interactive-accent-rgb), 0.4);
  }

  .progress-scrollbar:hover .progress-scrollbar-viewport {
    opacity: 0.7;
    left: 4px;
    right: 4px;
    box-shadow: 0 4px 12px rgba(var(--interactive-accent-rgb), 0.6);
  }

  .progress-scrollbar-percentage {
    font-size: 0.65rem;
    font-weight: 700;
    color: var(--text-on-accent);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    opacity: 0;
    transition: opacity 0.2s ease;
  }

  .progress-scrollbar:hover .progress-scrollbar-percentage {
    opacity: 1;
  }

  .progress-scrollbar-marker {
    position: absolute;
    left: 4px;
    right: 4px;
    height: 3px;
    background: var(--text-accent);
    opacity: 0.5;
    border-radius: 1px;
    transition: all 0.2s ease;
    z-index: 2;
  }

  .progress-scrollbar-marker[data-level="1"] {
    height: 4px;
    opacity: 0.7;
    background: var(--interactive-accent);
  }

  .progress-scrollbar-marker[data-level="2"] {
    height: 3px;
    opacity: 0.6;
  }

  .progress-scrollbar-marker[data-level="3"] {
    height: 2px;
    opacity: 0.4;
  }

  .progress-scrollbar:hover .progress-scrollbar-marker {
    opacity: 0.8;
  }

  .progress-scrollbar-marker:hover {
    opacity: 1;
    transform: scaleY(1.5);
  }
</style>
