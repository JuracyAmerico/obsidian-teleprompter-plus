# Changelog

All notable changes to Obsidian Teleprompter Plus will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.13.0] - 2026-12-25

### Added
- **Practice: read-aloud that waits for you.** After each sentence the voice stops and the badge says "Your turn", so you can say it back; Play moves on sooner. The silence is as long as the sentence took, times a setting (Settings → Text-to-speech → Reading style → Practice time). It works with every voice, free ones included.
- **Flow: whole passages in one performance.** With ElevenLabs, sentences are recorded together, up to the next heading, `[pause]` or about 600 characters, so the voice carries its tone from one to the next. The highlight still follows each sentence. Practice and Flow play the same recording, so switching between them costs nothing more.
- **Choose the style where you are.** Right-click the speaker button for Off, Practice and Flow, or use Settings, four Obsidian commands, or the remote (`read-aloud-style-off`, `read-aloud-style-practice`, `read-aloud-style-flow`, `cycle-read-aloud-style`). Off is the default and reads as before.
- **ElevenLabs v4 and v4 Turbo.** They also perform delivery cues such as `[warm]` or `[thoughtful]` in English, Portuguese and French. Only known delivery words are sent; every other cue, such as `[STAR: Situation]`, stays silent. Add your own words in Settings → Text-to-speech → ElevenLabs → Delivery words.
- **Voice options on a right-click.** Right-click the microphone button (or click the gear beside it) for one panel: highlight the current word, voice commands, words to practise and pace. Changes apply while you are speaking.
- **Voice commands.** Turn on "Voice commands" in the voice tracking settings and say "Prompter" and then pause, resume, next, back, again or find me. Off by default, English scripts only, for rehearsing.
- **Words to practise.** Turn on "Collect words to practise" in the voice tracking settings, and the command "Show words to practise" lists the script words heard as something else in two or more rehearsals, with the sentence and a button to hear it. Off by default; kept only in the plugin's folder.
- **Word corrections.** For a word the microphone keeps writing as another one, add a line such as `pablo = tableau` in the voice tracking settings. Voice tracking then accepts both.
- **Bullets in Jump to Section.** The list button beside a section shows or hides its bullets, and the one at the top of the panel does all of them. Click a bullet to jump to it, right-click to read from it.

### Changed
- **Obsidian comments stay out of the script.** Text between `%%` and `%%` is not shown, read aloud or tracked by voice, so a source or a reminder can live beside the line it belongs to.
- **Read aloud highlights the sentence being spoken**, not the whole paragraph or bullet, with every voice. In a long paragraph the page follows sentence by sentence.

### Fixed
- **Jump to Section moves the note you can see.** With the same note open in two tabs, the jump could scroll the hidden one.
- **A long note in square brackets is a cue.** Past 80 characters it showed as script, at full size, and was read aloud.
- **The read-aloud badge can be seen.** In the docked prompter it was drawn behind the toolbar. It now sits at the bottom of the script, so "Reading aloud", "Preparing voice", "Your turn" and any error are visible.

## [0.12.20] - 2026-12-13

### Security
- **A web page on your network can no longer drive the prompter.** On café, hotel or conference Wi-Fi, a page on a private address (a captive portal, a router page) could connect to the remote server on this computer without the remote key and open notes, change the script, turn on the microphone or start OBS. A connection from this computer now accepts only a local page, or no page at all (the Stream Deck); the phone remote works as before, with its key.
- **A link cannot start playback, or OBS, without asking.** An `obsidian://teleprompter-plus` link with `play=true` now asks before it plays, and says when OBS would start recording or streaming. A link opens only the note it names exactly; before, `note=a` opened the first note whose path contained an "a".
- **An imported profile cannot add styles through the font setting.** The font family accepts only a list of font names, and reaches the page as one font setting, so a shared profile cannot load an outside image to learn when you rehearse or cover the prompter.

### Fixed
- **A damaged settings file is kept, not overwritten.** If Obsidian cannot read the plugin's settings file, the plugin now keeps a copy (`data.json.corrupt-<date>`) and tells you where, before it starts with default settings. Before, your API key, OBS password, profiles and reading positions were replaced with defaults within a second.
- **A bad imported toolbar layout no longer stops the plugin from loading.** A settings file with a toolbar layout in the wrong shape now falls back to the default layout instead of breaking every start.

## [0.12.19] - 2026-12-11

### Added
- **Read headings aloud can be turned off.** Settings → Read aloud → Content filtering → Read headings aloud. It is on by default, so nothing changes unless you turn it off; off, read-aloud speaks only your script and skips each section's heading.
- **`[pause]` in your script is real silence when read aloud.** `[pause]` is 1 second; `[pause 2s]`, `[pause 1.5 s]` or `[pause 800ms]` is that long (up to 10 seconds); `[short pause]` and `[beat]` are half a second; `[long pause]` is 2 seconds. The silence costs no ElevenLabs characters and works with every voice engine, and pause, stop or a jump cancels it.
- **Pause between lines.** Settings → Read aloud → Content filtering → Pause between lines (0 to 1.5 seconds, default 0.4) adds the same short silence after every line, so the rhythm no longer depends on each request.

