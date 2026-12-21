<p align="center">
  <img src="public/icon-512.png" width="120" alt="SubtitleOS logo" />
</p>

<h1 align="center">SubtitleOS</h1>

<p align="center">
  <strong>AI subtitles, translation, transcription, dubbing and burn-in — a complete, local-first media studio.</strong><br/>
  Cinematic-grade quality for 100+ languages. No signup. No login. No cloud storage.
</p>

<p align="center">
  <a href="#one-click-start">One-click start</a> ·
  <a href="#features">Features</a> ·
  <a href="#bring-your-own-ai-keys-byok">Your keys</a> ·
  <a href="#where-your-data-lives">Privacy</a> ·
  <a href="#manual-setup">Manual setup</a> ·
  <a href="#troubleshooting">Troubleshooting</a>
</p>

---

## Why SubtitleOS

SubtitleOS preserves tone, timing, cultural nuance and speaker intent instead of translating word-for-word. Everything runs on your machine: your projects, your media, your API keys and your history never leave your browser.

|                         |                                                                                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **No accounts**         | No signup, no login, no admin panels — every tool is open to everyone.                                                                               |
| **No cloud**            | No Supabase, no cloud database, no cloud file storage.                                                                                               |
| **Local-first**         | Projects, drafts, history, glossaries and keys live in your browser (IndexedDB + LocalStorage), one independent copy per browser.                    |
| **Bring your own keys** | Connect OpenAI, Anthropic Claude, Google Gemini, DeepL, ElevenLabs or any OpenAI-compatible provider. Keys are stored encrypted on your device only. |

## One-click start

The launcher scripts do everything automatically: install Node.js if it is missing, install project dependencies on first run, start the app on `http://localhost:8080`, and open Google Chrome (Edge or your default browser as fallback).

### Windows

1. Double-click **`start-windows.bat`**
2. Wait for the first-run dependency installation
3. Chrome opens at **http://localhost:8080**

Production mode (optimized build, no hot reload):

```bat
start-windows.bat prod
```

### Linux / macOS

```bash
chmod +x start.sh    # once
./start.sh           # dev mode
./start.sh prod      # production mode
```

### What the launcher does

| Step | Action                                                                                                |
| ---- | ----------------------------------------------------------------------------------------------------- |
| 1    | Detects Node.js; if missing, installs it (`winget` on Windows, your package manager on Linux/macOS)   |
| 2    | Runs `npm install` on first launch only                                                               |
| 3    | Checks if the app is already running on port 8080 — if so, just opens the browser                     |
| 4    | Starts the server, waits until it answers, then opens Chrome (`msedge` / default browser as fallback) |

Stop the app with `Ctrl + C` in the launcher window or by closing the window. Your data is safe — it lives in the browser, not in the server process.

## Features

- **Context-aware AI translation** — scene-tuned, character-aware; preserves idioms, humor and register across **100+ languages** (RTL, CJK, low-resource dialects, plus Hinglish Professional).
- **Style presets** — Netflix, Anime, Disney, Literal, Natural, Dub.
- **Transcription (STT)** — up to ~3 GB / 3 hours, chunked upload, live preview, per-chunk diagnostics.
- **Custom glossaries** — lock brand names and character terms (saved on your device).
- **Batch translate** — ZIP/RAR/7z/TAR in, many files and many target languages at once, live progress, smart provider fallback.
- **Dubbing studio** — three tools in one: **Voice Dubbing** (timing-aware AI dubs — every transcribed cue is translated and re-voiced at its original timestamp, mixed over the source audio, WAV/MP3 export), **Movie Dubbing** (record your own voice over the video with live effects and frame-snapped takes, or import an audio track and auto-align it; Space/R shortcuts; WAV + MP4 export), and **Multi-Character Studio** (per-speaker voice casting, emotion tagging, add/delete dialogue lines, read-through playback, voice cloning via BYOK ElevenLabs / on-device SpeechT5, lip-sync, SRT+manifest and dub-track export).
- **Burn subtitles into video** — in-browser `ffmpeg.wasm`, custom font upload, embedded track selection, timing offset, italic + margins, MP4/MKV output, cached subtitle font for instant repeat burns.
- **Book & manga translation** — PDF/EPUB/DOCX/CBZ/FB2/HTML/RTF/TXT/MD in, and the translation comes back **in your original format** (PDF→PDF, EPUB→EPUB, DOCX→DOCX, CBZ→CBZ…) or as any of 8 export formats, with an optional bilingual layout and an optional custom download file name. Visual manga mode typesets translations back onto the page images via vision-capable LLMs; local library with resume.
- **AI summaries** — video/audio summaries with PDF/TXT export.
- **Video Editor** — timeline editing, titles, images, music, color looks, export presets (YouTube / Shorts / Square / Cinematic), a caption track (import SRT/VTT/ASS, style it, preview live, burn into MP4/WebM), MP4/WebM/GIF export.
- **Formats** — `.srt .vtt .ass .ssa .sbv .sub .smi .sami .ttml .dfxp .stl .scc .cap .xml .sup`.
- **Desktop & mobile packaging** — Electron (Windows) and Android WebView build scripts included.

