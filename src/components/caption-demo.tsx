import { useEffect, useRef, useState } from "react";
import { Pause, Play, Upload, Waves } from "lucide-react";
import { Button } from "@/components/ui/button";

const samples = [
  { name: "English", code: "en", line: "Every journey begins with a story." },
  { name: "Hindi", code: "hi", line: "हर सफ़र एक कहानी से शुरू होता है।" },
  { name: "Urdu", code: "ur", line: "ہر سفر ایک کہانی سے شروع ہوتا ہے۔" },
];

export function CaptionDemo() {
  const [sample, setSample] = useState(samples[0]);
  const [url, setUrl] = useState("");
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const engine = useRef<{ context: AudioContext; analyser: AnalyserNode } | null>(null);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  useEffect(
    () => () => {
      void engine.current?.context.close();
    },
    [],
  );
  useEffect(() => {
    if (!playing || !engine.current || !canvas.current) return;
    const analyser = engine.current.analyser;
    const surface = canvas.current;
    const ctx = surface.getContext("2d");
    if (!ctx) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const color = getComputedStyle(surface).color;
    let frame = 0;
    const draw = () => {
      analyser.getByteFrequencyData(data);
      ctx.clearRect(0, 0, surface.width, surface.height);
      ctx.fillStyle = color;
      for (let i = 0; i < 64; i++) {
        const h = Math.max(2, ((data[i] ?? 0) / 255) * 42);
        ctx.fillRect(i * 5, (48 - h) / 2, 2, h);
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const toggle = async () => {
    const element = audio.current;
    if (!element || !url) {
      input.current?.click();
      return;
    }
    if (!element.paused) {
      element.pause();
      return;
    }
    try {
      if (!engine.current) {
        const context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        context.createMediaElementSource(element).connect(analyser);
        analyser.connect(context.destination);
        engine.current = { context, analyser };
      }
      await engine.current.context.resume();
      await element.play();
      setError("");
    } catch {
      setError("This audio could not play. Choose another file.");
    }
  };
  return (
    <div className="caption-demo">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Example subtitle language" className="flex gap-1">
          {samples.map((item) => (
            <Button
              key={item.code}
              size="sm"
              variant="ghost"
              aria-pressed={sample?.code === item.code}
              onClick={() => setSample(item)}
              className={`home-film-button h-10 px-3 ${sample?.code === item.code ? "home-language-active" : ""}`}
            >
              {item.name}
            </Button>
          ))}
        </div>
        <span className="font-mono text-[10px] text-home-film-muted">
          SUBTITLE SAMPLE · 00:00:04
        </span>
      </div>
      <p
        dir={sample?.code === "ur" ? "rtl" : "ltr"}
        className="my-3 min-h-10 text-lg font-bold leading-relaxed"
      >
        {sample?.line}
      </p>
      <div className="flex items-center gap-3">
        <Button
          size="icon"
          variant="outline"
          className="home-film-button size-11 shrink-0"
          aria-label={
            playing ? "Pause sample audio" : url ? "Play sample audio" : "Choose sample audio"
          }
          onClick={toggle}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <div className="min-w-0 flex-1 text-studio-cyan">
          {playing ? (
            <canvas ref={canvas} width={320} height={48} className="h-12 w-full" />
          ) : (
            <div className="flex h-12 items-center gap-2">
              <Waves className="size-6 shrink-0" />
              <span className="text-xs text-home-film-muted">
                {url ? "Audio ready" : "Preview your audio"}
              </span>
            </div>
          )}
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="home-film-button size-11 shrink-0"
          aria-label="Choose sample audio"
          onClick={() => input.current?.click()}
        >
          <Upload />
        </Button>
      </div>
      <input
        ref={input}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            audio.current?.pause();
            setPlaying(false);
            setUrl(URL.createObjectURL(file));
          }
        }}
      />
      <audio
        ref={audio}
        src={url || undefined}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-home-coral">
          {error}
        </p>
      )}
    </div>
  );
}