### Changed
- **A sentence broken over several lines is read as one sentence.** A line that does not end with . ? ! … : or ; is joined to the next, so the voice keeps one natural tone instead of stopping at every line break. A heading, a table or a `[pause]` still ends it, and the highlight stays on the line where the sentence starts.

## [0.12.18] - 2026-11-27

### Fixed
- **The Stream Deck and the phone remote now work on a normal install.** The remote server's WebSocket module (`ws`) was never inside `main.js`, and an install from Community plugins gets only `main.js`, `styles.css` and `manifest.json`, so the server could not start and nothing could connect unless `node_modules/ws` had been copied into the plugin folder by hand. `ws` is now bundled into `main.js` and loads only when the server starts. A `node_modules` folder in the plugin folder is no longer read and can be deleted.

### Security
- **An imported settings file or profile can no longer change network settings without asking.** Applying a profile, or importing a settings or profile file, now takes only settings the plugin defines, with the right type and never a password or key, and runs them through the same checks as the settings saved on disk. If it would open the remote server to the network, move a port, connect to OBS on another computer, start recording or streaming on Play, or send your script to ElevenLabs, a dialog lists each change and nothing is applied unless you confirm. Before, a profile file was stored as it came and applied unchecked.
- **The voice trace is a visible switch, off by default, and has a size limit.** Settings → Voice tracking → Write a voice trace says what it saves (the whole script and every word heard) and where. The file `voice-trace.jsonl` now stops at 5 MB and moves to `voice-trace.1.jsonl`, so at most about 10 MB is ever kept; before, it grew without limit. A profile or imported file can no longer turn it on. The never-written `error-log.jsonl` code is gone.

### Documentation
- ATTACKSURFACE.md rewritten against this version's code: who each surface is exposed to (vault authors, imported files, the local network, web pages, other programs), severity before and after each fix, what a remote client can do (the microphone and OBS scenes included), every file and cache the plugin leaves on disk, and the three fixes above. A test now fails when a cited line no longer exists or a surface lacks a summary row. SECURITY.md takes the same scope, and the README's "What it touches" says which programs on this computer can reach the server.

## [0.12.17] - 2026-11-27

### Changed
- **A toggle that is on now shows its own symbol, not only a highlight.** Full screen shows minimize, the eyeline an eye in its frame, focus mode a focus target, the sections panel its close chevron, floating the picture-in-picture that points back; pin, keep awake, auto-pause, the minimap and both flips turn solid. Play and the microphone already worked this way. The Stream Deck key art (docs/icons/streamdeck) draws the same symbols on its lit keys, and the View Mode and Stream keys get an on picture of their own.

## [0.12.16] - 2026-11-27

### Fixed
- **The keyboard button on the toolbar now opens the list of shortcuts.** Before, it only gave the prompter the keyboard, which shows nothing when it already had it, so it looked dead. The list reads your real keys (a remapped key shows under its new action, and the pedal arrow mode shows its page turns). Click the button again, press Escape or open another menu to close it.
- **Start Countdown, pressed again while the countdown runs, cancels it.** The Stream Deck key, the phone's Countdown button and the command used to start a new countdown instead, so there was no way to stop it from the key that started it. It works the same when the script is on the floating window.
- **The "Voice Active" / "Listening..." pill no longer covers the clock and the toolbar.** It now sits at the bottom left of the reading area, in the main window and the floating window, and never takes a click.
- **The Jump to Section panel follows the section the script is in, whatever moved the script** (phone remote, Stream Deck, keys, scrolling). When that section was inside a collapsed parent, the panel kept highlighting the parent, which looked like the old section; the parent now opens so the highlight lands on the section itself. If you collapse the parent yourself afterwards, it stays collapsed until the reading moves to another section.
- **Voice tracking follows you past a heading.** When you skip a heading, a section number or the interviewer's question and start the next answer, the prompter now moves there on your first words instead of waiting a second or two at the end of the previous section.
- **Voice tracking finds you faster when you start the microphone partway down the page.** The first confident match of a session now places you at once; before, it waited for a second match, which a misheard opening often delayed by several seconds.
- **Re-reading an answer no longer jumps the prompter ahead on a couple of short words.** Saying "Yes, I'm..." again from a few lines back could match a later "I'm" and jump the prompter forward; a longer move now needs more of what you said to match.

### Changed
- For contributors: the voice benchmark replays a session from the page you had scrolled to when the microphone came on (voice traces now record it, and heading words), and `bun run bench:voice -- --day YYYY-MM-DD` / `--not-day` score a subset of sessions.

## [0.12.15] - 2026-11-27

### Fixed
- **The lint error that failed 0.12.14's directory review is fixed.** Version 0.12.14 was marked Failed for a lint-suppression comment next to the touch-to-word lookup. The comment is gone; the older-Chromium fallback it sat on stays, so word lookup behaves as before. Two unused type imports and four unnecessary type assertions are gone too. Nothing you can see changes.

### Changed
- **README:** the desktop plugin now says plainly that it reads and writes files outside your vault and runs local programs (the text-to-speech engines and speech recognition), and why.
- For contributors: `bun run lint` now runs the review bot's published scanner configuration, and shipped source may not contain suppression comments. One script, `bun scripts/verify.ts`, holds every gate; CI, the release workflow and `scripts/release.ts` all call it. A release is refused when the lint plugin is behind npm, and the tag commands are printed only after a clean directory preview scan of the candidate commit. Dependabot proposes weekly updates.

