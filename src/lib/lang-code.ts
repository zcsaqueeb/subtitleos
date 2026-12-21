import { z } from "zod";

/** Language codes like "en", "pt-BR", "hi-Latn", "zh-Hant-TW" or "auto". Blocks free text in prompts. */
export const LANG_CODE_RE = /^(auto|[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2})$/;
export const langCode = () =>
  z.string().min(2).max(16).regex(LANG_CODE_RE, "Invalid language code");
