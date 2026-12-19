<p align="center">
  <img src="docs/screenshots/hero-voice-tracking.gif" alt="Teleprompter Plus following a read of its demo script with voice tracking on: the script moves up line by line past the reading arrow, and the Jump to Section list highlights the section being read." width="800">
</p>

# Teleprompter Plus

**A teleprompter inside Obsidian that follows your voice.** Open a note, start reading, and the script keeps your place.

[Install](#install) · [What it touches](#what-it-touches) · [Quick start](#quick-start) · [Takes and targets](#takes-and-targets) · [Phone remote](#phone-remote) · [Changelog](CHANGELOG.md)

- **It follows you.** Read aloud and the highlighted line moves with your voice, in English or Portuguese. Speech recognition runs on your computer.
- **Rehearse against the clock.** Give a section a target, `## Why us {1:30}`, and see your time against it when you finish.
- **It stays over your call.** A floating, see-through script window, or the whole screen of an Elgato Prompter.
- **Hands off the keyboard.** Control it from your phone or a pedal. A Stream Deck plugin with live keys is built but [not released yet](#stream-deck).
- **It reads to you.** Hear the script in a local voice, or in ElevenLabs if you bring your own key.

Desktop only. Your script goes to no outside service unless you turn on ElevenLabs. The plugin runs local speech programs and keeps some files outside the vault: [what it touches, and why](#what-it-touches).

---

## Install

**From the community directory.** Open [Teleprompter Plus in the Obsidian community directory](https://community.obsidian.md/plugins/teleprompter-plus) and choose **Add to Obsidian**. Or, inside Obsidian: Settings → Community plugins → Browse → search **Teleprompter Plus** → Install → Enable.

### Manual install

1. Download `main.js`, `styles.css`, and `manifest.json` from the [latest release](https://github.com/JuracyAmerico/obsidian-teleprompter-plus/releases/latest).
2. Place them in `<your-vault>/.obsidian/plugins/teleprompter-plus/` (create the folder if needed).
3. Obsidian → Settings → Community plugins → Reload → enable **Teleprompter Plus**.

### Build from source

```bash
git clone https://github.com/JuracyAmerico/obsidian-teleprompter-plus.git
cd obsidian-teleprompter-plus
bun install
bun run build
# copy dist/main.js, dist/styles.css, and manifest.json into your vault's plugins folder
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full development setup.

---

## What it touches

Teleprompter Plus is desktop only. Everything below is off or local by default unless it says otherwise. The full threat model is in [ATTACKSURFACE.md](ATTACKSURFACE.md).

**Programs it runs on your computer**, because these engines cannot run inside Obsidian:

- The Apple speech helper (`teleprompter-stt`, started through `disclaim-launcher`), on macOS, only if you installed it in `~/.local/share/teleprompter-plus/` ([voice tracking](docs/voice-tracking.md)). It asks macOS for on-device recognition only, so no audio leaves the computer. Without it, voice tracking uses Vosk inside Obsidian.
- `say` and `afplay` (macOS), to read the script aloud.
- Python from `~/.local/share/mlx-tts-venv`, only if you created that environment for the Kokoro voice ([setup](docs/tts-setup.md)).
- `pdftotext`, only when you open a PDF in the prompter.

**Files outside the vault:**

- It runs, and never writes, the two folders above. The Kokoro model, once downloaded, sits in the `mlx-audio` library's own cache.
- In the system temp folder: `teleprompter-stt-context.txt` (up to 100 of the script's rarest words, given to the speech helper as word hints; replaced at each start and not deleted) and `teleprompter-tts-kokoro-<time>/` (the Kokoro audio of the sentences read aloud, deleted when the engine closes).

**Inside the vault**, in the plugin's own folder `.obsidian/plugins/teleprompter-plus/`: your settings (`data.json`, which holds your ElevenLabs key, OBS password and remote key in plain text, as Obsidian plugins do), `takes.json` (rehearsal takes), and `voice-trace.jsonl` only if you turn on Settings → Voice tracking → *Write a voice trace* (off by default; it holds the whole script and everything heard, up to about 10 MB). A vault sync carries these too. The Vosk model and the ElevenLabs audio cache live in Obsidian's own browser storage.

**Network:**

| Host | When | What goes there |
|------|------|-----------------|
| `127.0.0.1:8765` (listens) | At start, unless you turn off Settings → Connection → *Auto-start server* | Commands from the Stream Deck and your own scripts. Other devices cannot reach it. Programs on this computer, and browser pages served from a local or private address (a dev server on `localhost`, a router's page), can, with no key ([SURF-01, SURF-13](ATTACKSURFACE.md#surf-01--surf-02--local-control-server)). Public websites are refused. |
| Your local network, same port | Only if you set the server host to `0.0.0.0` for the [phone remote](#phone-remote) | The note's name, section titles and playback state, unencrypted; every request but `/health` and `/api/health` needs the remote key |
| `alphacephei.com` | Once per language, when voice tracking falls back to Vosk | Downloads the speech model (about 40 MB English, 31 MB Portuguese). Nothing is sent. |
| `api.elevenlabs.io` | Only if you choose ElevenLabs and paste your own key | The text being read, to make the audio. Uses your ElevenLabs credits. |
| `huggingface.co` | The first time Kokoro speaks | The Kokoro model (about 200 MB). The download is made by the `mlx-audio` Python library, not by the plugin; host taken from its documentation, not checked in its code. |
| OBS WebSocket (`127.0.0.1:4455` by default) | Only if you turn on OBS integration | Start and stop recording or streaming |

The plugin has no analytics and makes no other network calls of its own.

---

## Quick start

1. **Open** — click the teleprompter ribbon icon, or run *Open Teleprompter Plus* from the command palette (`Cmd/Ctrl + P`).
2. **Pick a note** — the active note loads when you open the view, and reloads when you switch notes or reopen the view. It does not follow your edits as you type.
3. **Play** — click Play (or press your hotkey). Adjust speed with `+` / `−`, font size with `Aa+` / `Aa−`.
4. **Navigate** — click any header in the side panel to jump there. Click the minimap on the right to scrub.
5. **Reset** — Reset returns to the top.

For 25+ keyboard commands, see Obsidian → Settings → Hotkeys → Teleprompter Plus.

**Pedals and clickers:** PageDown and PageUp turn a page. If your pedal sends arrow keys, turn on "Arrow keys turn pages" in settings. Keys work only while the prompter has focus, so over a video call use the Stream Deck or the phone remote. An Elgato Stream Deck Pedal is a Stream Deck device: assign the Scroll Up, Scroll Down or Next Section actions to it in the Stream Deck app, and they work without focus.

**Hiding the floating window from a screen share:** the bar's "Hide from capture" box asks macOS to leave that window out of screen capture. We measured entire-screen shares on macOS 26.5 in Zoom 7.1.9 (local recording), Google Meet in Chrome 156 (the outgoing stream) and Microsoft Teams 26289 (a second participant's view): with the box on the floating window was absent, while other windows on that screen still showed. That is one Mac on one day, so test your own setup before relying on it. It also blanks the window in your own screenshots and recordings.

**While you work on a script:** saving the note updates the prompter in place, your place and voice tracking included. Double-click a word to jump to its line in the note. If you go back and read an earlier line again, voice tracking moves back to it after about six words. Each note reopens where you left it, and one you read to the end starts from the top. Notes to yourself in square brackets, such as `[slow down]`, are hidden on screen, never read aloud and never tracked; a setting shows them dimmed instead. Read aloud turns `[pause]` into a second of silence and `[pause 2s]` into two, and leaves a short pause after every line (Settings → Read aloud, "Pause between lines"). "Read headings aloud" in the same place turns off the section titles. With "Keep screen awake while reading" on, the screen stays awake while the script plays, voice listens or it reads aloud.

---

## Features

- **Smooth auto-scroll** — variable speed (0.5×–10×), countdown timer, manual scroll, horizontal/vertical flip for camera-rig mirrors
- **Voice-tracked scrolling** — read aloud and the prompter follows your voice, scrolling and highlighting to keep your place, using on-device speech recognition (no cloud)
- **English and Portuguese voice** — the prompter listens in the language of each script, or set `voice-language` in a note's properties. Recognition stays on your computer: Apple's on-device speech when macOS offers it for that language, otherwise an offline Vosk model, downloaded once.
- **Floating window** — keep the script on top of a video call, with adjustable see-through and a lock that lets clicks pass to the app underneath. With an Elgato Prompter connected, it opens there and fills the screen with just the script. **Check what you share:** in a Zoom test on macOS, the script showed when sharing the entire screen it was on and when sharing an Obsidian window. It did not show when sharing another app's window, or a screen it was not on. Share another app's window, or keep the script on a Prompter or second display.
- **Hierarchical navigation** — collapsible header tree, abstract-scrollbar minimap, click-to-jump, active-section highlighting
- **Stream Deck integration** — the plugin side is in this release; the Stream Deck plugin itself, 60 keys with live state including a rehearsal clock and voice tracking, is not released yet ([catalog](docs/stream-deck-actions.md))
- **Mobile remote control** — touch-friendly web interface, control from any device on your network, protected by a remote key ([setup](#phone-remote))
- **Rehearsal takes** — give a section a target time, `## Why us {1:30}`, and get your time against it when you finish ([how it works](#takes-and-targets))
- **Neural text-to-speech** — ElevenLabs (cloud, opt-in, bring-your-own-key), Kokoro MLX (22 local voices, Apple Silicon), macOS `say`, Web Speech fallback, sentence-by-sentence highlighting
- **Citation resolution** — `[@ries2011]` spoken as *"(Ries, 2011)"* using your `.bib` files
- **Full Markdown support** — Obsidian syntax, math, callouts, code with syntax highlighting, tables, images, internal links
- **6 built-in profiles** — Professional, Broadcast, Stream, Practice, Accessibility, Cinema, plus custom colors and fonts
- **OBS integration** — start/stop recording synced with teleprompter playback
- **Local WebSocket API** — build custom integrations in any language ([API reference](docs/websocket-api.md))

---

## Screenshots

### Rehearsal takes

<p align="center">
  <img src="docs/screenshots/take-card.png" alt="A take card at the top of the prompter reads &quot;Opening · 0:04 · target 0:20 · -0:16&quot;, and the Jump to Section list on the right highlights the next section, It follows your voice." width="800">
</p>

*Finish a section and its time shows against the target. See [Takes and targets](#takes-and-targets).*

### Floating window

<p align="center">
  <img src="docs/screenshots/floating-window.png" alt="The floating teleprompter window over a web page, with a Lock button, a See-through slider at 90 percent, a Hide from capture box and a Move to Prompter button above the script and its section list." width="800">
</p>

*The script floats over a video call, see-through, and once locked your clicks pass to the call underneath. With an Elgato Prompter connected it fills the Prompter instead.*

### Toolbar

<p align="center">
  <img src="docs/screenshots/toolbar-toggles-on.png" alt="The teleprompter toolbar with eight toggles switched on, among them pin, auto-pause and keep awake, each lit in purple and drawn with a picture of its own, and the rehearsal clock at 00:48 on the right." width="800">
</p>

*A toggle that is on is lit and changes its picture, not only its colour.*

### Phone remote

<p align="center">
  <img src="docs/screenshots/phone-remote.png" alt="The phone remote in a browser, connected to Teleprompter Plus: a large play button, the speed slider at 1.5x (80 words per minute), the last take card, a progress bar at 39 percent and the start of the section list." width="360">
</p>

*Touch-friendly remote for a phone, tablet or second computer on the same network. See [Phone remote](#phone-remote).*

### Stream Deck

<p align="center">
  <img src="docs/screenshots/stream-deck-page-1.png" alt="Page 1 of the Teleprompter Plus profile on a Stream Deck XL, in the Stream Deck app: playback, countdown, section, scroll, speed and text size keys, the rehearsal clock key showing 0:48, and the Sections, Keep Awake and Pin keys lit in their on state." width="400">
  <img src="docs/screenshots/stream-deck-page-2.png" alt="Page 2 of the same profile: text spacing and padding keys, the Mirror and Upside Down keys, and the Eyeline, Focus and Auto-pause keys lit in their on state." width="400">
</p>

*Keys of the Stream Deck plugin, which is not released yet.*

### Settings

<p align="center">
  <img src="docs/screenshots/settings-toolbar.png" alt="The Toolbar tab of the Teleprompter Plus settings, with a switch for each of the four phone toolbar buttons: voice tracking, speed, font size and read aloud." width="600">
</p>

*Seven-tab settings: Dashboard, Toolbar, Features, Profiles, Connection, Streaming, About.*

---

## Takes and targets

Rehearse a script against the clock, section by section.

- **Give a section a target** in its heading: `## Why us {1:30}`. `{90s}` and `{2m}` work too. The braces never show on the prompter and are never read aloud.
- **Finish the section and read your take.** Playback pauses and a card shows your time against the target, like "Why us · 1:42 · target 1:30 · +0:12". It appears in the main window, on the floating script and on the phone remote. Settings → Features → Display → *Stop at the end of a section* chooses when playback pauses: only at sections with a target (the default), at every section, or never.
- **Show recent takes** (command palette) lists your last 20 takes of the note, newest first, with the best one for each section marked.
- **Fit to target** sits next to the speed control, which also shows your speed in words per minute. One click sets the speed so the rest of the section, or the script, ends on its target. If that speed is outside your speed limits it stops at the limit and says so.

Takes are kept in `takes.json` in the plugin's own folder, up to 5,000 of them. The plugin sends the file nowhere, but it sits inside the vault's `.obsidian` folder, so a vault sync carries it too.

---

## Voice commands

Right-click the microphone button and turn on **Voice commands**, start voice tracking, and say "Prompter" followed by:

| You say | It does |
|---|---|
| Prompter, pause / resume | Stops and restarts following you; the microphone stays on |
| Prompter, next / back | Next or previous section |
| Prompter, again | Back to the start of this section |
| Prompter, find me | Finds your place again, like the R key |

Off by default and for English scripts only. A command your script spells out is ignored. Use it to rehearse: in a real interview the other person would hear it.

## Words to practise

See which words of your script keep being heard as something else.

1. Turn on Settings → Teleprompter Plus → Features → Voice tracking → **Collect words to practise**. It is off by default.
2. Rehearse with voice tracking as usual.
3. Run **Show words to practise** from the command palette. A word appears once it was misheard in two of its last ten rehearsals, and leaves when you keep saying it right.
4. **Hear it** reads that one sentence aloud and stops.

A word counts only when the words around it were heard as written. Still, the microphone can be wrong and not you. For a word it always gets wrong, add a line such as `pablo = tableau` under **Word corrections**, in the same settings: voice tracking then accepts both, and the word stops being counted.

The list is kept in `practice-words.json` in the plugin's own folder: the missed words, what was heard instead, and the script sentence. The plugin sends it nowhere, but a vault sync carries it.

---

## Phone remote

Control the prompter from a phone or tablet on the same Wi-Fi.

1. In Obsidian, Settings → Teleprompter Plus → Connection → Server, set **Host** to `0.0.0.0`, then click **Restart**. The default, `127.0.0.1`, reaches only this computer.
2. Under **Remote interface**, copy the link. It ends in `?key=…`: that is the **remote key**, made for your install on first start. Open the whole link in the phone's browser.
3. Anything on your network without the key gets `401` and cannot send commands; the Stream Deck on this computer needs no key. Updating from before 0.12.10: open the new link once.

The link is plain `http://`, not encrypted: use it on a network you trust. If the link shows an address that is not your Wi-Fi address (a VPN or Tailscale address), swap in your computer's LAN address and keep `?key=`: Tailscale (`100.x`), `.local` and MagicDNS names are refused. What the server accepts and what protects it: [ATTACKSURFACE.md](ATTACKSURFACE.md).

---

## Settings overview

| Tab | What's there |
|-----|--------------|
| **Dashboard** | Live preview, quick profile picker, health status |
| **Toolbar** | Choose which controls appear in the teleprompter toolbar |
| **Features** | Collapsible cards by category — appearance, playback, navigation, voice, OBS, WebSocket |
| **Profiles** | 6 built-in profiles + your own saved configurations |
| **Connection** | Optional local WebSocket server for Stream Deck + mobile remote; the remote link and key |
| **Streaming** | OBS connection and recording sync |
| **About** | Plugin info, shortcuts, credits |

---

## Stream Deck

**The Stream Deck plugin is not released yet.** There is no download and no Marketplace listing. This plugin already serves everything the deck needs, over the local WebSocket server, so a script or another controller can send the same commands today:

```json
{ "command": "toggle-play" }
{ "command": "set-speed", "speed": 3 }
{ "command": "jump-to-header", "index": 1 }
```

The deck plugin has 60 keys in 10 groups (Playback, Speed, Text size and spacing, Colors and fonts, Navigation, Display and window, Countdown, Rehearsal clock, Voice tracking, OBS), and each key that shows state updates live when you change the teleprompter from any source. The full key catalog: **[docs/stream-deck-actions.md](docs/stream-deck-actions.md)**.

---

## WebSocket API

A local-only WebSocket server (default `ws://127.0.0.1:8765`) lets you build custom controls in any language.

```typescript
const ws = new WebSocket('ws://127.0.0.1:8765')

ws.onopen = () => ws.send(JSON.stringify({ command: 'play' }))

ws.onmessage = (e) => {
  const msg = JSON.parse(e.data as string)
  if (msg.type === 'state') console.log('speed:', msg.data.speed)
}
```

Every command with its parameters, the state shape, and integration examples: **[docs/websocket-api.md](docs/websocket-api.md)**.

> **Privacy** — by default the server binds to `127.0.0.1`, so only this computer can reach it. The phone remote needs the host set to `0.0.0.0` ([Phone remote](#phone-remote)): from then on any device on your network can reach the port, everything except `/health` needs the remote key, and the traffic is not encrypted. See [ATTACKSURFACE.md](ATTACKSURFACE.md).

---

## Text-to-Speech

Three offline engines, selected automatically based on availability, plus one optional cloud engine:

1. **Kokoro MLX** *(best quality, Apple Silicon)* — 22 voice presets (male/female, American/British English), audio-synced scrolling, sentence-by-sentence highlighting. See [docs/tts-setup.md](docs/tts-setup.md) for the one-time Python venv install.
2. **macOS `say`** — built-in system voices (Samantha, Daniel, etc.). No setup.
3. **Web Speech API** — universal fallback. Quality varies by OS and browser engine.
4. **ElevenLabs** *(optional, cloud, paid — bring your own key)* — high-quality neural voices via the ElevenLabs API. Off by default and never auto-selected; choose it explicitly in settings and paste your own API key. See the privacy note below.

Pause/resume from the toolbar or keyboard. Citations are resolved from your bibliography (Quarto/Pandoc `.bib` files).

### Network use & privacy

All default engines run **on your computer**: no audio or text leaves your machine (Kokoro downloads its model once, the first time it speaks). The **ElevenLabs** engine is the one exception and is strictly opt-in: when you explicitly select it and provide your own API key, the text of the script you are reading is sent to ElevenLabs' servers to synthesize audio, and playback consumes credits on **your** ElevenLabs account. No key is bundled with the plugin, and nothing is sent to ElevenLabs unless you turn the engine on. Prefer to keep everything local and free? Use Kokoro, macOS `say`, or Web Speech.

The programs, files and hosts every engine uses are listed in [What it touches](#what-it-touches).

---

## Troubleshooting

Most common issues:

| Issue | Fix |
|-------|-----|
| **WebSocket port already in use** | Settings → Connection → change port (default `8765`), then click *Restart*. The Stream Deck plugin only connects to `8765`, so keep it if you use the deck. |
| **Stream Deck not connecting** | Settings → Connection → *Restart*. Confirm the Stream Deck plugin is installed and the port is `8765`. |
| **Plugin doesn't appear after install** | Verify `<vault>/.obsidian/plugins/teleprompter-plus/` contains `main.js`, `styles.css`, `manifest.json`. Reload Obsidian (`Cmd/Ctrl + R`). |
| **Content not updating when switching notes** | Close and reopen the teleprompter view. |
| **Fullscreen looks wrong** | Plugin fullscreen is in-window. For true OS fullscreen, use Obsidian's *View → Toggle Fullscreen* first. |

Full troubleshooting guide: **[docs/troubleshooting.md](docs/troubleshooting.md)**.

---

## Architecture

The plugin is a Svelte 5 view inside Obsidian. Clients (the Stream Deck, the phone remote, your scripts) send commands to a local WebSocket bridge, and the plugin broadcasts its state back to all of them. By default all traffic stays on `127.0.0.1`; with the host set to `0.0.0.0` for the phone remote, the phone connects over your LAN with the remote key. Voice tracking, read-aloud, the floating window, citation lookup and OBS recording sync hang off the view.

![Teleprompter Plus architecture: the Stream Deck, the phone remote and your own scripts send commands to a WebSocket bridge on 127.0.0.1:8765, reachable only from this computer by default. The bridge hands them to the Obsidian plugin and broadcasts its state back. Hanging off the plugin: voice tracking (Apple on-device speech or Vosk), read-aloud (Kokoro, macOS say, Web Speech), the floating window, the citation resolver, and the optional ElevenLabs and OBS connections. A phone on your LAN needs host 0.0.0.0 and the remote key.](docs/architecture.svg)

Source: [docs/architecture.excalidraw](docs/architecture.excalidraw) (open in Excalidraw or Obsidian's Excalidraw plugin to edit).

Design system, component reference, and icon catalog: **[docs/](docs/)**.

---

## Contributing

Pull requests welcome. See **[CONTRIBUTING.md](CONTRIBUTING.md)** for the tech stack, project structure, build workflow, code style, and contribution guidelines.

---

## Changelog & roadmap

Full version history in **[CHANGELOG.md](CHANGELOG.md)**. Latest release: see the [Releases page](https://github.com/JuracyAmerico/obsidian-teleprompter-plus/releases).

Have an idea or found a bug? [Open an issue](https://github.com/JuracyAmerico/obsidian-teleprompter-plus/issues). Security problems: see [SECURITY.md](SECURITY.md).

---

## Credits & license

Created by **Americo** ([@JuracyAmerico](https://github.com/JuracyAmerico)).

Built with [Obsidian](https://obsidian.md), [Svelte 5](https://svelte.dev), [TypeScript](https://www.typescriptlang.org), [Vite](https://vitejs.dev), [marked.js](https://marked.js.org), [highlight.js](https://highlightjs.org), and [ws](https://github.com/websockets/ws).

### Acknowledgements

The voice-tracking matcher (speech-to-script alignment) is **ported from
[jlecomte/voice-activated-teleprompter](https://github.com/jlecomte/voice-activated-teleprompter)**
(MIT) — its Levenshtein look-ahead algorithm and tokenizer are the basis for
`src/voice/speech-matcher.ts`, `word-tokenizer.ts`, and `levenshtein.ts`, with the
edit-distance core from [js-levenshtein](https://github.com/gustf/js-levenshtein) (MIT).
Thank you to those projects.

MIT License. Copyright © 2024–2026 Juracy Américo. See [LICENSE](LICENSE).

### Support

If this plugin saves you time, you can support continued development:

<p align="center">
  <a href="https://ko-fi.com/americocanada">
    <img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support on Ko-fi">
  </a>
</p>