## [0.12.14] - 2026-11-26

### Added
- **Takes when you rehearse by voice or read-aloud.** A section read by voice or read aloud now gives the same card and log entry as auto-scroll. With your voice, the card appears when your next words are recognized, the microphone keeps listening, and the clock waits for you instead of counting the time you spend on the card. Read-aloud stops before it speaks the next heading; Play reads on.
- **Voice accuracy benchmark** for contributors: `bun run bench:voice` replays recorded rehearsals through the current voice matcher and reports how far behind it runs.

### Fixed
- **Ten Stream Deck and remote commands that never did anything now work:** letter spacing, opacity, view mode (rendered, plain, toggle), Detach Window (now opens and closes the floating window) and Open File (markdown notes only).
- The voice-tracking clock restarts on your words after a section jump, and read-aloud freezes the clock at the end of the script.

### Security
- **The phone remote key is no longer written into exported settings or saved profiles**, and importing a file or profile never changes it.

### Changed
- The WebSocket command reference is generated from the code, the Stream Deck action list matches the real 60 keys, and the attack-surface notes cover the network server, the remote key, the audio cache and the take log.

## [0.12.13] - 2026-11-26

### Added
- **Takes with a result.** Give a section a target in its title, `## Why us {1:30}` (also `{90s}` or `{2m}`); the braces never show and are never read aloud. When you finish the section, playback pauses and a card shows your time against the target, like "Why us · 1:42 · target 1:30 · +0:12", in the main window, on the floating script and on the phone remote. Choose in settings whether it stops only at sections with a target, at every section, or never.
- **Take history.** "Show recent takes" lists your last 20 takes of the note, with the best one per section marked.
- **Speed in words per minute** next to the speed control, and **Fit to target**: one click sets the speed so the rest of the section ends on its target.
- **Hide callouts on the prompter**, for reference notes like a markup legend that you don't want on screen or read aloud.
- **Read-aloud audio is kept.** ElevenLabs sentences you already heard play again without a new charge, even after a restart (up to 200 MB, adjustable), with a command to clear it.

### Fixed
- **Repeated section titles** (several "Situation" or "Action" headings) no longer jump, read aloud or highlight the wrong one.
- **Section jumps land on the eyeline**, and the highlighted section is the one at the eyeline.
- **Callouts render properly**: folded callouts keep their title, and lists inside callouts show as lists.

## [0.12.12] - 2026-11-26

### Added
- **Repeat and loop the sentence being read aloud.** Two commands and two buttons in the Read-aloud panel; they work from the main window while the script floats. Built for pronunciation drills.
- **What's New shows everything you skipped.** Updating across several versions now lists all of them, with security notes first.

### Fixed
- **Voice tracking keeps up when you're ahead.** The prompter finds you by the last words you said, even several words past where it was, and a re-sync (or R) lands on the word you just said instead of the start of the sentence. Rare words and names are now favoured as recognition hints.
- **The countdown can be cancelled.** A section jump, a minimap or progress-bar click, Reset or Space now stops it for good, and starting voice or read-aloud cancels it too.
- **Smooth scrolling that stops at the end.** Scrolling moves a little every frame instead of stalling and jumping, and at the end of the script it stops and the clock freezes on your time.
- **Speed keys stay in range.** Hotkeys, presets, the toolbar and remotes all use your speed limits (0.5 to 10 by default).
- **Next section stops at the last section** instead of jumping back to the top.
- **Read-aloud errors are visible.** An ElevenLabs failure (no credits, bad key) pauses on that sentence and says why, in the main window and on the floating script. Quick Next/Previous presses no longer play two voices or skip a sentence, and Pause during a download holds.
- **Read-aloud speed is remembered** and changes the sentence already playing.
- **Stream Deck keys that did nothing now work:** speed presets, alignment, progress indicator and auto-pause.

## [0.12.11] - 2026-11-26

### Fixed
- **Phone remote: the speed slider drags smoothly.** It no longer jumps back while your finger is on it, moves in steps of 0.1, and the prompter follows as you drag. 0.5x now stays 0.5x.
- **Phone remote: sections.** The list highlights the section being read and keeps it in view. Tapping a section while the script plays now jumps there, and the list no longer blinks.

## [0.12.10] - 2026-11-26

### Security
- **The remote needs a key off this computer.** With the host set to `0.0.0.0`, any device on your network could connect and control the prompter, including replacing the script. Phones and other computers now need the remote key that comes in the link under Settings → Remote interface; the Stream Deck on this Mac needs nothing. If you use the phone remote, open the new link once.

### Fixed
- **Phone sync follows the Elgato.** While a script floats, only the floating window sends its position to connected phones and devices.

## [0.12.9] - 2026-11-26

### Changed
- **Keyboard shortcuts live on the bar.** A keyboard button next to the clock shows whether Space, the arrows and R reach the prompter: greyed with an amber dot when they do not, and one click turns them on. The pulsing hint and the badge that sat over the script are gone.
- **More room for the section list.** The prompter's own status bar, which sat hidden under Obsidian's, is gone; the note name and play state are already on the tab and the Play button.

## [0.12.8] - 2026-11-26

