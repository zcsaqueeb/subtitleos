import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { HardDrive, ShieldCheck, Trash2, Palette, CheckCircle2 } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { NightToggle } from "@/components/appearance";
import { PageHeading } from "@/components/workspace-ui";
import { clearDeviceData, deviceKeyCount } from "@/lib/device-storage";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Device Settings & Privacy — SubtitleOS" },
      {
        name: "description",
        content:
          "Manage local SubtitleOS drafts, saved media projects, browser credentials and night mode.",
      },
      { property: "og:title", content: "Device Settings & Privacy — SubtitleOS" },
      {
        property: "og:description",
        content:
          "Clear saved work on this device and understand how local saving and external processing differ.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});
function SettingsPage() {
  const [count, setCount] = useState<number | null>(null);
  const [estimate, setEstimate] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      setCount(deviceKeyCount());
    } catch {
      setError("Browser storage is unavailable.");
    }
    void navigator.storage
      ?.estimate?.()
      .then((result) => {
        if (typeof result.usage === "number")
          setEstimate(`${(result.usage / 1024 / 1024).toFixed(1)} MB`);
      })
      .catch(() => {});
  }, []);
  async function clear() {
    setBusy(true);
    setError("");
    try {
      await clearDeviceData();
      window.location.replace("/settings?cleared=1");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Some data could not be cleared. Try again.");
      setBusy(false);
    }
  }
  const [cleared, setCleared] = useState(false);
  useEffect(() => {
    setCleared(new URLSearchParams(window.location.search).get("cleared") === "1");
  }, []);
  return (
    <AppShell>
      <div className="space-y-8">
        <PageHeading
          eyebrow="This browser only"
          title="Settings & Privacy"
          description="Your workspace. Your device. Your choice."
        />
        {cleared && (
          <p role="status" className="flex items-center gap-2 text-sm text-home-mint">
            <CheckCircle2 className="size-5" />
            Saved work and personal provider settings cleared.
          </p>
        )}
        <section className="settings-band grid gap-4 border-b-2 border-border pb-7 md:grid-cols-[14rem_1fr]">
          <h2 className="flex items-center gap-2 font-display text-2xl">
            <Palette className="size-5 text-studio-cyan" />
            Appearance
          </h2>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="font-semibold">Pop Comic · Day & night</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Same studio, a softer screen after dark.
              </p>
            </div>
            <NightToggle />
          </div>
        </section>
        <section className="settings-band grid gap-4 border-b-2 border-border pb-7 md:grid-cols-[14rem_1fr]">
          <h2 className="flex items-center gap-2 font-display text-2xl">
            <ShieldCheck className="size-5 text-home-mint" />
            Privacy, briefly
          </h2>
          <div className="space-y-3 text-sm leading-relaxed">
            <p>
              Saved drafts, history and media projects stay in this browser. People using the same
              browser or device, and scripts running on this website, may access them.
            </p>
            <p>
              Translation, transcription and AI tools may send content to your selected provider for
              processing. Check its privacy terms before sending sensitive files.
            </p>
            <p className="text-muted-foreground">
              Clearing this device does not delete downloads, copies on other devices or information
              held by external providers.
            </p>
          </div>
        </section>
        <section className="settings-band grid gap-4 md:grid-cols-[14rem_1fr]">
          <h2 className="flex items-center gap-2 font-display text-2xl">
            <HardDrive className="size-5 text-studio-cyan" />
            Device storage
          </h2>
          <div className="space-y-5">
            <div className="flex flex-wrap gap-6">
              <div>
                <p className="font-display text-3xl">{count ?? "—"}</p>
                <p className="text-xs text-muted-foreground">Saved settings & draft entries</p>
              </div>
              {estimate && (
                <div>
                  <p className="font-display text-3xl">{estimate}</p>
                  <p className="text-xs text-muted-foreground">
                    Estimated website storage, including caches
                  </p>
                </div>
              )}
            </div>
            <p className="text-sm leading-relaxed">
              Clear subtitle drafts, batch and transcript history, dubbing projects, saved editor
              media, voice models and personal provider keys. Download anything you want to keep
              first and close other SubtitleOS tabs.
            </p>
            {!confirming ? (
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirming(true);
                  setCleared(false);
                }}
              >
                <Trash2 />
                Clear saved data
              </Button>
            ) : (
              <div className="space-y-3 border-l-4 border-destructive pl-4" role="alert">
                <p className="text-sm font-semibold">
                  Delete all saved SubtitleOS work from this browser? This cannot be undone.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                  <Button variant="destructive" disabled={busy} onClick={clear}>
                    <Trash2 />
                    {busy ? "Clearing…" : "Delete local data"}
                  </Button>
                </div>
              </div>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