## Bring your own AI keys (BYOK)

Open **Settings → Providers** (translation/transcription/LLM) and **Settings → Connectors** (ElevenLabs, Sync.so lip-sync) in the app.

| Capability                   | Supported                                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Add / edit / delete API keys | Yes, any provider                                                                                                      |
| Per-task models              | Different models for transcription, translation and subtitle generation                                                |
| Custom API endpoints         | Yes, for OpenAI-compatible providers                                                                                   |
| Supported providers          | OpenAI, Anthropic Claude, Google Gemini, DeepSeek, DeepL, ElevenLabs, Sync.so and any OpenAI-compatible endpoint       |
| Live model discovery         | The panel can query a provider's own `/models` endpoint with your key, so brand-new models appear automatically        |
| Key storage                  | Encrypted at rest, in your browser only (`src/lib/secure-store.ts`) — never uploaded, never hardcoded, never committed |

> Free keyless providers keep working without any key. GTX API (Free) automatically retries across Google's keyless endpoints (translate-pa → Chrome dictionary → legacy gtx) when one is blocked on your network. Edge API (Free) now requires an Azure Translator key because Microsoft retired its free token endpoint. Optional LLM-powered extras (AI cleanup, summaries, character detection, speaker detection, Hinglish output) ask you to add your own key once.

## Where your data lives

| Data                      | Location                                                                                          | Leaves your device?                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Projects, drafts, history | Browser IndexedDB                                                                                 | Never                                                    |
| Glossaries, settings      | Browser LocalStorage                                                                              | Never                                                    |
| API keys                  | Browser, encrypted (`secure-store.ts`)                                                            | Only inside requests you trigger to your chosen provider |
| Media files               | In-browser processing (`ffmpeg.wasm`); temporary lip-sync transfer only when you run that feature | Never persisted                                          |

Every browser keeps an independent copy of its data. Clearing site data or switching browsers gives a fresh, separate workspace.

## Requirements

| Tool                    | Version                       | Notes                                             |
| ----------------------- | ----------------------------- | ------------------------------------------------- |
| Node.js                 | 20 or newer (22+ recommended) | The launcher installs it automatically if missing |
| Chrome / Edge / Firefox | latest                        | `ffmpeg.wasm` needs a modern browser              |
| npm                     | ships with Node.js            | No other tooling required                         |

## Manual setup

```bash
npm install          # install dependencies
npm run dev          # dev server  ->  http://localhost:8080
```

Production:

```bash
npm run build        # builds to .output/ (Node server preset)
npm run start        # serves the production build (set PORT to change the port, default 3000)
```

No `.env` file is required. Copy `.env.example` to `.env` only if you want the optional server-side built-in AI engine (`LOVABLE_API_KEY`). Users' own API keys never belong in `.env` — they are configured in the app and stored in each browser.

## Available scripts

| Command            | What it does                                               |
| ------------------ | ---------------------------------------------------------- |
| `npm run dev`      | Dev server on port 8080 with hot reload                    |
| `npm run build`    | Production build (Nitro, Node server preset)               |
| `npm run start`    | Serve the production build (`PORT` env to change the port) |
| `npm run preview`  | Same as `start`                                            |
| `npm run lint`     | ESLint over the codebase                                   |
| `npm run format`   | Prettier formatting                                        |
| `npx tsc --noEmit` | TypeScript typecheck                                       |
| `npx vitest run`   | Unit tests                                                 |

## Project structure

