// Movie Dubbing Studio — audio mixer + voice-effect rack (right panel).
// Track faders (volume / pan / mute / solo), movie-audio level, master chain
// (3-band EQ, compressor), original-audio ducking, and non-destructive
// properties for the selected clip / take (gain, fades, fine offset).

import { LayoutDashboard, Settings2, AudioWaveform, Waves } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  formatClock,
  type StudioClip,
  type StudioMixerSettings,
  type StudioProject,
  type StudioTake,
  type StudioTrack,
  type StudioExportSettings,
} from "@/lib/dub-studio-model";
import { cn } from "@/lib/utils";

type Props = {
  project: StudioProject;
  selectedClip: StudioClip | null;
  selectedTake: StudioTake | null;
  onUpdateTrack: (id: string, patch: Partial<StudioTrack>) => void;
  onUpdateMixer: (patch: Partial<StudioMixerSettings>) => void;
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
  onUpdateTake: (id: string, patch: Partial<StudioTake>) => void;
  onUpdateExport: (patch: Partial<StudioExportSettings>) => void;
  onAlignTake: (takeId: string) => void;
  alignBusy: boolean;
};

function Fader({
  label,
  color,
  volume,
  pan,
  muted,
  solo,
  disabled,
  onChange,
}: {
  label: string;
  color?: string;
  volume: number;
  pan: number;
  muted: boolean;
  solo?: boolean;
  disabled?: boolean;
  onChange: (patch: { volume?: number; pan?: number; muted?: boolean; solo?: boolean }) => void;
}) {
  return (
    <div className={cn("rounded-lg border border-border bg-card p-2.5", muted && "opacity-60")}>
      <div className="flex items-center gap-1.5">
        {color && <span className="size-2.5 rounded-full" style={{ background: color }} />}
        <span className="min-w-0 flex-1 truncate text-xs font-bold">{label}</span>
        <button
          type="button"
          className={cn(
            "rounded px-1 text-[9px] font-bold",
            muted
              ? "bg-destructive text-destructive-foreground"
              : "text-muted-foreground hover:bg-accent",
          )}
          onClick={() => onChange({ muted: !muted })}
          disabled={disabled}
        >
          M
        </button>
        {solo != null && (
          <button
            type="button"
            className={cn(
              "rounded px-1 text-[9px] font-bold",
              solo ? "bg-comic-yellow text-foreground" : "text-muted-foreground hover:bg-accent",
            )}
            onClick={() => onChange({ solo: !solo })}
            disabled={disabled}
          >
            S
          </button>
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <span className="w-7 text-[9px] uppercase text-muted-foreground">Vol</span>
        <Slider
          value={[volume]}
          min={0}
          max={2}
          step={0.05}
          disabled={disabled}
          onValueChange={(v) => onChange({ volume: v[0] })}
          className="flex-1"
        />
        <span className="w-9 text-right font-mono text-[10px]">{volume.toFixed(2)}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span className="w-7 text-[9px] uppercase text-muted-foreground">Pan</span>
        <Slider
          value={[pan]}
          min={-1}
          max={1}
          step={0.1}
          disabled={disabled}
          onValueChange={(v) => onChange({ pan: v[0] })}
          className="flex-1"
        />
        <span className="w-9 text-right font-mono text-[10px]">
          {pan === 0 ? "C" : pan < 0 ? `L${Math.round(-pan * 100)}` : `R${Math.round(pan * 100)}`}
        </span>
      </div>
    </div>
  );
}

export function MixerPanel(props: Props) {
  const {
    project,
    selectedClip,
    selectedTake,
    onUpdateTrack,
    onUpdateMixer,
    onUpdateClip,
    onUpdateTake,
    onUpdateExport,
    onAlignTake,
    alignBusy,
  } = props;
  const mixer = project.mixer;
  const exportSettings = project.exportSettings;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto p-3">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
        <LayoutDashboard className="size-3.5" /> Tracks
      </p>
      <div className="space-y-2">
        <Fader
          label="Movie audio"
          color="#64748b"
          volume={exportSettings.originalVolume > 1 ? 1 : exportSettings.originalVolume}
          pan={0}
          muted={!exportSettings.includeOriginalAudio}
          onChange={(patch) => {
            if (patch.muted != null) onUpdateExport({ includeOriginalAudio: !patch.muted });
            if (patch.volume != null) onUpdateExport({ originalVolume: patch.volume });
          }}
        />
        {project.tracks.map((t) => (
          <Fader
            key={t.id}
            label={t.name}
            color={t.kind === "dialogue" ? "#10b981" : t.kind === "music" ? "#8b5cf6" : "#f59e0b"}
            volume={t.volume}
            pan={t.pan}
            muted={t.muted}
            solo={t.solo}
            onChange={(patch) => onUpdateTrack(t.id, patch)}
          />
        ))}
      </div>

      <p className="mb-2 mt-4 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
        <Waves className="size-3.5" /> Master
      </p>
      <div className="space-y-2.5 rounded-lg border border-border bg-card p-2.5">
        <div className="flex items-center gap-2">
          <span className="w-14 text-[10px] uppercase text-muted-foreground">Master</span>
          <Slider
            value={[mixer.masterVolume]}
            min={0}
            max={2}
            step={0.05}
            onValueChange={(v) => onUpdateMixer({ masterVolume: v[0] })}
            className="flex-1"
          />
          <span className="w-9 text-right font-mono text-[10px]">
            {mixer.masterVolume.toFixed(2)}
          </span>
        </div>
        {[
          { key: "eqLowDb" as const, label: "Low", min: -12, max: 12 },
          { key: "eqMidDb" as const, label: "Mid", min: -12, max: 12 },
          { key: "eqHighDb" as const, label: "High", min: -12, max: 12 },
        ].map((eq) => (
          <div key={eq.key} className="flex items-center gap-2">
            <span className="w-14 text-[10px] uppercase text-muted-foreground">{eq.label}</span>
            <Slider
              value={[mixer[eq.key]]}
              min={eq.min}
              max={eq.max}
              step={1}
              onValueChange={(v) => onUpdateMixer({ [eq.key]: v[0] })}
              className="flex-1"
            />
            <span className="w-9 text-right font-mono text-[10px]">
              {mixer[eq.key] > 0 ? `+${mixer[eq.key]}` : mixer[eq.key]}dB
            </span>
          </div>
        ))}
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox
            checked={mixer.compressorEnabled}
            onCheckedChange={(v) => onUpdateMixer({ compressorEnabled: !!v })}
          />
          Compressor
        </label>
        {mixer.compressorEnabled && (
          <>
            <div className="flex items-center gap-2">
              <span className="w-14 text-[10px] uppercase text-muted-foreground">Thresh</span>
              <Slider
                value={[mixer.compressorThresholdDb]}
                min={-60}
                max={0}
                step={1}
                onValueChange={(v) => onUpdateMixer({ compressorThresholdDb: v[0] })}
                className="flex-1"
              />
              <span className="w-9 text-right font-mono text-[10px]">
                {mixer.compressorThresholdDb}dB
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-14 text-[10px] uppercase text-muted-foreground">Ratio</span>
              <Slider
                value={[mixer.compressorRatio]}
                min={1}
                max={12}
                step={0.5}
                onValueChange={(v) => onUpdateMixer({ compressorRatio: v[0] })}
                className="flex-1"
              />
              <span className="w-9 text-right font-mono text-[10px]">
                {mixer.compressorRatio}:1
              </span>
            </div>
          </>
        )}
      </div>

      <p className="mb-2 mt-4 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
        <AudioWaveform className="size-3.5" /> Ducking
      </p>
      <div className="rounded-lg border border-border bg-card p-2.5">
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox
            checked={exportSettings.duckingEnabled}
            onCheckedChange={(v) => onUpdateExport({ duckingEnabled: !!v })}
          />
          Lower movie audio under dialogue
        </label>
        {exportSettings.duckingEnabled && (
          <div className="mt-2 flex items-center gap-2">
            <span className="w-14 text-[10px] uppercase text-muted-foreground">Amount</span>
            <Slider
              value={[exportSettings.duckingFactor]}
              min={0}
              max={1}
              step={0.05}
              onValueChange={(v) => onUpdateExport({ duckingFactor: v[0] })}
              className="flex-1"
            />
            <span className="w-9 text-right font-mono text-[10px]">
              {Math.round(exportSettings.duckingFactor * 100)}%
            </span>
          </div>
        )}
        <p className="mt-1.5 text-[10px] text-muted-foreground">
          Applied when exporting: the movie's own audio dips during each dialogue window.
        </p>
      </div>

      {(selectedClip || selectedTake) && (
        <>
          <p className="mb-2 mt-4 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
            <Settings2 className="size-3.5" /> Selected clip
          </p>
          <div className="space-y-2.5 rounded-lg border border-border bg-card p-2.5">
            {selectedClip && (
              <>
                <p className="text-xs font-bold">{selectedClip.name}</p>
                <div className="flex items-center gap-2">
                  <span className="w-14 text-[10px] uppercase text-muted-foreground">Gain</span>
                  <Slider
                    value={[selectedClip.gain]}
                    min={0}
                    max={2}
                    step={0.05}
                    onValueChange={(v) => onUpdateClip(selectedClip.id, { gain: v[0] })}
                    className="flex-1"
                  />
                  <span className="w-9 text-right font-mono text-[10px]">
                    {selectedClip.gain.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-14 text-[10px] uppercase text-muted-foreground">Fade in</span>
                  <Slider
                    value={[selectedClip.fadeInMs]}
                    min={0}
                    max={1500}
                    step={25}
                    onValueChange={(v) => onUpdateClip(selectedClip.id, { fadeInMs: v[0] })}
                    className="flex-1"
                  />
                  <span className="w-9 text-right font-mono text-[10px]">
                    {selectedClip.fadeInMs}ms
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-14 text-[10px] uppercase text-muted-foreground">Fade out</span>
                  <Slider
                    value={[selectedClip.fadeOutMs]}
                    min={0}
                    max={1500}
                    step={25}
                    onValueChange={(v) => onUpdateClip(selectedClip.id, { fadeOutMs: v[0] })}
                    className="flex-1"
                  />
                  <span className="w-9 text-right font-mono text-[10px]">
                    {selectedClip.fadeOutMs}ms
                  </span>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs">
                  <Checkbox
                    checked={selectedClip.muted}
                    onCheckedChange={(v) => onUpdateClip(selectedClip.id, { muted: !!v })}
                  />
                  Mute clip
                </label>
              </>
            )}
            {selectedTake && (
              <div className="space-y-1.5 border-t border-border pt-2">
                <p className="text-[10px] uppercase text-muted-foreground">Take sync</p>
                <p className="font-mono text-[11px]">
                  placed at {formatClock(selectedTake.startMs)} · offset{" "}
                  {selectedTake.offsetMs >= 0 ? "+" : ""}
                  {selectedTake.offsetMs}ms
                </p>
                <div className="flex gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-[11px]"
                    onClick={() =>
                      onUpdateTake(selectedTake.id, { offsetMs: selectedTake.offsetMs - 50 })
                    }
                  >
                    −50ms
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-[11px]"
                    onClick={() =>
                      onUpdateTake(selectedTake.id, { offsetMs: selectedTake.offsetMs + 50 })
                    }
                  >
                    +50ms
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-[11px]"
                    onClick={() => onUpdateTake(selectedTake.id, { offsetMs: 0 })}
                  >
                    Reset
                  </Button>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-7 w-full text-[11px]"
                  disabled={alignBusy}
                  onClick={() => onAlignTake(selectedTake.id)}
                  title="Detect where speech starts in the take and snap it to the dialogue"
                >
                  {alignBusy ? "Detecting speech…" : "Auto-align take to dialogue"}
                </Button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
