// SubtitleOS Movie Dubbing Studio — live playback engine.
//
// The <video> element is the master clock. A Web Audio graph routes:
//   original movie audio -> original track gain/pan  (via MediaElementSource)
//   take/asset clips     -> per-track gain/pan       (scheduled sources)
//   ...                  -> master EQ -> compressor -> master gain -> out
//
// Clip scheduling follows the video playhead (lookahead ~0.3 s). Pauses,
// seeks and playback-rate changes stop + reschedule cleanly. Recording taps
// the microphone through the same FX chain used for playback, so takes sound
// identical live and in the final mix.

import type {
  StudioClip,
  StudioMixerSettings,
  StudioTrack,
  StudioVoiceFx,
} from "./dub-studio-model";
import { buildStudioFx } from "./dub-studio-audio";

const LOOKAHEAD_SEC = 0.3;

export type EngineTrackState = Pick<StudioTrack, "id" | "volume" | "pan" | "muted" | "solo">;

export type EngineClipSource =
  { kind: "take"; clip: StudioClip; fx: StudioVoiceFx } | { kind: "asset"; clip: StudioClip };

export type RecordingResult = { blob: Blob; mime: string; durationMs: number };

export type RecordingStartOptions = {
  deviceId?: string;
  fx: StudioVoiceFx;
  monitor: boolean;
  cleanMic: boolean;
  gateDb?: number;
  onLevel?: (level: number) => void;
  onError?: (message: string) => void;
};

type ActiveSource = {
  clipId: string;
  source: AudioBufferSourceNode;
  fxHead: AudioNode | null;
};

function pickRecorderMime(): string {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "audio/webm";
}

export class DubStudioEngine {
  private ctx: AudioContext | null = null;
  private video: HTMLVideoElement | null = null;
  private videoSource: MediaElementAudioSourceNode | null = null;
  private originalGain: GainNode | null = null;
  private originalPan: StereoPannerNode | null = null;
  private masterGain: GainNode | null = null;
  private eqLow: BiquadFilterNode | null = null;
  private eqMid: BiquadFilterNode | null = null;
  private eqHigh: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private trackNodes = new Map<string, { gain: GainNode; pan: StereoPannerNode }>();
  private activeSources: ActiveSource[] = [];
  private sources = new Map<string, AudioBuffer>();
  private clips: EngineClipSource[] = [];
  private audibleFn: (trackId: string) => boolean = () => true;
  private playing = false;
  private rate = 1;
  private raf: number | null = null;
  private lastVideoTime = 0;

  // Recording state
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private recorder: MediaRecorder | null = null;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private monitorGain: GainNode | null = null;
  private meterRaf: number | null = null;
  private analyser: AnalyserNode | null = null;
  private chunks: BlobPart[] = [];
  private recStartCtxTime = 0;
  recording = false;

