// Shared ASS (Advanced SubStation) builder used by the Burn page, the Video
// Editor caption track and any future hard-sub pipeline. Produces a complete
// standalone .ass script from timed cues + a style.
import type { TimedCaption } from "./media-tools";

export type AssStyle = {
  fontName: string;
  fontSize: number;
  primary: string;
  outline: string;
  outlineWidth: number;
  shadow: number;
  bold: boolean;
  italic?: boolean;
  align: number; // numpad alignment: 1-3 bottom, 4-6 middle, 7-9 top
  marginL: number;
  marginR: number;
  marginV: number;
  boxOpacity: number; // 0 = outline style, >0 = opaque box behind text
};

export function assHex(c: string, alphaPct = 0) {
  const m = c.replace("#", "");
  const r = m.substring(0, 2),
    g = m.substring(2, 4),
    b = m.substring(4, 6);
  const a = Math.round(Math.min(1, Math.max(0, alphaPct)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

function srtTimestampToAss(t: string) {
  const [hms, ms] = t.split(",");
  const [h, m, sec] = hms.split(":");
  const cs = String(Math.floor(Number(ms || "0") / 10)).padStart(2, "0");
  return `${Number(h)}:${m}:${sec}.${cs}`;
}

/** Seconds → h:mm:ss.cc ASS timestamp. */
export function secondsToAssTime(t: number) {
  const total = Math.max(0, Math.round(t * 100));
  const hh = Math.floor(total / 360000);
  const mm = Math.floor(total / 6000) % 60;
  const ss = Math.floor(total / 100) % 60;
  const cs = total % 100;
  return `${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

/** Build a complete ASS script from timed cues, mirroring the burn-page style. */
export function buildAssFromCues(
  cues: TimedCaption[],
  s: AssStyle,
  playResX: number,
  playResY: number,
) {
  const borderStyle = s.boxOpacity > 0 ? 3 : 1;
  const backColour = assHex("#000000", 1 - s.boxOpacity);
  const outlineForBox = s.boxOpacity > 0 ? Math.max(1, s.outlineWidth) : s.outlineWidth;
  const header =
    `[Script Info]\nScriptType: v4.00+\nPlayResX: ${playResX}\nPlayResY: ${playResY}\nScaledBorderAndShadow: yes\nWrapStyle: 0\n\n` +
    `[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
    `Style: Default,${s.fontName},${s.fontSize},${assHex(s.primary)},${assHex(s.primary)},${assHex(s.outline)},${backColour},${s.bold ? -1 : 0},${s.italic ? -1 : 0},0,0,100,100,0,0,${borderStyle},${outlineForBox},${s.shadow},${s.align},${s.marginL},${s.marginR},${s.marginV},1\n\n` +
    `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;

  const lines = cues
    .map((cue) => {
      const text = cue.text
        .replace(/\r/g, "")
        .split("\n")
        .join("\\N")
        .replace(/[{}]/g, "")
        .replace(/<\/?[^>]+>/g, "")
        .trim();
      if (!text || cue.end <= cue.start) return null;
      return `Dialogue: 0,${secondsToAssTime(cue.start)},${secondsToAssTime(cue.end)},Default,,0,0,0,,${text}`;
    })
    .filter((l): l is string => !!l);
  return header + lines.join("\n") + "\n";
}

/** Build an ASS script from a raw SRT/VTT string (burn page convenience). */
export function buildAssFromSrt(
  srt: string,
  s: AssStyle,
  playResX: number,
  playResY: number,
): string {
  const blocks = srt.replace(/\r/g, "").split(/\n\n+/).filter(Boolean);
  const cues: TimedCaption[] = [];
  for (const b of blocks) {
    const ls = b.split("\n");
    const timeIdx = ls.findIndex((l) => /\d+:\d+:\d+[.,]\d+\s*-->/.test(l));
    if (timeIdx === -1) continue;
    const [start, end] = ls[timeIdx].split("-->").map((x) => x.trim());
    const text = ls.slice(timeIdx + 1).join("\n");
    if (!text.trim()) continue;
    cues.push({
      start: srtTimeToSeconds(start),
      end: srtTimeToSeconds(end),
      text: text.replace(/<\/?[^>]+>/g, ""),
    });
  }
  return buildAssFromCues(cues, s, playResX, playResY);
}

function srtTimeToSeconds(t: string): number {
  const [hms, ms] = t.split(",");
  const [h, m, sec] = hms.split(":").map(Number);
  return h * 3600 + m * 60 + sec + Number(ms || 0) / 1000;
}