### Fixed
- **Updating the plugin closes the floating window.** Updating or reloading the plugin while a script floated left the Elgato window behind as an ordinary window, with the full toolbar and the wrong note. It now closes; open it again with one click.
- **The Stream Deck follows the Elgato.** While a script floats, only the floating window reports to the Stream Deck and phone, so their position and section stop jumping between two values. The main window takes over when floating closes.
- **Read-aloud stops showing after closing.** Closing the floating window while it read aloud left "Reading aloud" and a Pause button in the main window.
- **Voices and rhythm from the main window.** While a script floats, the main window's read-aloud panel lists the voices, and a voice-tracking rhythm chosen there reaches the Elgato.
- **Speed and countdown popups** open fully instead of being cut off at the left edge.

## [0.12.7] - 2026-11-26

### Fixed
- **The main window drives the Elgato.** While a script floats, the main window works as its remote: Play, Reset, page turns, next and previous section, number keys, R to re-sync voice, the progress bar and the minimap all move the floating script, and the main window follows. The main window no longer keeps scrolling by itself after a pause.
- **Read-aloud speed reaches the Elgato.** A read-aloud speed or voice chosen in one window now changes the reading in the other window too, not just the number on screen.
- **Countdown from the main window.** Play in the main window runs the countdown on the floating script, then scrolls it.

## [0.12.6] - 2026-11-26

### Changed
- **A tidier toolbar.** Font size, font, padding, text color, background and opacity now live behind one Appearance button, and the clock sits on the button bar instead of a row of its own. In a narrow window the clock moves to its own row rather than being cut off.
- **English everywhere on the bar.** The target-time button uses an icon instead of an emoji, and the target panel's labels are in English.

### Fixed
- **The note keeps following sections.** With the floating window open, the note beside the main window could stop following the sections after a save, or after the floating window closed. Each window now renders its own headings.
- **Clicking another note mid-rehearsal.** While a script floats, clicking another note used to reset both clocks, send the floating script back to the top and point the section list at the wrong note. The main window now stays on the floating note and follows the note in front again when floating closes.
- **The clock comes back after an edit click.** With read-aloud or voice tracking on, clicking into the note paused the clock for good while the reading went on. It now resumes with the next sentence read or the next words heard.
- **Toolbar popups open above the eyeline arrow** instead of underneath it.

## [0.12.5] - 2026-11-25

### Added
- **See-through on the Elgato Prompter.** The floating window's See-through slider now works on the Prompter too, with its own setting (solid by default). Put the call window on the Prompter display, lower the slider, and you see the interviewer behind your script while looking into the camera.
- **The Prompter window keeps your size.** Resize the floating window on the Elgato Prompter and it stays that size, centred, the next time too.

### Fixed
- **Pausing read-aloud from the main window pauses it.** In 0.12.4, pause (or next/previous sentence) pressed in the main window while the script floated started the reading over from the first sentence.

## [0.12.4] - 2026-11-25

### Fixed
- **Read-aloud moves the floating window.** Starting read-aloud from the main window (the button, or a right-click in Jump to Section) while the script floats used to read and scroll the main window while the Elgato Prompter stayed put. It now reads in the floating window, which highlights and scrolls each sentence, and the main window follows.

## [0.12.3] - 2026-11-25

### Fixed
- **The floating window opens .qmd files.** A Quarto (.qmd), text or PDF script that showed in the main window used to leave the floating window (and the Elgato Prompter) empty. Both windows now read files the same way. The Stream Deck open-file button gains the same file types.

## [0.12.2] - 2026-11-25

### Added
- **The main window follows the floating window.** While the script floats (on an Elgato Prompter or over a call), the main window's script glides along with it, line by line, as you read. Its Jump to Section list highlights the section you are in, and the note beside it follows. Scroll the main window yourself and it waits two seconds before following again.

## [0.12.1] - 2026-11-25

### Added
- **Jump to Section follows you.** While you read, the list scrolls to the section you are in and keeps the next few titles in view. Scroll the list yourself and it waits a few seconds before following again.
- **Pronunciations.** A list in settings replaces whole words before they are spoken, in every read-aloud engine. The text on screen never changes.
- **ElevenLabs stability and similarity** are now settings. The defaults keep the old sound.

### Changed
- **Compact progress row.** Percent, time left and word count share one line, so the section list has room for more titles.
- **Clearer current section.** The section you are in has a stronger fill and a marker, readable from teleprompter distance.
- **The note follows to the top.** When the prompter enters a section, the note pane puts that heading at the top instead of the middle.
- **Read-aloud language** comes from the note's properties, then your setting, then the script itself.
- **Read-aloud says things the way people do:** money with currency and K/M/B suffixes, Canadian province codes, months, e-mail addresses, phone numbers and job numbers. Links keep their text, and a line break is a short pause.

### Fixed
- **Section clicks reach the floating window.** Clicking a title in the main window's list now moves the floating window (and the Elgato Prompter) too. Inside the floating window, every section jump used to be ignored.
- **Choosing a read-aloud voice** changes the next ElevenLabs sentence and is saved as the ElevenLabs voice. Engine, key and voice changes apply at the next start, with no reopen.
- **Voice tracking glides at the same speed** on 60 Hz and 120 Hz screens.

## [0.12.0] - 2026-11-05

