// Dubbing guides — in-app "How to use" documentation for both dubbing tools.
// MovieDubGuideDialog: the live ADR studio (/dub/movie).
// AiDubGuideDialog: the AI dubbing page (/dub) — Quick Dub + Multi-Character.
// Visual primitives live in feature-guide.tsx; the wording stays here so it
// is easy to update in one place.

import {
  AudioLines,
  BookOpenText,
  Cast,
  Clapperboard,
  Download,
  FileText,
  Film,
  Keyboard,
  Languages,
  Mic,
  MoveHorizontal,
  Rocket,
  ScanSearch,
  SlidersHorizontal,
  Timer,
  Wand2,
  Workflow,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  GUIDE_SCROLL_CLASS,
  GuideKbd as Kbd,
  GuideSection as Section,
  GuideStep as Step,
  GuideSteps as Steps,
  GuideTip as Tip,
} from "@/components/feature-guide";

/* ------------------------------------------------------------------ */
/* Movie Dubbing — live ADR studio guide                               */
/* ------------------------------------------------------------------ */

export function MovieDubGuideDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clapperboard className="size-5 text-primary" /> Movie Dubbing Studio — how to use
          </DialogTitle>
          <DialogDescription>
            Record your own voice over any movie like a professional ADR session. Everything runs in
            your browser — the movie, takes and mixes never leave this device.
          </DialogDescription>
        </DialogHeader>

        <div className={GUIDE_SCROLL_CLASS}>
          <Section icon={Workflow} title="The workflow at a glance" kicker="60 seconds">
            <Steps>
              <Step>Import a movie (top-left “Movie” button, or the big drop zone).</Step>
              <Step>
                Load dialogue: import an SRT/VTT file, paste a script, or auto-transcribe the audio.
              </Step>
              <Step>Cast characters and assign every line in the “Characters” tab.</Step>
              <Step>
                Voice it: record yourself (<Mic className="inline size-3.5" /> Record) or let AI
                voices speak the lines — see “AI voices” below.
              </Step>
              <Step>Preview takes, keep the best one, nudge timing if needed.</Step>
              <Step>
                Polish in the timeline + mixer, then “Export movie” (or lip-sync it with Sync.so).
              </Step>
            </Steps>
          </Section>

          <Section icon={Film} title="1 · Import the movie">
            <Steps>
              <Step>
                Toolbar → <b>Movie</b> — or click the drop zone in the center panel. MP4 / WebM /
                MOV up to 3 GB, stored only on this device (IndexedDB).
              </Step>
              <Step>
                Use the transport row to play/pause (<Kbd>Space</Kbd>), step one frame (<Kbd>,</Kbd>{" "}
                / <Kbd>.</Kbd>), jump between dialogue lines (<Kbd>←</Kbd>
                <Kbd>→</Kbd>), change speed and loop the armed line (<Kbd>L</Kbd>).
              </Step>
              <Step>
                “Teleprompter” (<Kbd>T</Kbd>) opens a full-screen script reader for live dubbing
                sessions.
              </Step>
            </Steps>
          </Section>

          <Section icon={FileText} title="2 · Get the dialogue script" kicker="3 ways">
            <Steps>
              <Step>
                <b>Import a subtitle file</b> — Script menu → “Import SRT / VTT / ASS file”.
                Timestamps become line timings.
              </Step>
              <Step>
                <b>Paste a script</b> — Script menu → “Paste a plain script…”. Write one line per
                row as <code className="font-mono text-xs">JOHN: We need to move.</code> — every
                speaker becomes a character automatically.
              </Step>
              <Step>
                <b>Auto-transcribe</b> — Script menu → “Auto-transcribe movie audio”. Uses free
                on-device Whisper by default; pick a cloud provider (OpenAI, Deepgram, Groq…) in
                Transcription settings for speed and quality.
              </Step>
              <Step>
                <b>Translate</b> (optional) — Script menu → “Translate dialogue” fills the second
                language under each line using your own AI provider key.
              </Step>
            </Steps>
            <Tip>
              Re-importing the exact same script is ignored, so double-clicking an import never
              duplicates your lines.
            </Tip>
          </Section>

          <Section icon={Cast} title="3 · Cast your characters" kicker="Characters tab">
            <Steps>
              <Step>
                Add each character, set its color and voice-actor name, and assign lines from the
                “Script” tab or the strip under the video.
              </Step>
              <Step>
                “Create track” gives the character its own timeline track (one per character keeps
                big projects tidy).
              </Step>
              <Step>
                Dubbing solo? Just select the next character before each line — the armed character
                strip above the reader always shows who is on mic.
              </Step>
            </Steps>
          </Section>

          <Section
            icon={AudioLines}
            title="AI voices · auto-dub without recording"
            kicker="free option included"
          >
            <Steps>
              <Step>
                Open the <b>AI Voices</b> tab and pick a voice per character: OpenAI catalogue, the
                ElevenLabs catalogue, your own cloned voices, or the <b>free on-device engine</b>
                (no key, English). “Assign free voices” casts everyone in one click.
              </Step>
              <Step>
                <b>Clone a voice</b> — “Clone a voice” records (or uploads) a 10–30 s sample and
                creates an ElevenLabs clone on your own account (free tier: 10k credits/month).
                Consent is required; the sample goes only to ElevenLabs.
              </Step>
              <Step>
                <b>Generate</b> — “Generate missing takes” speaks every un-voiced line with the
                character’s voice and drops real takes on the timeline, paced to fit each line’s
                window. Existing takes are never overwritten; stop any time.
              </Step>
              <Step>
                Translating the script first? The AI voices speak the <b>translated</b> line when a
                translation exists — perfect for dubbing into another language.
              </Step>
              <Step>
                Keys live in <b>Settings → Connectors</b> (encrypted in this browser). Cloud voices
                need ElevenLabs or OpenAI keys; the on-device engine needs nothing.
              </Step>
            </Steps>
          </Section>

          <Section icon={Mic} title="4 · Recording modes" kicker="Record tab">
            <Steps>
              <Step>
                <b>Dialogue-by-dialogue</b> — the reader arms one line, the scene plays, you speak,
                recording stops at the line’s end and (with auto-advance) moves to the next line.
                Best control per line.
              </Step>
              <Step>
                <b>Continuous</b> — press record and perform a whole scene non-stop; one long take
                is placed on the timeline at the movie time where you started.
              </Step>
              <Step>
                <b>Loop recording</b> — pick a line, the scene replays in a loop, record a take on
                every pass, compare and keep the best.
              </Step>
            </Steps>
          </Section>

          <Section icon={AudioLines} title="5 · Microphone setup" kicker="once per session">
            <Steps>
              <Step>
                Allow microphone access when the browser asks (denied? unlock it in the address-bar
                icon).
              </Step>
              <Step>
                Pick your input device, watch the level meter while you speak, and enable
                <b> Monitor</b> only with headphones (speakers cause echo).
              </Step>
              <Step>
                Tune the <b>countdown</b> (breathing room before the line) and the <b>tail</b>
                (extra recording after it). “Clean mic” applies gentle noise-gate + de-ess while
                recording.
              </Step>
            </Steps>
          </Section>

          <Section icon={Timer} title="6 · Takes: record, compare, keep the best">
            <Steps>
              <Step>
                Start/stop with <Kbd>R</Kbd> or the big REC button; <Kbd>Enter</Kbd> accepts the
                latest take, <Kbd>Esc</Kbd> cancels a running one.
              </Step>
              <Step>
                Every take is listed in the Record tab — play it, rename it, delete it, or accept it
                (a green ✓ marks the accepted take on the timeline and in the reader).
              </Step>
              <Step>
                Timing off? Nudge the take ±50 ms with the arrows or use <b>Auto-align</b> — it
                detects where your speech starts and lines it up with the dialogue. Your movie’s
                original audio is never moved or replaced.
              </Step>
              <Step>
                Recorded something on your phone? “Import audio” adds any file as a take for the
                armed line.
              </Step>
            </Steps>
          </Section>

          <Section icon={MoveHorizontal} title="7 · Timeline editing" kicker="bottom panel">
            <Steps>
              <Step>
                Drag clips to move them, drag their edges to trim, double-click names to rename.
                Toolbar buttons: split at playhead, duplicate, delete.
              </Step>
              <Step>
                Import music beds and sound effects (Audio menu) — they land at the playhead on
                their own tracks.
              </Step>
              <Step>
                Zoom the ruler, scroll horizontally, and let clips snap to dialogue boundaries.
                Every track can be muted, soloed or locked.
              </Step>
              <Step>
                <Kbd>Ctrl</Kbd>+<Kbd>Z</Kbd> / <Kbd>Ctrl</Kbd>+<Kbd>Shift</Kbd>+<Kbd>Z</Kbd> undo
                and redo everything, including timeline drags.
              </Step>
            </Steps>
          </Section>

          <Section icon={SlidersHorizontal} title="8 · Mixer & voice effects" kicker="right panel">
            <Steps>
              <Step>
                Per-track volume, pan, mute/solo and fades; master section controls the final mix
                and the original-audio level.
              </Step>
              <Step>
                Voice presets — Natural, Warm, Deep, Bright, Radio, Echo, Studio — plus a custom
                rack (pitch, gain, bass, treble, reverb, compression). Effects are non-destructive:
                your raw recordings always stay untouched.
              </Step>
              <Step>
                Select any clip in the timeline to edit its own gain and fades in the “Clip” tab.
              </Step>
            </Steps>
          </Section>

          <Section icon={Download} title="9 · Export the dubbed movie">
            <Steps>
              <Step>
                “Export movie” → choose MP4 or WebM, resolution (480p → 4K), frame rate, quality,
                and which tracks to include (original audio, dub, music, SFX).
              </Step>
              <Step>
                Burn the project’s subtitles into the video or export a separate dub-only audio
                file. Progress is live and the job can be cancelled.
              </Step>
              <Step>
                <b>Lip-sync</b> — “Lip-sync with Sync.so” (in the export dialog) sends the original
                picture + your dub mix to Sync.so (your own key, free trial available) and returns a
                lip-synced MP4.
              </Step>
              <Step>
                Script menu → “Export dialogue as SRT” shares the final script separately.
              </Step>
            </Steps>
          </Section>

          <Section icon={Keyboard} title="10 · Keyboard shortcuts" kicker={<Kbd>?</Kbd>}>
            <div className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
              {[
                ["Space", "Play / pause"],
                ["R", "Start / stop recording"],
                ["Enter", "Accept latest take"],
                ["Esc", "Cancel recording / dialog"],
                ["← →", "Previous / next line"],
                [", .", "Step one frame back / forward"],
                ["L", "Loop armed line"],
                ["T", "Teleprompter"],
                ["Ctrl+Z / Ctrl+Shift+Z", "Undo / redo"],
                ["Delete", "Delete selected clip"],
                ["M", "Mute selected track"],
                ["Ctrl+S", "Save now"],
              ].map(([keys, what]) => (
                <div
                  key={keys}
                  className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1"
                >
                  <span>{what}</span>
                  <span className="font-mono text-[10px] font-bold">{keys}</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Shortcuts never fire while you are typing in a text field.
            </p>
          </Section>

          <Section icon={ScanSearch} title="Troubleshooting">
            <Steps>
              <Step>
                <b>“Re-import the movie…”</b> after reopening a saved project — the browser keeps
                project data but not the 3 GB file itself.
              </Step>
              <Step>
                <b>No sound from takes?</b> Check the track isn’t muted/soloed and the mixer volumes
                are up.
              </Step>
              <Step>
                <b>Project won’t save?</b> Storage is per-browser (IndexedDB) — private windows and
                aggressive cleaners can clear it. Use “Save” and keep movies imported on the same
                device.
              </Step>
            </Steps>
            <Tip>
              The studio autosaves a few seconds after every change — watch the “Saved / Unsaved”
              chip next to the project name.
            </Tip>
          </Section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* AI Dubbing page guide (Quick Dub + Multi-Character Studio)          */
/* ------------------------------------------------------------------ */

export function AiDubGuideDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wand2 className="size-5 text-primary" /> AI Dubbing — how to use
          </DialogTitle>
          <DialogDescription>
            Two ways to dub with AI: a single-voice <b>Quick Dub</b> pipeline, and the
            <b> Multi-Character Studio</b> that casts a different voice for every speaker. Pick the
            tab that fits your project.
          </DialogDescription>
        </DialogHeader>

        <div className={GUIDE_SCROLL_CLASS}>
          <Section icon={Rocket} title="Which mode should I use?">
            <Steps>
              <Step>
                <b>Quick Dub</b> — one narrator-style voice for the whole video. Fast: upload →
                transcribe → translate → re-voice → download.
              </Step>
              <Step>
                <b>Multi-Character Studio</b> — movies, series and anime with several speakers. AI
                detects the characters, you cast a voice per character, review every line, and
                render a lip-synced final video.
              </Step>
              <Step>
                Prefer to dub characters <i>with your own voice</i>? Use the separate
                <b> Movie Dubbing (live ADR)</b> studio in the sidebar.
              </Step>
            </Steps>
          </Section>

          <Section icon={Wand2} title="Quick Dub — step by step">
            <Steps>
              <Step>
                Drop a video or audio file (max 3 GB / ~3 h). It is decoded in your browser and cut
                into chunks automatically.
              </Step>
              <Step>
                Choose the <b>target language</b> and <b>dub voice</b> (use “Preview” to hear a
                sample before spending minutes of rendering).
              </Step>
              <Step>
                Check <b>Transcription settings</b>: the free on-device Whisper works with zero
                setup; adding a cloud key (OpenAI, Groq, Deepgram…) is faster and more accurate.
              </Step>
              <Step>
                Press <b>Dub it</b> and watch the four steps (Transcribe → Translate → Re-voice →
                Lip-sync). Pause / resume / cancel any time; finished parts are kept.
              </Step>
              <Step>
                Download the dub audio (or MP3), the transcript/translation TXT, and — for videos —
                “Export dubbed video” with the original audio mixed under your chosen level.
              </Step>
              <Step>
                Optional extras: voice cloning with an ElevenLabs key (with consent), and built-in
                lip-sync with a Sync.so key.
              </Step>
            </Steps>
          </Section>

          <Section icon={Cast} title="Multi-Character Studio — step by step">
            <Steps>
              <Step>
                <b>New project</b>: upload the video (recommended — kept on-device for the final
                lip-sync render) or paste a script / import an SRT.
              </Step>
              <Step>
                Transcription + speaker detection run automatically; every speaker becomes a
                character you can rename, re-type (narrator, male, female…) and recolor.
              </Step>
              <Step>
                <b>Cast voices</b>: assign a different AI voice (and emotion) per character; add
                missing lines by hand if needed.
              </Step>
              <Step>
                <b>Render & review</b>: render missing lines, then use the review table to listen
                read-through style and mark lines as reviewed.
              </Step>
              <Step>
                <b>Translate</b> any project to another language, or record individual lines with
                your own microphone via “Own voice”.
              </Step>
              <Step>
                <b>Final export</b>: attach the source video, mix the character track over the
                original audio, and either run cloud lip-sync (Sync.so key) or the free local ffmpeg
                export.
              </Step>
            </Steps>
          </Section>

          <Section icon={BookOpenText} title="Where everything is saved">
            <Steps>
              <Step>
                Projects, videos and renders live in your browser (IndexedDB) — “This device only”.
                Nothing is uploaded to a SubtitleOS server.
              </Step>
              <Step>
                Your AI keys (BYOK) are stored encrypted in this browser and are only sent to the
                provider you chose, for the request you triggered.
              </Step>
              <Step>
                Clearing browser storage deletes local projects — export SRT/audio you care about.
              </Step>
            </Steps>
          </Section>

          <Section icon={ScanSearch} title="If something doesn’t work">
            <Steps>
              <Step>
                <b>Transcription fails?</b> The free on-device model needs to download once (~40 MB)
                — retry on a stable connection, or switch to a cloud provider with an API key.
              </Step>
              <Step>
                <b>“Unknown provider”</b> means the selected STT/TTS provider has no API key — open
                Transcription / Provider settings and add it, or pick the free on-device option.
              </Step>
              <Step>
                <b>Exotic containers</b> (MKV with AC3…) may not decode in the browser — remux to
                MP4/WebM first.
              </Step>
            </Steps>
          </Section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