  // ------------------------------------------------------------------
  // Context / graph setup
  // ------------------------------------------------------------------

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error("Web Audio is not available in this browser.");
      this.ctx = new Ctor();
      this.buildMaster();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  private buildMaster() {
    const ctx = this.ensureContext();
    this.eqLow = ctx.createBiquadFilter();
    this.eqLow.type = "lowshelf";
    this.eqLow.frequency.value = 200;
    this.eqMid = ctx.createBiquadFilter();
    this.eqMid.type = "peaking";
    this.eqMid.frequency.value = 1500;
    this.eqMid.Q.value = 0.9;
    this.eqHigh = ctx.createBiquadFilter();
    this.eqHigh.type = "highshelf";
    this.eqHigh.frequency.value = 5000;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -24;
    this.compressor.ratio.value = 3;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.2;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 1;

    this.eqLow.connect(this.eqMid);
    this.eqMid.connect(this.eqHigh);
    this.eqHigh.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);
  }

  /** Apply mixer settings (EQ / compressor / master volume). */
  setMixer(mixer: StudioMixerSettings) {
    const ctx = this.ensureContext();
    if (this.eqLow) this.eqLow.gain.value = mixer.eqLowDb;
    if (this.eqMid) this.eqMid.gain.value = mixer.eqMidDb;
    if (this.eqHigh) this.eqHigh.gain.value = mixer.eqHighDb;
    if (this.compressor) {
      this.compressor.threshold.value = mixer.compressorThresholdDb;
      this.compressor.ratio.value = mixer.compressorRatio;
    }
    if (this.masterGain)
      this.masterGain.gain.setTargetAtTime(mixer.masterVolume, ctx.currentTime, 0.02);
  }

  /** Replace/refresh the track set (volume, pan, mute/solo). */
  syncTracks(tracks: EngineTrackState[], audible: (trackId: string) => boolean) {
    const ctx = this.ensureContext();
    this.audibleFn = audible;
    const seen = new Set<string>();
    for (const track of tracks) {
      seen.add(track.id);
      let nodes = this.trackNodes.get(track.id);
      if (!nodes) {
        const gain = ctx.createGain();
        const pan = ctx.createStereoPanner();
        gain.connect(pan);
        pan.connect(this.eqLow!);
        nodes = { gain, pan };
        this.trackNodes.set(track.id, nodes);
      }
      const effective = audible(track.id) ? track.volume : 0;
      nodes.gain.gain.setTargetAtTime(effective, ctx.currentTime, 0.02);
      nodes.pan.pan.setTargetAtTime(track.pan, ctx.currentTime, 0.02);
    }
    for (const [id, nodes] of this.trackNodes) {
      if (!seen.has(id)) {
        nodes.gain.disconnect();
        nodes.pan.disconnect();
        this.trackNodes.delete(id);
      }
    }
  }

  /** Set the live original-audio volume (movie's own audio).
   *  Ignored while detached — detach silences the movie track and nothing
   *  except attachVideo() may restore it. */
  setOriginalVolume(volume: number) {
    if (!this.video) return;
    const ctx = this.ensureContext();
    if (this.originalGain) {
      this.originalGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.03);
    }
  }

  // ------------------------------------------------------------------
  // Video attachment + clock sync
  // ------------------------------------------------------------------

  attachVideo(video: HTMLVideoElement | null, originalVolume: number) {
    // Same element again (source URL changed, effect re-ran): keep the
    // existing MediaElementSource binding. createMediaElementSource can be
    // called only ONCE per element — a second call throws, and worse,
    // disconnecting a bound source node freezes the element's playback
    // clock in Chromium (video stuck at the current time, paused=false).
    if (video && this.video === video && this.videoSource && this.originalGain) {
      const ctx = this.ensureContext();
      this.originalGain.gain.setTargetAtTime(originalVolume, ctx.currentTime, 0.01);
      this.registerVideoListeners(video, ctx);
      return;
    }
    this.detachVideo();
    if (!video) return;
    const ctx = this.ensureContext();
    this.video = video;
    try {
      this.videoSource = ctx.createMediaElementSource(video);
      this.originalGain = ctx.createGain();
      this.originalGain.gain.value = originalVolume;
      this.originalPan = ctx.createStereoPanner();
      this.videoSource.connect(this.originalGain);
      this.originalGain.connect(this.originalPan);
      this.originalPan.connect(this.eqLow!);
    } catch {
      // Element already bound once (React strict-mode remount) or routing
      // unavailable — fall back to the element's own audio path.
      this.videoSource = null;
      this.originalGain = null;
    }
    this.registerVideoListeners(video, ctx);
  }

  private registerVideoListeners(video: HTMLVideoElement, ctx: AudioContext) {
    // Listeners may be registered repeatedly (re-attach of the same element)
    // — remove any previous set first.
    for (const fn of this.detachFns) fn();
    this.detachFns = [];
    const onPlay = () => {
      this.playing = true;
      void ctx.resume().catch(() => undefined);
      this.scheduleFrom(video.currentTime);
      this.startLoop();
    };
    const onPause = () => {
      this.playing = false;
      this.stopSources();
    };
    const onSeeked = () => {
      this.stopSources();
      if (this.playing) this.scheduleFrom(video.currentTime);
    };
    const onRate = () => {
      this.rate = video.playbackRate || 1;
      this.stopSources();
      if (this.playing) this.scheduleFrom(video.currentTime);
    };
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("ratechange", onRate);
    this.rate = video.playbackRate || 1;
    this.detachFns = [
      () => video.removeEventListener("play", onPlay),
      () => video.removeEventListener("pause", onPause),
      () => video.removeEventListener("seeked", onSeeked),
      () => video.removeEventListener("ratechange", onRate),
    ];
  }

  private detachFns: Array<() => void> = [];

  private detachVideo() {
    this.stopLoop();
    this.stopSources();
    for (const fn of this.detachFns) fn();
    this.detachFns = [];
    this.video = null;
    this.playing = false;
    // IMPORTANT: never disconnect `videoSource`. The binding between an
    // element and its MediaElementAudioSourceNode is permanent for the
    // element's lifetime, a second createMediaElementSource call throws, and
    // a disconnected bound node freezes the element's playback clock in
    // Chromium. Silence the movie audio in the mix instead — a later
    // attachVideo() of the same element restores the gain.
    if (this.originalGain && this.ctx) {
      this.originalGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01);
    }
  }

  /** Update the schedulable clip list and buffer cache. */
  updateProject(clips: EngineClipSource[], buffers: Map<string, AudioBuffer>) {
    this.clips = clips;
    this.sources = buffers;
    this.stopSources();
    if (this.playing && this.video) this.scheduleFrom(this.video.currentTime);
  }

  private bufferFor(clip: EngineClipSource): AudioBuffer | undefined {
    const key = clip.kind === "take" ? `take:${clip.clip.sourceId}` : `asset:${clip.clip.sourceId}`;
    return this.sources.get(key);
  }

  private scheduleFrom(videoTimeSec: number) {
    if (!this.playing || !this.ctx) return;
    const ctx = this.ctx;
    const nowVideo = videoTimeSec;
    for (const entry of this.clips) {
      if (entry.clip.muted) continue;
      if (!this.audibleFn(entry.clip.trackId)) continue;
      if (this.activeSources.some((a) => a.clipId === entry.clip.id)) continue;
      const buffer = this.bufferFor(entry);
      if (!buffer) continue;
      const clipStart = entry.clip.startMs / 1000;
      const clipDur = Math.max(0.02, entry.clip.durationMs / 1000);
      const clipEnd = clipStart + clipDur;
      if (clipEnd <= nowVideo + 0.02) continue; // already passed
      if (clipStart > nowVideo + LOOKAHEAD_SEC * this.rate + 0.05) continue; // too far ahead

      const trimInSec = Math.max(0, entry.clip.trimInMs / 1000);
      let when = ctx.currentTime + Math.max(0, (clipStart - nowVideo) / this.rate);
      let offsetIntoBuffer = trimInSec;
      let duration = clipDur;
      if (clipStart < nowVideo) {
        const into = (nowVideo - clipStart) * this.rate;
        offsetIntoBuffer = trimInSec + into;
        duration = clipDur - into;
        when = ctx.currentTime;
      }
      if (duration <= 0.02) continue;
      const available = Math.max(0, buffer.duration - offsetIntoBuffer);
      if (available <= 0.02) continue;
      duration = Math.min(duration, available);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      // Fades via gain automation on a dedicated node; chain:
      // source -> [fx] -> clipGain(fades) -> track gain.
      const clipGain = ctx.createGain();
      const fi = Math.max(0, Math.min(entry.clip.fadeInMs, entry.clip.durationMs)) / 1000;
      const fo = Math.max(0, Math.min(entry.clip.fadeOutMs, entry.clip.durationMs)) / 1000;
      const gainValue = Math.max(0.0001, entry.clip.gain);
      clipGain.gain.setValueAtTime(fi > 0 ? 0.0001 : gainValue, when);
      if (fi > 0) {
        clipGain.gain.exponentialRampToValueAtTime(gainValue, when + fi);
      }
      if (fo > 0 && duration > fo) {
        clipGain.gain.setValueAtTime(gainValue, when + duration - fo);
        clipGain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
      }
      let fxHead: AudioNode | null = null;
      if (entry.kind === "take" && entry.fx !== "natural") {
        fxHead = buildStudioFx(ctx, entry.fx);
        source.connect(fxHead);
        fxHead.connect(clipGain);
      } else {
        source.connect(clipGain);
      }
      clipGain.connect(this.trackNodes.get(entry.clip.trackId)?.gain ?? this.masterGain!);
      try {
        source.start(when, offsetIntoBuffer, duration);
        source.onended = () => {
          this.activeSources = this.activeSources.filter((a) => a.source !== source);
          try {
            source.disconnect();
            clipGain.disconnect();
            fxHead?.disconnect();
          } catch {
            /* ignore */
          }
        };
        this.activeSources.push({ clipId: entry.clip.id, source, fxHead });
      } catch {
        try {
          source.disconnect();
          fxHead?.disconnect();
          clipGain.disconnect();
        } catch {
          /* ignore */
        }
      }
    }
    // Prune sources whose window fully passed.
    const t = this.video?.currentTime ?? nowVideo;
    for (const active of [...this.activeSources]) {
      const entry = this.clips.find((c) => c.clip.id === active.clipId);
      if (!entry) continue;
      const end = (entry.clip.startMs + entry.clip.durationMs) / 1000;
      if (t > end + 0.15) {
        try {
          active.source.stop();
        } catch {
          /* ignore */
        }
      }
    }
  }

  private startLoop() {
    if (this.raf != null) return;
    const tick = () => {
      if (!this.playing || !this.video) {
        this.raf = null;
        return;
      }
      const t = this.video.currentTime;
      if (Math.abs(t - this.lastVideoTime) > 1.2) {
        // Large jump (seek while playing): reschedule.
        this.stopSources();
        this.scheduleFrom(t);
      } else {
        this.scheduleFrom(t);
      }
      this.lastVideoTime = t;
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stopLoop() {
    if (this.raf != null) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  stopSources() {
    for (const active of this.activeSources) {
      try {
        active.source.onended = null;
        active.source.stop();
        active.source.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.activeSources = [];
  }

  // ------------------------------------------------------------------
  // Microphone recording
  // ------------------------------------------------------------------

  async startRecording(opts: RecordingStartOptions): Promise<void> {
    if (this.recording) throw new Error("A recording is already running.");
    const ctx = this.ensureContext();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access is not supported in this browser.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: opts.deviceId ? { exact: opts.deviceId } : undefined,
        echoCancellation: opts.cleanMic,
        noiseSuppression: opts.cleanMic,
        autoGainControl: opts.cleanMic,
      },
      video: false,
    });
    this.micStream = stream;
    this.micSource = ctx.createMediaStreamSource(stream);

    // Gate (optional) -> FX chain -> analyser + record destination + monitor.
    const fxHead = buildStudioFx(ctx, opts.fx);
    let head: AudioNode = this.micSource;
    if (opts.gateDb && opts.gateDb < -19) {
      const gate = ctx.createDynamicsCompressor();
      gate.threshold.value = opts.gateDb;
      gate.ratio.value = 20;
      gate.attack.value = 0.002;
      gate.release.value = 0.12;
      head.connect(gate);
      head = gate;
    }
    head.connect(fxHead);

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    fxHead.connect(this.analyser);

    this.recordDest = ctx.createMediaStreamDestination();
    fxHead.connect(this.recordDest);

    if (opts.monitor) {
      this.monitorGain = ctx.createGain();
      this.monitorGain.gain.value = 0.85;
      fxHead.connect(this.monitorGain);
      this.monitorGain.connect(ctx.destination);
    }

    const mime = pickRecorderMime();
    this.chunks = [];
    this.recorder = new MediaRecorder(this.recordDest.stream, { mimeType: mime });
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.start(250);
    this.recStartCtxTime = ctx.currentTime;
    this.recording = true;
    this.startMeter(opts.onLevel);
    opts.onError?.("");
  }

  private startMeter(onLevel?: (level: number) => void) {
    if (!this.analyser) return;
    const data = new Uint8Array(this.analyser.fftSize);
    const tick = () => {
      if (!this.analyser || !this.recording) return;
      this.analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (let i = 0; i < data.length; i += 4) {
        const v = Math.abs(data[i] - 128) / 128;
        if (v > peak) peak = v;
      }
      onLevel?.(peak);
      this.meterRaf = requestAnimationFrame(tick);
    };
    this.meterRaf = requestAnimationFrame(tick);
  }

  async stopRecording(): Promise<RecordingResult | null> {
    const recorder = this.recorder;
    if (!recorder || !this.recording) return null;
    const ctx = this.ensureContext();
    const elapsedMs = Math.max(0, (ctx.currentTime - this.recStartCtxTime) * 1000);
    this.recording = false;
    const done = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    try {
      recorder.stop();
    } catch {
      /* already stopped */
    }
    await done;
    this.teardownMic();
    if (!this.chunks.length) return null;
    const mime = recorder.mimeType || "audio/webm";
    const blob = new Blob(this.chunks, { type: mime });
    this.chunks = [];
    return { blob, mime, durationMs: Math.round(elapsedMs) };
  }

  private teardownMic() {
    if (this.meterRaf != null) cancelAnimationFrame(this.meterRaf);
    this.meterRaf = null;
    try {
      this.micStream?.getTracks().forEach((t) => t.stop());
    } catch {
      /* ignore */
    }
    try {
      this.micSource?.disconnect();
    } catch {
      /* ignore */
    }
    this.monitorGain?.disconnect();
    this.analyser?.disconnect();
    this.recordDest?.disconnect();
    this.micStream = null;
    this.micSource = null;
    this.monitorGain = null;
    this.analyser = null;
    this.recordDest = null;
    this.recorder = null;
  }

  // ------------------------------------------------------------------
  // Teardown
  // ------------------------------------------------------------------

  dispose() {
    this.detachVideo();
    this.teardownMic();
    for (const [, nodes] of this.trackNodes) {
      try {
        nodes.gain.disconnect();
        nodes.pan.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.trackNodes.clear();
    try {
      this.videoSource?.disconnect();
      this.originalGain?.disconnect();
      this.originalPan?.disconnect();
      this.compressor?.disconnect();
      this.eqHigh?.disconnect();
      this.eqMid?.disconnect();
      this.eqLow?.disconnect();
      this.masterGain?.disconnect();
    } catch {
      /* ignore */
    }
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
