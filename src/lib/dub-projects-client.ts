// Access layer for Multi-Character Studio projects.
//
// Every dubbing page calls this module — never the device backend directly —
// so the studio keeps working while storage stays fully local: projects,
// characters, lines and rendered audio live in this browser's IndexedDB.
// Nothing is synced to any cloud database.
import * as device from "@/lib/dub-projects-local";

export type StorageMode = "device";

/** Projects always live on this device. Kept for existing call sites. */
export async function storageMode(): Promise<StorageMode> {
  return "device";
}

export function clearStorageModeCache() {
  /* kept for compatibility — there is no mode cache anymore */
}

export async function listDubProjects() {
  return device.listDubProjects();
}

export async function getDubProject(args: { data: { projectId: string } }) {
  return device.getDubProject(args);
}

export async function deleteDubProject(args: { data: { projectId: string } }) {
  return device.deleteDubProject(args);
}

export async function createDubProject(args: { data: Record<string, any> }) {
  return device.createDubProject(args as never);
}

export async function updateDubCharacter(args: { data: Record<string, any> }) {
  return device.updateDubCharacter(args as never);
}

export async function addDubCharacter(args: {
  data: { projectId: string; name: string; character_type?: string };
}) {
  return device.addDubCharacter(args as never);
}

export async function deleteDubCharacter(args: { data: { characterId: string } }) {
  return device.deleteDubCharacter(args as never);
}

export async function updateDubLine(args: { data: Record<string, any> }) {
  return device.updateDubLine(args as never);
}

export async function addDubLine(args: {
  data: {
    projectId: string;
    characterId: string;
    text: string;
    translatedText?: string | null;
    startMs?: number | null;
    endMs?: number | null;
    emotion?: string | null;
  };
}) {
  return device.addDubLine(args);
}

export async function deleteDubLine(args: { data: { lineId: string } }) {
  return device.deleteDubLine(args);
}

export async function setDubLineAudio(lineId: string, audioUrl: string) {
  return device.setDubLineAudio(lineId, audioUrl);
}

export async function setDubLineAudioMeta(args: { data: { lineId: string; renderedMs: number } }) {
  return device.setDubLineAudioMeta(args);
}

export async function renderDubLine(args: {
  data: { lineId: string; userElevenLabsKey?: string; userOpenAiKey?: string };
}) {
  return device.renderDubLine(args);
}

export async function renderDubProject(args: {
  data: {
    projectId: string;
    onlyMissing?: boolean;
    userElevenLabsKey?: string;
    userOpenAiKey?: string;
  };
}) {
  return device.renderDubProject(args);
}

export async function getDubProgress(args: { data: { projectId: string } }) {
  return device.getDubProgress(args);
}

export async function validateDubProject(args: { data: { projectId: string } }) {
  return device.validateDubProject(args);
}

export async function translateDubProject(args: { data: Record<string, any> }) {
  return device.translateDubProject(args as never);
}

export async function exportDubProject(args: {
  data: { projectId: string; useTranslation?: boolean };
}) {
  return device.exportDubProject(args);
}

export async function updateDubProjectMeta(args: { data: Record<string, any> }) {
  return device.updateDubProjectMeta(args as never);
}
