import { useEffect, useState } from "react";
import { listBatchJobs, getBatchZip, deleteBatchJob } from "@/lib/batch-history";
import { listHistory, deleteEntry } from "@/lib/transcript-history";
import {
  listTranslationRecords,
  deleteTranslationRecord,
  type TranslationRecord,
} from "@/lib/translation-history";

export type Activity = {
  id: string;
  name: string;
  kind: "translation" | "batch" | "transcript";
  status: string;
  sourceLang: string;
  targetLang: string;
  createdAt: number;
  count: number;
  chars: number;
  error?: string;
  text?: string;
};

type TranslationRow = Pick<
  TranslationRecord,
  | "id"
  | "file_name"
  | "source_lang"
  | "target_lang"
  | "status"
  | "char_count"
  | "created_at"
  | "error_message"
>;

export function useActivity() {
  const [saved, setSaved] = useState<TranslationRow[]>([]);
  const [savedError, setSavedError] = useState(false);
  const [local, setLocal] = useState<Activity[]>([]);
  const [localError, setLocalError] = useState(false);

  function refreshTranslations() {
    listTranslationRecords()
      .then((rows) => {
        setSaved(
          rows.map((r) => ({
            id: r.id,
            file_name: r.file_name,
            source_lang: r.source_lang,
            target_lang: r.target_lang,
            status: r.status,
            char_count: r.char_count,
            created_at: r.created_at,
            error_message: r.error_message,
          })),
        );
        setSavedError(false);
      })
      .catch(() => setSavedError(true));
  }

  function refreshLocal() {
    try {
      const batches: Activity[] = listBatchJobs().map((b) => ({
        id: b.id,
        name: b.fileNames?.[0]
          ? `${b.fileNames[0]}${b.fileCount > 1 ? ` + ${b.fileCount - 1} more` : ""}`
          : "Subtitle batch",
        kind: "batch",
        status: b.failedCount ? "failed" : "completed",
        sourceLang: b.sourceLang,
        targetLang: b.targetLang,
        createdAt: b.createdAt,
        count: b.fileCount,
        chars: 0,
        error: b.failedCount ? `${b.failedCount} files failed; ${b.okCount} completed` : undefined,
      }));
      const transcripts: Activity[] = listHistory().map((t) => ({
        id: t.id,
        name: t.sourceFileName || t.name,
        kind: "transcript",
        status: t.status === "complete" ? "completed" : t.status === "error" ? "failed" : t.status,
        sourceLang: t.sourceLang || "auto",
        targetLang: t.targetLang || t.sourceLang || "—",
        createdAt: t.createdAt,
        count: 1,
        chars: t.srt?.length || 0,
        error: t.error,
        text: t.srt,
      }));
      setLocal([...batches, ...transcripts]);
      setLocalError(false);
    } catch {
      setLocalError(true);
    }
  }

  useEffect(() => {
    refreshTranslations();
    refreshLocal();
    const refreshAll = () => {
      refreshTranslations();
      refreshLocal();
    };
    window.addEventListener("storage", refreshAll);
    window.addEventListener("batch-history-changed", refreshAll);
    window.addEventListener("translation-history-changed", refreshAll);
    window.addEventListener("focus", refreshAll);
    return () => {
      window.removeEventListener("storage", refreshAll);
      window.removeEventListener("batch-history-changed", refreshAll);
      window.removeEventListener("translation-history-changed", refreshAll);
      window.removeEventListener("focus", refreshAll);
    };
  }, []);

  const translations: Activity[] = saved.map((r) => ({
    id: r.id,
    name: r.file_name,
    kind: "translation",
    status: r.status,
    sourceLang: r.source_lang,
    targetLang: r.target_lang,
    createdAt: new Date(r.created_at).getTime(),
    count: 1,
    chars: r.char_count ?? 0,
    error: r.error_message || undefined,
  }));
  return {
    rows: [...translations, ...local].sort((a, b) => b.createdAt - a.createdAt),
    error: savedError || localError,
    refresh: () => {
      refreshTranslations();
      refreshLocal();
    },
  };
}

export async function localActivityOutput(row: Activity): Promise<Blob | null> {
  if (row.kind === "batch") return getBatchZip(row.id);
  if (row.kind === "translation") {
    const { getTranslationRecord } = await import("@/lib/translation-history");
    const record = await getTranslationRecord(row.id);
    return record?.translated_text
      ? new Blob([record.translated_text], { type: "text/plain;charset=utf-8" })
      : null;
  }
  return row.text ? new Blob([row.text], { type: "text/plain;charset=utf-8" }) : null;
}

export async function removeLocalActivity(row: Activity) {
  if (row.kind === "batch") await deleteBatchJob(row.id);
  else if (row.kind === "translation") await deleteTranslationRecord(row.id);
  else deleteEntry(row.id);
}

export function downloadActivity(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