```
start-windows.bat        # one-click launcher (Windows)
start.sh                 # one-click launcher (Linux / macOS)
src/
  routes/                # file-based routes (URL = filename)
    __root.tsx           # app shell / global layout
    index.tsx            # landing page
    _authenticated/      # studio tools (open to everyone, no login)
    api/lipsync/         # temporary lip-sync media transfer endpoint
  components/            # UI components (app shell, studio panel, provider panel…)
  lib/
    translation/         # provider registry + dispatcher
    transcription/       # STT registry + dispatcher
    *.functions.ts       # server functions callable from the client
    *.server.ts          # server-only helpers
    *-store.ts / *-history.ts  # local (IndexedDB / LocalStorage) persistence
    secure-store.ts      # encrypted local key storage
  assets/                # images
  styles.css             # Tailwind v4 theme + design tokens
electron/                # Windows desktop packaging
android/                 # Android WebView packaging
scripts/                 # launcher helpers + catalog verification
```

## Tech stack

| Layer     | Technology                                                  |
| --------- | ----------------------------------------------------------- |
| Framework | TanStack Start v1 (React 19, SSR)                           |
| Router    | TanStack Router (file-based)                                |
| Data      | TanStack Query                                              |
| Build     | Vite + Nitro (Node server preset)                           |
| Styling   | Tailwind CSS v4                                             |
| UI        | Radix UI + shadcn components                                |
| Storage   | Local-first: IndexedDB + LocalStorage (no backend database) |
| Media     | ffmpeg.wasm, on-device engines                              |
| Runtime   | Node.js server for production builds                        |

## Routing & code rules

- Every file in `src/routes` is a route; `routeTree.gen.ts` is generated — never edit it.
- Dots become slashes: `dub.projects.$id.tsx` → `/dub/projects/:id`.
- All studio tools live under `src/routes/_authenticated/` (open to everyone — no sign-in).
- Server logic runs through `createServerFn` (`*.functions.ts`); HTTP endpoints live in `src/routes/api/`.
- Only import `*.server.ts` modules from server code.
- Use design tokens from `src/styles.css` — no hardcoded colors in components.
- User data (projects, drafts, history, glossaries, API keys) is stored locally in the browser — never in a cloud database.

## Troubleshooting

| Symptom                              | Fix                                                                                                                                                                    |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start-windows.bat` closes instantly | Run it from a terminal (`cmd` / PowerShell) to see the error; all failure paths show a message before pausing                                                          |
| Node.js not detected after install   | Close and reopen the terminal so PATH refreshes, then run the launcher again                                                                                           |
| Port 8080 already in use             | The launcher reuses the running app; to free the port: Windows `netstat -ano \| findstr :8080` then `taskkill /PID <pid> /F` — Linux `lsof -i :8080` then `kill <pid>` |
| `Cannot find module`                 | Delete `node_modules` and `package-lock.json`, then run `npm install` again                                                                                            |
| Production pages fail                | Rebuild: `npm run build`, then `npm run start`                                                                                                                         |
| `ffmpeg.wasm` burn fails             | Use a Chromium browser, keep the tab focused, try a smaller resolution/quality preset                                                                                  |
| Translation provider 4xx/5xx         | Switch provider in Settings → Providers; batch mode auto-falls back                                                                                                    |
| GTX API (Free) fails everywhere      | Google may refuse keyless relays on VPN/datacenter IPs — GTX auto-retries via translate-pa, the Chrome dictionary endpoint and legacy gtx; try another network, or use MyMemory (Free) / DeepLX with a key / your own API-key provider |
| Edge API (Free) fails                | Microsoft retired the free Edge token endpoint (auth now returns 404). Paste an Azure Translator key (region optional) in the Edge provider, or pick GTX / MyMemory for keyless translation                                            |
| Styles look unthemed                 | Restart the dev server so Tailwind picks up `styles.css` changes                                                                                                       |
| Lost your projects                   | They live per-browser; check you are on the same browser profile, or restore from Settings → data export where available                                               |

## Deployment

`npm run build` produces a self-contained Nitro **Node server** in `.output/` — run it with `npm run start` on any Node.js host. Need Cloudflare instead?

```bash
NITRO_PRESET=cloudflare-module npm run build
```

No database, no storage service, no auth service — everything user-specific stays in each visitor's browser.

## License

Proprietary — all rights reserved.
