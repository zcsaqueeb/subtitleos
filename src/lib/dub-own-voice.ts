// Reusable live microphone recorder for the dubbing studio.
//
// Wraps MediaRecorder + AnalyserNode so both the per-character voice-sample
// recorder and the per-line own-voice recorder share one implementation:
// permission handling, live input level, elapsed timer and a WAV-safe Blob.

export type MicRecorderHandle = {
  start: () => Promise<void>;
  /** Stops and returns the recorded take (null when nothing was captured). */
  stop: () => Promise<{ blob: Blob; durationMs: number } | null>;
  /** Stops and throws away the take. */
  cancel: () => void;
};

export type MicRecorderOptions = {
  /** Called ~10x per second with the current input RMS (0..1). */
  onLevel?: (level: number) => void;
  /** Called every 200 ms with the elapsed recording time. */
  onElapsed?: (ms: number) => void;
  mimeType?: string;
};

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t));
}

/**
 * Create a handle that records the microphone. `start()` requests the mic,
 * wires up the level meter and begins capture; `stop()` finalizes and closes
 * all tracks. Never leaves dangling streams behind, even on errors.
 */
export function createMicRecorder(opts: MicRecorderOptions = {}): MicRecorderHandle {
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let ctx: AudioContext | null = null;
  let analyzer: AnalyserNode | null = null;
  let meterRaf: number | null = null;
  let elapsedTimer: number | null = null;
  let startedAt = 0;
  let chunks: BlobPart[] = [];
  let stopping = false;

  function teardown() {
    if (meterRaf != null) cancelAnimationFrame(meterRaf);
    if (elapsedTimer != null) clearInterval(elapsedTimer);
    meterRaf = null;
    elapsedTimer = null;
    analyzer = null;
    if (ctx) {
      void ctx.close().catch(() => {});
      ctx = null;
    }
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    recorder = null;
  }

  function meter() {
    if (!analyzer || !opts.onLevel) return;
    const buf = new Float32Array(analyzer.fftSize);
    analyzer.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    opts.onLevel(Math.min(1, rms * 4));
    meterRaf = requestAnimationFrame(meter);
  }

  return {
    async start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          "This browser cannot record audio. Use a Chromium/Firefox browser over HTTPS.",
        );
      }
      if (typeof MediaRecorder === "undefined") {
        throw new Error("MediaRecorder is unavailable in this browser.");
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      chunks = [];
      const mimeType = opts.mimeType ?? pickMimeType();
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.start(250);
      startedAt = Date.now();

      try {
        ctx = new (
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        )();
        const source = ctx.createMediaStreamSource(stream);
        analyzer = ctx.createAnalyser();
        analyzer.fftSize = 1024;
        source.connect(analyzer);
        meter();
      } catch {
        /* level metering is optional */
      }
      if (opts.onElapsed) {
        elapsedTimer = window.setInterval(() => {
          opts.onElapsed!(Date.now() - startedAt);
        }, 200);
      }
    },

    stop() {
      if (stopping) return Promise.resolve(null);
      stopping = true;
      const rec = recorder;
      const captured = chunks;
      const durationMs = Date.now() - startedAt;
      return new Promise<{ blob: Blob; durationMs: number } | null>((resolve) => {
        if (!rec || rec.state === "inactive") {
          teardown();
          stopping = false;
          resolve(null);
          return;
        }
        rec.onstop = () => {
          teardown();
          stopping = false;
          const type = rec.mimeType || "audio/webm";
          const blob = new Blob(captured, { type });
          resolve(blob.size > 0 ? { blob, durationMs } : null);
        };
        try {
          rec.requestData?.();
          rec.stop();
        } catch {
          teardown();
          stopping = false;
          resolve(null);
        }
      });
    },

    cancel() {
      try {
        if (recorder && recorder.state !== "inactive") recorder.stop();
      } catch {
        /* already stopped */
      }
      teardown();
      stopping = false;
      chunks = [];
    },
  };
}

/** Simple countdown that ticks once per second; resolves after `seconds`. */
export function countdown(seconds: number, onTick?: (remaining: number) => void): Promise<void> {
  return new Promise((resolve) => {
    let remaining = seconds;
    onTick?.(remaining);
    if (remaining <= 0) {
      resolve();
      return;
    }
    const t = window.setInterval(() => {
      remaining -= 1;
      onTick?.(Math.max(0, remaining));
      if (remaining <= 0) {
        clearInterval(t);
        resolve();
      }
    }, 1000);
  });
}
