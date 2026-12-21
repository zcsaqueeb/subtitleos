import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { BatchZipTranslator } from "./app";
import { RecentBatches } from "@/components/recent-batches";
import { StudioPanel, useStudioSettings } from "@/components/studio-panel";
import { FeatureGuideDialog, GuideButton, useFirstRunGuide } from "@/components/feature-guide";

export const Route = createFileRoute("/_authenticated/batch")({
  head: () => ({
    meta: [
      { title: "Batch ZIP Translator — SubtitleOS" },
      {
        name: "description",
        content:
          "Bulk-translate subtitle archives. Upload .zip/.tar/.tar.gz or individual subtitle files and translate them all at once.",
      },
      { property: "og:title", content: "Batch ZIP Translator — SubtitleOS" },
      {
        property: "og:description",
        content: "Bulk-translate subtitle archives and individual subtitle files at once.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BatchPage,
});

function BatchPage() {
  const [studio, setStudio] = useStudioSettings();
  const [guideOpen, setGuideOpen] = useFirstRunGuide("subtitleos.batch.guide-v1");

  return (
    <AppShell>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Batch ZIP Translator</h1>
          <p className="text-sm text-muted-foreground">
            Bulk-translate subtitle archives and folders — ZIP, TAR, RAR, 7Z or loose files.
          </p>
        </div>
        <GuideButton onClick={() => setGuideOpen(true)} />
      </div>
      <div className="mb-4">
        <StudioPanel settings={studio} onChange={setStudio} />
      </div>
      <BatchZipTranslator />
      <RecentBatches />
      <FeatureGuideDialog id="batch" open={guideOpen} onOpenChange={setGuideOpen} />
    </AppShell>
  );
}