### Added
- **Floating window.** One button keeps the script on top of other apps, including full-screen video calls. Adjust how see-through it is, and lock it so clicks pass through to the app underneath. Find it in the toolbar's More menu.
- **Hide from capture.** A box on the floating bar asks macOS to leave the window out of screen capture. It worked on entire-screen shares in Zoom, Google Meet in Chrome and Microsoft Teams on macOS 26.5. Test your own setup before relying on it.
- **Elgato Prompter support.** When a Prompter is connected, the floating window finds it and fills it, showing only the script. A button sends it back to your main screen.
- **Portuguese voice tracking.** The prompter detects each script's language, or reads `voice-language` from the note's properties. Audio stays on your computer.
- **Live refresh.** Saving the note updates the prompter in place, keeping your passage, playback and voice tracking.
- **Reading a line again.** Go back and repeat a line, and voice tracking moves back to it after about six words.
- **Remembered position.** Each note reopens where you left it, even after a font change or an edit. A note read to its end starts from the top.
- **Stage cues.** `[pause]` and other bracket notes are hidden on screen and never read aloud or tracked. A setting shows them dimmed or normally.
- **Pedal keys.** PageDown and PageUp turn a page, with an option for pedals that send arrow keys. Stream Deck scrolls, including from an Elgato pedal, now move voice tracking with the page.

### Changed
- **Cleaner icons.** Emoji in the interface are gone, replaced by Obsidian's own icons.
- **Keep screen awake works.** The setting did nothing before. It now holds the screen awake while the script plays, voice listens or it reads aloud, and it is on by default.
- **Double-click** jumps to the clicked word's own line, not the first line holding that word, and opens the note if no pane shows it.
- **Voice moves with the script.** Floating while voice tracking runs moves tracking to the floating window, which keeps following with the main window minimized. Stream Deck and remote commands follow it there.

### Fixed
- **Float button and command** now close the floating window every time.
- **Scroll sync** no longer pulls the editor's cursor back to the heading on every scroll, only when the section changes.
- **OBS recording sync works.** Starting playback starts the OBS recording and resetting to the top stops it, when sync is on.
- **What's New can be turned back on** with a new toggle in the About tab.
- **About tab links** now open this plugin's GitHub page and issues instead of a placeholder address.

### Removed
- **Voice settings that did nothing:** scroll behavior, max and min jump distance, animation times, pause detection and its threshold, and scroll trail.

## [0.11.9] - 2026-10-30

### Added
- **Rehearsal pace preset** for interview practice and ad-libbing. Two guards stop wrong jumps: tracking holds its place when a far-away passage matches about as well as the nearby one, and a few recognized words can no longer move the highlight more than 50 words.
- **Rehearsal clock on screen**: target, elapsed and remaining time; picking a section restarts that section's clock.

### Fixed
- **Voice tracking never fails silently.** A start that cannot listen (permission dialog left open, microphone denied, helper crash, recognizer stuck) now shows a notice with the System Settings → Privacy & Security path and a Retry button. The mic button shows active only once the engine is really listening.
- **Microphone blocked by macOS is detected.** When Obsidian's microphone switch is off, macOS hands over pure silence instead of refusing; the fallback engine now spots that within a few seconds and says so. Switching Obsidian back on and choosing "Later" on the macOS dialog is enough before Retry.
- **Changing the pace preset while reading keeps your place** and no longer restarts the speech engine.
- Re-enabling the mic no longer wipes the script from the matcher; listening stops when the teleprompter view closes; spelled-out numbers now track.
- The macOS speech helper bounds its permission request and asks for the microphone explicitly. Rebuild it from `native/` to get these (see docs/voice-tracking.md).

### Changed
- README no longer claims the note updates live while edited or a "Pin window"; neither exists yet.

## [0.11.8] - 2026-09-14

### Fixed
- **Read-aloud now speaks numbers and formulas clearly.** Smaller voices (notably ElevenLabs Flash v2.5) guessed at raw digits and symbols, so `r = +0.012`, `p = .35` or `595,445` came out garbled. Sentences are now converted to spoken form just before they reach the voice — "r equals plus zero point zero one two", "five hundred ninety-five thousand…", "the first of September", "twenty twenty-two". Covers decimals, thousands separators, percentages, currency, ordinals, dash ranges, signs and comparison operators. Identifiers such as `32-10-0231`, `v2.5`, `0.11.7`, times and fractions are left alone. English voices only; the on-screen script is unchanged.
- **Paragraph and heading spacing scales with the prompter font.** Margins are now relative to the text size instead of fixed, so a blank line between paragraphs stays a visible pause at large reading sizes.

### Security
- `ws` updated to 8.21.3 (GHSA-96hv-2xvq-fx4p memory-exhaustion DoS, GHSA-58qx-3vcg-4xpx uninitialized memory disclosure). If you copied `ws` into your plugin folder manually, update that copy too.

### Changed
- `obs-websocket-js` 5.0.8 and `highlight.js` 11.12.0.
- Settings notices reworded to pass Obsidian's automated review lint.

## [0.11.7] - 2026-07-21

