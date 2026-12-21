import { createFileRoute, Link } from "@tanstack/react-router";
import { MarketingPage } from "@/components/marketing-page";

const URL = "https://subtitleos.lovable.app/docs";

export const Route = createFileRoute("/docs")({
  head: () => ({
    meta: [
      { title: "Docs — SubtitleOS guides for every tool" },
      {
        name: "description",
        content:
          "Step-by-step guides for translating, transcribing, dubbing, burning and editing subtitles with SubtitleOS — free, no sign-in.",
      },
      { property: "og:title", content: "Docs — SubtitleOS guides for every tool" },
      {
        property: "og:description",
        content:
          "Guides for translation, transcription, movie dubbing, burn-in and the video editor.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: URL },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: URL }],
  }),
  component: DocsPage,
});

const TOC = [
  ["quick-start", "Quick start"],
  ["translate", "Translate"],
  ["batch", "Batch & ZIP"],
  ["transcribe", "Transcribe"],
  ["dubbing", "Movie dubbing"],
  ["burn", "Burn subtitles"],
  ["editor", "Video editor"],
  ["keys", "Your own keys"],
  ["formats", "Formats"],
  ["faq", "FAQ"],
] as const;

function DocsPage() {
  return (
    <MarketingPage
      eyebrow="Docs"
      title={
        <>
          Everything you need, <em className="comic-highlight">in one place</em>.
        </>
      }
      lede="Short, practical guides for every SubtitleOS tool. Everything is free and works without an account."
    >
      <nav
        aria-label="On this page"
        className="not-prose rounded-2xl border border-border bg-card/50 p-4"
      >
        <p className="mb-2 text-xs uppercase tracking-[0.18em] text-muted-foreground">
          On this page
        </p>
        <div className="flex flex-wrap gap-2">
          {TOC.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              className="rounded-full border border-border px-3 py-1.5 text-sm !text-foreground !no-underline hover:bg-accent"
            >
              {label}
            </a>
          ))}
        </div>
      </nav>

      <h2 id="quick-start">Quick start</h2>
      <ul>
        <li>
          Open the <Link to="/app">translator</Link> — no sign-in needed.
        </li>
        <li>Drop in a subtitle file or paste cues.</li>
        <li>
          Leave source on <strong>Auto</strong>, pick a target language, press{" "}
          <strong>Translate</strong>.
        </li>
        <li>Download in the same format — timing stays frame-accurate.</li>
      </ul>

      <h2 id="translate">Translate</h2>
      <p>
        Choose a provider: <strong>GTX (Free)</strong> is the default, with Edge and MyMemory as
        automatic fallbacks if one fails. The public DeepLX endpoint now requires a free personal
        key — create one at{" "}
        <a href="https://connect.linux.do" target="_blank" rel="noreferrer">
          connect.linux.do
        </a>{" "}
        (the "DeepLX Api Key" string) and paste it in Provider settings, or point DeepLX at your own
        self-hosted instance. Presets save your favourite language pairs and options. Scene-aware
        mode keeps names and tone consistent, and translation memory reuses lines you've already
        fixed.
      </p>
      <p>
        Optional polishing cleans up line length, reading speed and punctuation after translating.
      </p>

      <h2 id="batch">Batch & ZIP</h2>
      <p>
        In <Link to="/batch">Batch</Link>, add many files or ZIP archives at once and translate them
        into several languages. Results download as one ZIP per language.
      </p>

      <h2 id="transcribe">Transcribe</h2>
      <p>
        <Link to="/transcribe">Transcribe</Link> turns a video or audio file into timed subtitles.
        It needs your own AI key or a self-hosted endpoint, added in the page settings.
      </p>

      <h2 id="dubbing">Dubbing studio</h2>
      <p>
        Every dubbing tool has a built-in <strong>“How it works”</strong> guide — open it from the
        page header (or the <strong>?</strong> button in the Movie Dubbing toolbar) for the full
        step-by-step walkthrough of all features.
      </p>
      <h3>Movie Dubbing — record your own voice live (ADR)</h3>
      <ul>
        <li>
          Open <Link to="/dub/movie">Movie Dubbing</Link> and import a movie (up to 3 GB, stays on
          your device).
        </li>
        <li>
          Load dialogue by importing SRT/VTT, pasting a script (<code>NARRATOR: line…</code>) or
          auto-transcribing the audio — then cast characters and assign lines.
        </li>
        <li>
          Record in three modes — dialogue-by-dialogue, continuous, or loop recording — with
          countdown, live level meter, monitoring and multi-take management.
        </li>
        <li>
          Accept the best take, nudge it or auto-align it to the dialogue, edit the multitrack
          timeline (music, SFX, fades), polish with the mixer and voice presets, then export the
          dubbed movie (MP4/WebM, 480p–4K, burn-in subtitles or a separate dub audio file).
        </li>
        <li>
          Shortcuts: <kbd>Space</kbd> plays, <kbd>R</kbd> records, <kbd>?</kbd> lists them all.
        </li>
      </ul>
      <h3>AI Dubbing — Quick Dub + Multi-Character Studio</h3>
      <ul>
        <li>
          Open <Link to="/dub">AI Dubbing</Link>: one page with both automatic modes.
        </li>
        <li>
          <strong>Quick Dub</strong> — drop a video or audio file and pick a voice. The dub is
          <strong> timed</strong>: every transcribed cue is translated line-by-line, voiced
          separately and placed back at its original timestamp. Export dubbed audio (WAV/MP3), the
          transcript TXT, or the finished video with the original audio mixed underneath.
        </li>
        <li>
          <strong>Multi-Character Studio</strong> — create a project from a video (speakers are
          detected automatically) or a script, cast a different AI voice per character, render and
          review every line, translate the project, and export a lip-synced final video or the dub
          track as WAV.
        </li>
        <li>
          Transcription uses the free on-device Whisper by default; add your own API key (OpenAI,
          Groq, Deepgram…) in Transcription settings for faster, higher-quality results.
        </li>
      </ul>

      <h2 id="burn">Burn subtitles</h2>
      <p>
        <Link to="/burn">Burn</Link> writes subtitles permanently into the video. Upload a font,
        pick a style and track, adjust timing offset, and export — all in your browser, so short
        clips work best on phones.
      </p>

      <h2 id="editor">Video editor</h2>
      <p>
        The <Link to="/editor">editor</Link> trims frame-by-frame, crops to 16:9, 9:16, 1:1 and
        more, adds text and overlays, and exports MP4, WebM or GIF. Undo and redo with Ctrl+Z /
        Ctrl+Y.
      </p>

      <h2 id="keys">Your own keys</h2>
      <p>
        Add ElevenLabs (voice cloning) or Sync.so (lip-sync) keys in{" "}
        <Link to="/connectors">Connectors</Link>. Keys stay in your browser only and are sent just
        with your own requests.
      </p>

      <h2 id="formats">Supported formats</h2>
      <ul>
        <li>
          <code>.srt</code>, <code>.vtt</code>, <code>.sbv</code> — timing preserved.
        </li>
        <li>
          <code>.ass</code> / <code>.ssa</code> — styling preserved.
        </li>
        <li>
          <code>.txt</code> — one cue per line.
        </li>
        <li>
          <code>.zip</code> archives in Batch.
        </li>
      </ul>

      <h2 id="faq">FAQ</h2>
      <h3>Is it really free?</h3>
      <p>Yes — every feature, no limits, no account.</p>
      <h3>Where are my files stored?</h3>
      <p>
        Video editing, burn-in and recording run in your browser. Text is only sent to the
        translation provider you choose.
      </p>
      <h3>Is there an app?</h3>
      <p>Yes — Android and Windows versions, or add the website to your home screen.</p>
    </MarketingPage>
  );
}
