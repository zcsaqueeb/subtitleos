import {
  overlayOpacity,
  previewFilter,
  type CaptionTrack,
  type Overlay,
  type VideoClip,
} from "./nle-model";
import type { TimedCue } from "./nle-model";

/** Active caption text at a timeline position (empty when none). */
export function activeCue(cues: TimedCue[], time: number): TimedCue | null {
  return cues.find((c) => time >= c.start && time < c.end) ?? null;
}

/** Wrap text for caption/tile rendering: word wrap, hard character wrap for CJK runs. */
function wrapDrawText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    const tokens = para.includes(" ") ? para.split(/ +/) : Array.from(para);
    let line = "";
    for (let token of tokens) {
      while (ctx.measureText(token).width > maxWidth && token.length > 1) {
        let fit = token.length;
        while (fit > 1 && ctx.measureText(line + token.slice(0, fit)).width > maxWidth) fit--;
        if (line) {
          lines.push(line);
          line = "";
        }
        lines.push(token.slice(0, fit));
        token = token.slice(fit);
        if (!token) break;
      }
      if (!token) continue;
      const candidate = line ? `${line} ${token}` : token;
      if (ctx.measureText(candidate).width <= maxWidth) line = candidate;
      else {
        if (line) lines.push(line);
        line = token;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Draw the caption track (bottom-centered by default) onto the preview canvas. */
export function drawCaptions(
  ctx: CanvasRenderingContext2D,
  track: CaptionTrack,
  time: number,
  width: number,
  height: number,
) {
  const cue = activeCue(track.cues, time);
  if (!cue) return;
  const style = track.style;
  const px = (style.fontSize / 100) * height;
  ctx.save();
  ctx.font = `700 ${px}px ${style.fontName}, Inter, "Noto Sans", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const maxWidth = width * 0.9;
  const lines = wrapDrawText(ctx, cue.text, maxWidth);
  const lineHeight = px * 1.25;
  const totalH = lines.length * lineHeight;
  const baseY =
    style.align >= 7
      ? (style.marginV / 100) * height + totalH / 2 // top
      : style.align >= 4
        ? height / 2 // middle
        : height - (style.marginV / 100) * height - totalH / 2; // bottom
  if (style.background) {
    ctx.fillStyle = "rgba(0,0,0,0.72)";
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    ctx.beginPath();
    ctx.roundRect(
      width / 2 - widest / 2 - px * 0.4,
      baseY - totalH / 2 - px * 0.2,
      widest + px * 0.8,
      totalH + px * 0.4,
      px * 0.14,
    );
    ctx.fill();
  }
  lines.forEach((line, i) => {
    const ly = baseY - totalH / 2 + lineHeight * (i + 0.5);
    if (style.outlineWidth > 0) {
      ctx.strokeStyle = style.outlineColor;
      ctx.lineWidth = Math.max(2, px * 0.07 * style.outlineWidth);
      ctx.strokeText(line, width / 2, ly, maxWidth);
    }
    ctx.fillStyle = style.color;
    ctx.fillText(line, width / 2, ly, maxWidth);
  });
  ctx.restore();
}

export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  layer: Overlay,
  width: number,
  height: number,
  image?: CanvasImageSource,
  time?: number,
) {
  ctx.save();
  ctx.globalAlpha =
    time === undefined
      ? layer.kind === "image"
        ? layer.opacity / 100
        : 1
      : overlayOpacity(layer, time);
  const x = (layer.x / 100) * width;
  let y = (layer.y / 100) * height;
  if (layer.kind === "title" && layer.motion === "rise" && time !== undefined)
    y += Math.max(0, 1 - (time - layer.start) / 0.3) * height * 0.04;
  if (layer.kind === "image" && image) {
    const natural = image as HTMLImageElement;
    const w = (layer.size / 100) * width;
    const h = (w * (natural.naturalHeight || height)) / (natural.naturalWidth || width);
    ctx.drawImage(image, x - w / 2, y - h / 2, w, h);
  } else if (layer.kind === "title") {
    const px = (layer.size / 100) * height;
    ctx.font = `700 ${px}px ${layer.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const lines = layer.text.split("\n");
    const lineWidth = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
    const maxWidth = width * 0.94;
    if (layer.background) {
      ctx.fillStyle = "rgba(0,0,0,0.72)";
      const bw = Math.min(lineWidth, maxWidth) + px * 0.8,
        bh = lines.length * px * 1.2 + px * 0.4;
      ctx.beginPath();
      ctx.roundRect(x - bw / 2, y - bh / 2, bw, bh, px * 0.12);
      ctx.fill();
    }
    lines.forEach((line, index) => {
      const ly = y + (index - (lines.length - 1) / 2) * px * 1.2;
      if (layer.outline) {
        ctx.strokeStyle = "rgba(0,0,0,0.85)";
        ctx.lineWidth = Math.max(2, px * 0.08);
        ctx.strokeText(line, x, ly, maxWidth);
      }
      ctx.fillStyle = layer.color;
      ctx.fillText(line, x, ly, maxWidth);
    });
  }
  ctx.restore();
}

export function drawVideo(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  clip: VideoClip,
  width: number,
  height: number,
) {
  if (video.readyState < 2) return;
  const crop = clip.crop;
  const sx = (video.videoWidth * crop.x) / 100,
    sy = (video.videoHeight * crop.y) / 100;
  const sw = (video.videoWidth * crop.w) / 100,
    sh = (video.videoHeight * crop.h) / 100;
  const turned = clip.rotate === 90 || clip.rotate === 270;
  const scale = Math.min(width / (turned ? sh : sw), height / (turned ? sw : sh));
  ctx.save();
  ctx.translate(width / 2, height / 2);
  // Mirror is applied after rotation, just like the export filter chain.
  ctx.scale(clip.flip ? -1 : 1, 1);
  ctx.rotate((clip.rotate * Math.PI) / 180);
  ctx.filter = previewFilter(clip.color);
  ctx.drawImage(
    video,
    sx,
    sy,
    sw,
    sh,
    (-sw * scale) / 2,
    (-sh * scale) / 2,
    sw * scale,
    sh * scale,
  );
  ctx.restore();
}

export async function overlayPng(
  layer: Overlay,
  width: number,
  height: number,
  imageUrl?: string,
): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser cannot render this overlay.");
  let image: HTMLImageElement | undefined;
  if (layer.kind === "image") {
    if (!imageUrl)
      throw new Error("An image overlay is missing. Import it again before exporting.");
    image = new Image();
    image.src = imageUrl;
    await image.decode();
  }
  drawOverlay(ctx, layer, width, height, image);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not render the title layer."))),
      "image/png",
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