### Fixed
- **Remote server now starts reliably from a normal vault install.** The `ws` WebSocket module could resolve to the browser shim (or fall back to a runtime `require('ws')` that was not present in the installed plugin folder), so the remote server failed to start with a "could not load its WebSocket module" error. `ws` now resolves to the Node entry and the loader prefers the packaged module, so no manual `node_modules/ws` copy is needed. (#4, #5)
- Clearer remote-server startup errors for port-in-use, invalid/unavailable host, and WebSocket module load failures.

### Changed
- Added a `bun run package:plugin` workflow that stages a self-contained Obsidian plugin folder, including the runtime `ws` dependency needed for remote-server testing.

## [0.11.2] - 2026-06-22

### Fixed
- **Voice tracking now follows you when you jump to a section.** While voice tracking is listening,
  picking a section from the **Jump to Section** panel (or next/previous-section) re-anchors the
  speech matcher to that section, so it keeps following your voice from there instead of staying
  locked on the section you left. Works both forward and backward through the document.
- **"Jumps then comes back."** A section jump made while reading aloud would scroll to the section
  and then slide back out of it — the auto-follow animation was still easing the page toward the
  last-matched word. The jump now stops that animation and re-points its target, so the page holds
  at the chosen section.

### Technical
- New `VoiceTrackingService.seekToWord(index)` — snaps the matcher's anchor to an exact word, clears
  latch/confirmation/accumulator/pace state, stops the in-flight scroll-follow and realigns its
  target, and repaints the karaoke highlight (clearing stale marks so backward jumps don't leave
  later words dimmed).
- `TeleprompterApp.svelte`: `firstTrackedWordIndexAtOrAfter()` resolves a heading to its first
  `.voice-word` index; `jumpToHeader()` calls `seekToWord()` when voice tracking is active.

## [0.11.1] - 2026-06-04

### Changed
- **What's-new modal refreshed.** The post-update dialog now shows the brand-mark icon
  (matching the ribbon icon and store logo) and the **actual 0.11.0 highlights** — neural
  text-to-speech, voice-tracked scrolling, the redesigned toolbar, native settings, and the
  refreshed look — replacing the stale pre-redesign feature list.
- **Internal:** brand-mark icon id renamed `teleprompter-final` → `teleprompter-plus`.

## [0.11.0] - 2026-06-04

### Changed
- **Reading-view toolbar redesign — hierarchy, grouping, progressive disclosure.** The flat row of equal-weight icons is now organised into scannable zones (Playback · Display/Type · View · Capture · System) separated by dividers, with a dominant **hero** Play/Pause, one consistent active-toggle language (accent fill + ring), the timer pulled into its own right-aligned **readout** zone, and low-frequency controls collapsed into a `⋯ More` overflow menu. Fully theme-driven (Obsidian CSS variables — light/dark/third-party). The settings show/hide/reorder system is preserved; controls pinned to the primary layout always stay on the main bar. See [docs/toolbar.md](docs/toolbar.md).

### Added
- **ElevenLabs cloud TTS engine (bring-your-own-key)** — optional high-quality neural voices via the ElevenLabs API, alongside the offline Kokoro / macOS Say / Web Speech engines.
  - Opt-in and **never auto-selected**: choose "ElevenLabs (cloud, paid — needs API key)" explicitly in Settings → Text-to-speech → Engine.
  - User supplies their own API key (masked field); model picker (Flash v2.5 / Turbo v2.5 / Multilingual v2); voice ID (defaults to Rachel).
  - Per-sentence audio cache + `hintNext` pre-generation so re-reads and look-ahead don't re-bill.
  - One-time cloud/paid/privacy notice on selection; README "Network use & privacy" disclosure.
  - See [docs/elevenlabs-tts.md](docs/elevenlabs-tts.md) for setup.

### Fixed
- **`:::` fenced divs showing on the teleprompter** — Pandoc/Quarto fenced-div markers (`::: {.column}`, `:::`) were rendered literally. They are now stripped from both the on-screen render and the TTS text.
- **TTS reading full URLs aloud** — bare/auto-linked URLs (e.g. long Figma links) were spoken in full. Bare URLs are now stripped during render preprocessing, which also feeds the DOM-based TTS extraction, so they are neither shown huge nor read aloud. Markdown links `[text](url)` keep their visible text.

### Technical
- New `src/tts/elevenlabs-engine.ts` implementing the `TTSEngine` interface (audio via Obsidian `requestUrl`, HTMLAudioElement playback).
- `TTSEngineType` gains `'elevenlabs'`; `createTTSEngine` accepts optional cloud-engine config and falls back to the offline chain when no key is present.
- Settings render helper (`createFeatureGroup`) gains `text` / `password` input rendering (previously absent — also fixes pre-existing free-text settings that rendered no control).
- `stripFencedDivs` and `stripBareUrls` exported from `src/parser/text-cleaner.ts` and reused by the on-screen renderer.

---

## [0.9.0] - 2025-12-30

### Added
- **Remote Web Interface** - Control teleprompter from any device on your network
  - Mobile-optimized responsive design
  - Real-time state sync via WebSocket
  - Full playback controls (play/pause, speed, countdown)
  - Section navigation with jump-to-header
  - All settings accessible from phone/tablet

### Fixed
- **Section headers display** - Fixed headers showing as `[object Object]` in remote interface
- **Countdown events** - Added missing countdown events to wsEvents array (`set-countdown`, `start-countdown`, `countdown-increase`, `countdown-decrease`)
- **Mobile touch reliability** - Improved section tap handling during scroll with `touchend` events and `touch-action: manipulation`
- **State broadcast on jump** - Remote interface now updates to show paused state when jumping to section

### Technical
- Added countdown events to window event listener registration
- Bigger touch targets for mobile (16px padding, 16px font)
- Visual feedback on section tap (red flash)
- `preventDefault` and `stopPropagation` for reliable touch handling

---

## [0.7.1] - 2025-12-19

### Security
- **Rate limiting** - Added 50 messages/second per client limit to prevent DoS
- **Input validation** - Added range validation for all numeric parameters (speed, fontSize, countdown, scroll amounts)
- **String sanitization** - Added XSS prevention for string parameters (headerId)
- **Optional authentication** - Added `authToken` config option with 5-second handshake timeout
- **Error message sanitization** - Removed internal details from error responses
- **Non-localhost warning** - Console warning when binding to non-localhost addresses
- **URI protocol security** - Added path traversal prevention in `obsidian://teleprompter` handler
- **Settings validation** - Added validation and clamping on settings load

### Changed
- Enhanced WebSocket server security configuration options
- Improved settings UI with host validation feedback
- Updated LICENSE year to 2024-2025

### Technical
- Added `validateCommand()` method in WebSocket server
- Added `sanitizeString()` and `sanitizeErrorMessage()` helpers
- Added `checkRateLimit()` with per-client tracking
- Added `validateSettings()` and `clamp()` in main plugin
- Added `sanitizeNotePath()` for URI protocol handler

---

## [0.7.0] - 2025-12-15

### Added

#### Speed Presets
- **Cycle through speed presets** - Quickly switch between 6 preset speeds (0.5x, 1x, 1.5x, 2x, 3x, 5x)
- **Next/Previous preset navigation** - Step through presets in order
- **WebSocket commands** - `cycle-speed-preset`, `next-speed-preset`, `prev-speed-preset`
- **Stream Deck integration** - New actions for speed preset control

#### Custom Hotkeys
- **User-configurable keyboard shortcuts** - Define custom hotkeys for 12 common actions
- **Settings UI** - Record new hotkeys directly in settings panel
- **Default hotkeys preserved** - Original keys still work alongside custom hotkeys
- **Actions available**: Toggle play, speed up/down, scroll, reset, navigation, sections, presets, fullscreen, eyeline

#### Double-Click to Edit
- **Jump to source line** - Double-click any text in teleprompter to jump to that line in the editor
- **Auto-focus editor** - Editor receives focus and cursor is positioned at the matching line
- **Works with pinned notes** - Correctly finds editor even when teleprompter view is focused
- **Toggle in settings** - Enable/disable via settings or WebSocket command

#### Diagram Placeholders
- **Mermaid diagram support** - Replaces raw mermaid code with clean "📊 Flowchart" style placeholders
- **Smart type detection** - Detects specific diagram types (Flowchart, Sequence Diagram, Gantt Chart, Mind Map, etc.)
- **Multiple formats** - Also supports PlantUML, Graphviz, Ditaa, and TikZ code blocks
- **Clean presentation** - Keeps teleprompter readable while indicating diagram locations

#### Progress Indicator Styles
- **Cycle through styles** - Toggle between progress bar, scrollbar, and none
- **WebSocket command** - `cycle-progress-indicator`
- **Stream Deck action** - Quick access button

#### Text Alignment
- **Cycle through alignments** - Left, center, right, and RTL alignment options
- **WebSocket command** - `cycle-alignment`

### Changed
- **Improved WebSocket state broadcasting** - Now includes all v0.7.0 feature states
- **Enhanced test script** - `test-websocket.js` now verifies all v0.7.0 features
- **Lighter bundle** - Removed heavy dependencies, bundle now ~1.6MB

### Fixed
- **Double-click not finding editor** - Fixed issue where clicking in teleprompter couldn't find the MarkdownView (now searches all workspace leaves)
- **CSS warnings** - Removed unused minimap CSS selectors and fixed dynamically-created class warnings

### Removed
- **Voice Scroll feature** - Removed due to incompatibility with Obsidian's Electron environment
  - Web Speech API: Unreliable network errors in Electron
  - Whisper (transformers.js): Electron detected as Node.js, causing ONNX runtime failures (see [GitHub Issue #1240](https://github.com/huggingface/transformers.js/issues/1240))
  - See `docs/voice-scroll-research.md` for full research notes and future options

### Icon Design System
- **Complete icon library** - 82 SVG icons (41 key icons + 41 action icons)
- **Elgato compliant** - All icons follow official Stream Deck guidelines
- **Consistent theme** - Brand color palette with Teleprompter Blue (#4A90E2) accent
- **Action icons** - Monochrome white (#FFFFFF) for sidebar list display
- **Key icons** - Full color support for Stream Deck button display
- **PNG exports** - 164 PNG files at all required sizes (20×20, 40×40, 72×72, 144×144)
- **Design tokens** - CSS and JSON tokens for consistent styling
- **Documentation** - Complete design system docs in `docs/DESIGN-SYSTEM.md`

### Technical
- Updated manifest to version 0.7.0
- Added type-only imports for better tree-shaking
- Enhanced WebSocket capabilities list
- Removed `@huggingface/transformers` and `vosk-browser` dependencies
- Added diagram block detection and replacement in markdown pipeline
- Bundle size reduced from ~64MB to ~1.6MB
- Added comprehensive icon design system with Elgato compliance

## [0.5.0] - 2024-10-15

### Added

#### Core Features
- **Abstract scrollbar minimap** - Visual position indicator with header markers when navigation panel is hidden
- **Active section highlighting** - Current section highlighted in navigation panel
- **Single-use countdown timer** - Countdown only triggers once per document, resets on document change or explicit reset
- **Complete hotkey system** - 25+ commands accessible via Command Palette with customizable keyboard shortcuts
- **Debug mode** - Optional verbose console logging for troubleshooting (default: disabled)

#### Advanced Settings
- Default scroll speed configuration
- Minimum/maximum scroll speed limits
- Speed increment customization
- Default navigation width setting
- Remember navigation state preference
- Auto-start playing option
- Debug mode toggle

#### Performance Optimizations
- Debounced scroll event handling (50ms with passive listeners)
- Memoized markdown rendering (skip unchanged content)
- requestAnimationFrame for smooth 60fps auto-scrolling
- Batch DOM operations for header registration
- Time-based delta calculations for consistent speed

#### Commands (25+ total)
- **Playback**: Toggle play/pause, play, pause, reset to top
- **Speed**: Increase, decrease, set speed
- **Font**: Increase, decrease, reset font size
- **Navigation**: Next section, previous section, toggle navigation panel
- **Display**: Toggle fullscreen, keep awake, pin window, minimap
- **Advanced**: Scroll sync, countdown controls, flip modes

### Changed
- **Countdown default** - Changed from 4 seconds to 0 (disabled by default)
- **Minimap viewport visibility** - Increased opacity from 0.12 to 0.35, border from 2px to 3px
- **Minimap design** - Converted standalone minimap from text preview to abstract scrollbar
- **Countdown behavior** - Now single-use per document instead of triggering on every play at document start
- **Scroll position tracking** - Made reactive for real-time minimap updates
- **Console logging** - 78+ debug logs now hidden by default, controllable via debug mode setting

### Fixed
- **Minimap viewport indicator** - Now properly tracks scroll position in real-time
- **Countdown triggering repeatedly** - Fixed countdown firing on every play/pause action
- **Duplicate plugin declaration** - Resolved variable collision in WebSocket initialization
- **Scroll position reactivity** - Added `scrollPosition` state variable for proper Svelte reactivity

### Technical
- Updated manifest to version 0.5.0
- Enhanced documentation with comprehensive README
- Added performance optimization patterns
- Improved state management with Svelte 5 runes
- Better separation of concerns in component architecture

## [0.4.0] - 2024-10-13

### Added
- Full-screen mode
- Keep awake functionality
- Pin window (macOS/Windows)
- Scroll sync with editor
- Flip modes (horizontal/vertical)
- Line height control
- Speed range configuration

### Changed
- Improved navigation panel resizing
- Enhanced Stream Deck state synchronization
- Better error handling for WebSocket connections

## [0.3.0] - 2024-10-12

### Added
- Hierarchical header navigation panel
- Collapsible section tree view
- One-click section jumping
- Real-time position tracking
- Navigation panel resize functionality
- State persistence (localStorage)

### Changed
- Improved markdown rendering with highlight.js
- Better theme integration
- Enhanced header detection algorithm

## [0.2.0] - 2024-10-11

### Added
- WebSocket server for external control (port 8765)
- Stream Deck integration with 55+ actions
- Real-time state broadcasting
- Auto-reconnection for WebSocket clients
- Settings tab for configuration
- WebSocket server management UI

### Changed
- Refactored component structure for better maintainability
- Improved settings organization
- Enhanced error handling

## [0.1.0] - 2024-10-10

### Added
- Initial release
- Core teleprompter functionality
- Auto-scrolling with variable speed
- Play/pause controls
- Font size adjustment
- Reset to top
- Manual scroll up/down
- Full Markdown support
- YAML frontmatter stripping
- Image rendering
- Code block syntax highlighting
- Real-time note content updates
- Basic settings panel

### Technical
- Built with Svelte 5 + TypeScript
- Vite build system
- Tailwind CSS styling
- marked.js for markdown parsing
- Obsidian Plugin API integration

---

## Release Types

### Major (x.0.0)
- Breaking changes
- Major feature overhauls
- API changes

### Minor (0.x.0)
- New features
- Non-breaking enhancements
- Significant improvements

### Patch (0.0.x)
- Bug fixes
- Minor improvements
- Documentation updates

---

## Upcoming

See [Feature Comparison and Roadmap](context/projects/obsidian-teleprompter-plus/2025-10-12-22-00-Feature-Comparison-And-Roadmap.md) for planned features.

### Phase 4: Enhanced UX
- Multiple teleprompter themes
- Customizable color schemes
- Font family selection
- Eye-level indicator line
- Focus mode

### Phase 5: Advanced Features
- Bookmarks and position markers
- Session recording and playback
- Export with timing information
- Speaker notes panel
- Presentation mode

---

**Note**: Dates use YYYY-MM-DD format. All changes are documented from the perspective of the end user.
