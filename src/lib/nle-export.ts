import type { FFmpeg } from "@ffmpeg/ffmpeg";
import {
  clipLength,
  exportColorFilters,
  outputDimensions,
  projectLength,
  type EditProject,
  type MediaAsset,
} from "./nle-model";
import { overlayPng } from "./nle-canvas";

export type ExportSettings = { format: "mp4" | "webm" | "gif"; height: number; crf: number };
export type ExportUpdate = { progress: number; stage: string };

function tempo(speed: number) {
  const values: string[] = [];
  let s = speed;
  while (s > 2) {
    values.push("atempo=2");
    s /= 2;
  }
  while (s < 0.5) {
    values.push("atempo=0.5");
    s *= 2;
  }
  values.push(`atempo=${s.toFixed(5)}`);
  return values.join(",");
}

// Browser-only, imported when Export is pressed. All clips are normalized before concatenation.
export async function exportEdit(
  project: EditProject,
  assets: MediaAsset[],
  settings: ExportSettings,
  signal: AbortSignal,
  update: (state: ExportUpdate) => void,
  onEncoder: (ff: FFmpeg) => void,
): Promise<Blob> {
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  const { fetchFile } = await import("@ffmpeg/util");
  const { initializeEncoder, runEncoder } = await import("./browser-encoder");
  const ff = new FFmpeg();
  onEncoder(ff);
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const length = projectLength(project);
  if (!length || !project.clips.length) throw new Error("Add a video clip before exporting.");
  const first = assetMap.get(project.clips[0]?.assetId ?? "");
  const dims = outputDimensions(
    project.ratio,
    first,
    settings.format === "gif" ? 480 : settings.height || first?.height || 720,
  );
  let progressStart = 0,
    progressSpan = 0,
    label = "";
  const logs: string[] = [];
  ff.on("log", ({ message }) => {
    logs.push(message);
    if (logs.length > 120) logs.shift();
  });
  ff.on("progress", ({ progress }) =>
    update({
      progress: Math.min(
        99,
        Math.round(progressStart + Math.max(0, Math.min(1, progress)) * progressSpan),
      ),
      stage: label,
    }),
  );
  const stop = () => ff.terminate();
  signal.addEventListener("abort", stop, { once: true });
  const check = () => {
    if (signal.aborted) throw new Error("Export cancelled.");
  };
  try {
    update({ progress: 0, stage: "Loading the local video engine…" });
    await initializeEncoder(ff, signal);
    check();
    const written = new Map<string, string>();
    for (const [index, asset] of assets.entries()) {
      if (!project.clips.some((c) => c.assetId === asset.id) && project.music?.assetId !== asset.id)
        continue;
      const ext =
        asset.file.name.match(/\.[a-z0-9]+$/i)?.[0] ?? (asset.kind === "audio" ? ".wav" : ".mp4");
      const name = `source${index}${ext}`;
      update({ progress: 1, stage: `Reading ${asset.file.name}…` });
      await ff.writeFile(name, await fetchFile(asset.file));
      written.set(asset.id, name);
      check();
    }
    const concat: string[] = [];
    for (const [index, clip] of project.clips.entries()) {
      check();
      const source = written.get(clip.assetId),
        asset = assetMap.get(clip.assetId);
      if (!source || !asset) throw new Error("A video clip is missing. Import its media again.");
      const crop = clip.crop;
      const w = Math.max(2, Math.floor((asset.width * crop.w) / 200) * 2),
        h = Math.max(2, Math.floor((asset.height * crop.h) / 200) * 2);
      const x = Math.max(
        0,
        Math.min(asset.width - w, Math.floor((asset.width * crop.x) / 200) * 2),
      );
      const y = Math.max(
        0,
        Math.min(asset.height - h, Math.floor((asset.height * crop.y) / 200) * 2),
      );
      const filters = [`crop=${w}:${h}:${x}:${y}`, `setpts=(PTS-STARTPTS)/${clip.speed}`];
      if (clip.rotate === 90) filters.push("transpose=1");
      if (clip.rotate === 180) filters.push("hflip", "vflip");
      if (clip.rotate === 270) filters.push("transpose=2");
      if (clip.flip) filters.push("hflip");
      filters.push(
        ...exportColorFilters(clip.color),
        `scale=${dims.width}:${dims.height}:force_original_aspect_ratio=decrease`,
        `pad=${dims.width}:${dims.height}:(ow-iw)/2:(oh-ih)/2:color=black`,
        "setsar=1",
        `fps=${project.fps}`,
        "format=yuv420p",
      );
      const dur = clipLength(clip),
        output = `part${index}.mp4`;
      const input = [
        "-ss",
        String(clip.in),
        "-t",
        String(clip.out - clip.in),
        "-i",
        source,
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=48000:cl=stereo",
      ];
      const video = `[0:v]${filters.join(",")}[v]`;
      const silent = `[1:a]atrim=duration=${dur},asetpts=PTS-STARTPTS[a]`;
      const audio = `[0:a]asetpts=PTS-STARTPTS,${tempo(clip.speed)},volume=${clip.volume / 100},aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=duration=${dur}[a]`;
      const args = (useSilent: boolean) => [
        ...input,
        "-filter_complex",
        `${video};${useSilent ? silent : audio}`,
        "-map",
        "[v]",
        "-map",
        "[a]",
        "-t",
        String(dur),
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        String(Math.max(16, settings.crf - 3)),
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-y",
        output,
      ];
      label = `Rendering clip ${index + 1} of ${project.clips.length}…`;
      progressStart = 3 + (index / project.clips.length) * 62;
      progressSpan = 62 / project.clips.length;
      update({ progress: Math.round(progressStart), stage: label });
      logs.length = 0;
      try {
        await runEncoder(ff, args(clip.muted || clip.volume === 0));
      } catch (error) {
        check();
        if (
          clip.muted ||
          !/matches no streams|matches no stream|does not contain any stream|Stream specifier.*:a/i.test(
            logs.join("\n"),
          )
        )
          throw error;
        await runEncoder(ff, args(true));
      }
      concat.push(`file '${output}'`);
    }
    check();
    update({ progress: 66, stage: "Joining your timeline…" });
    await ff.writeFile("timeline.txt", new TextEncoder().encode(concat.join("\n")));
    progressSpan = 0;
    await runEncoder(ff, [
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      "timeline.txt",
      "-c",
      "copy",
      "-y",
      "joined.mp4",
    ]);
    const inputs = ["-i", "joined.mp4"];
    const graph: string[] = [];
    let videoLabel = "0:v",
      nextInput = 1;
    for (const [index, layer] of project.overlays.entries()) {
      if (layer.kind === "title" && !layer.text.trim()) continue;
      if (layer.end <= layer.start || layer.start >= length) continue;
      check();
      const png = await overlayPng(
        layer,
        dims.width,
        dims.height,
        layer.kind === "image" ? assetMap.get(layer.assetId)?.url : undefined,
      );
      const name = `layer${index}.png`;
      await ff.writeFile(name, png);
      inputs.push("-loop", "1", "-i", name);
      let overlayLabel = `${nextInput}:v`;
      const fade = Math.min(0.3, (layer.end - layer.start) / 2);
      if (layer.kind === "title" && layer.motion !== "none") {
        graph.push(
          `[${nextInput}:v]format=rgba,fade=t=in:st=${layer.start}:d=${fade}:alpha=1,fade=t=out:st=${layer.end - fade}:d=${fade}:alpha=1[ol${index}]`,
        );
        overlayLabel = `ol${index}`;
      }
      const rise =
        layer.kind === "title" && layer.motion === "rise"
          ? `${dims.height * 0.04}*max(0\\,1-(t-${layer.start})/0.3)`
          : "0";
      graph.push(
        `[${videoLabel}][${overlayLabel}]overlay=x=0:y='${rise}':enable='gte(t,${layer.start})*lt(t,${layer.end})'[v${index}]`,
      );
      videoLabel = `v${index}`;
      nextInput++;
    }
    const finalFilters: string[] = [];
    // Burn the caption track with libass (same proven pipeline as the Burn page).
    if (project.captions?.cues.length && settings.format !== "gif") {
      const { buildAssFromCues } = await import("./ass-builder");
      const { loadDefaultSubtitleFont } = await import("./subtitle-font");
      const style = project.captions.style;
      const ass = buildAssFromCues(
        project.captions.cues,
        {
          fontName: style.fontName,
          fontSize: Math.round((style.fontSize / 100) * dims.height),
          primary: style.color,
          outline: style.outlineColor,
          outlineWidth: style.outlineWidth,
          shadow: 1,
          bold: true,
          align: style.align,
          marginL: 60,
          marginR: 60,
          marginV: Math.round((style.marginV / 100) * dims.height),
          boxOpacity: style.background ? 0.75 : 0,
        },
        dims.width,
        dims.height,
      );
      await ff.writeFile("subs.ass", new TextEncoder().encode(ass));
      try {
        await ff.createDir("/fonts");
      } catch {
        /* exists */
      }
      update({ progress: Math.max(progressStart, 4), stage: "Preparing caption font…" });
      await ff.writeFile("/fonts/default.ttf", await loadDefaultSubtitleFont(signal));
      finalFilters.push("ass=subs.ass:fontsdir=/fonts");
    }
    if (project.fadeIn) finalFilters.push(`fade=t=in:st=0:d=${Math.min(length, project.fadeIn)}`);
    if (project.fadeOut)
      finalFilters.push(
        `fade=t=out:st=${Math.max(0, length - project.fadeOut)}:d=${Math.min(length, project.fadeOut)}`,
      );
    if (settings.format === "gif") finalFilters.push("fps=12");
    graph.push(`[${videoLabel}]${finalFilters.join(",") || "null"}[v]`);
    let audioLabel = "0:a";
    if (project.music && settings.format !== "gif") {
      const music = project.music,
        name = written.get(music.assetId);
      if (!name) throw new Error("The music file is missing.");
      inputs.push("-ss", String(music.in), "-t", String(music.out - music.in), "-i", name);
      const musicDur = Math.min(music.out - music.in, Math.max(0, length - music.start));
      const af = ["asetpts=PTS-STARTPTS", `volume=${music.volume / 100}`];
      if (music.fadeIn) af.push(`afade=t=in:st=0:d=${Math.min(musicDur, music.fadeIn)}`);
      if (music.fadeOut)
        af.push(
          `afade=t=out:st=${Math.max(0, musicDur - music.fadeOut)}:d=${Math.min(musicDur, music.fadeOut)}`,
        );
      af.push(`adelay=${Math.round(music.start * 1000)}:all=1`);
      graph.push(
        `[${nextInput}:a]${af.join(",")}[music]`,
        "[0:a][music]amix=inputs=2:duration=first:normalize=0[mix]",
      );
      audioLabel = "mix";
    }
    if (settings.format !== "gif") {
      const fades: string[] = [];
      if (project.fadeIn) fades.push(`afade=t=in:st=0:d=${Math.min(length, project.fadeIn)}`);
      if (project.fadeOut)
        fades.push(
          `afade=t=out:st=${Math.max(0, length - project.fadeOut)}:d=${Math.min(length, project.fadeOut)}`,
        );
      graph.push(`[${audioLabel}]${fades.join(",") || "anull"}[a]`);
    }
    const output = `output.${settings.format}`;
    const args = [...inputs, "-filter_complex", graph.join(";"), "-map", "[v]"];
    if (settings.format !== "gif") args.push("-map", "[a]");
    if (settings.format === "mp4")
      args.push(
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        String(settings.crf),
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
      );
    if (settings.format === "webm")
      args.push(
        "-c:v",
        "libvpx-vp9",
        "-b:v",
        "0",
        "-crf",
        String(settings.crf),
        "-c:a",
        "libopus",
        "-b:a",
        "128k",
      );
    if (settings.format === "gif") args.push("-loop", "0");
    args.push("-t", String(length), "-y", output);
    label = "Finishing titles, sound and color…";
    progressStart = 68;
    progressSpan = 31;
    update({ progress: 68, stage: label });
    await runEncoder(ff, args);
    check();
    const data = await ff.readFile(output);
    if (typeof data === "string" || !data.byteLength)
      throw new Error("The encoder produced an empty file.");
    update({ progress: 100, stage: "Export ready" });
    return new Blob([data as unknown as BlobPart], {
      type: settings.format === "gif" ? "image/gif" : `video/${settings.format}`,
    });
  } finally {
    signal.removeEventListener("abort", stop);
    ff.terminate();
  }
}
