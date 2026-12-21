import { describe, expect, it } from "vitest";
import { tesseractLangFor } from "./book-ocr";

describe("tesseractLangFor", () => {
  it("maps major languages to Tesseract traineddata codes", () => {
    expect(tesseractLangFor("en")).toBe("eng");
    expect(tesseractLangFor("es")).toBe("spa");
    expect(tesseractLangFor("zh")).toBe("chi_sim");
    expect(tesseractLangFor("zh-hant")).toBe("chi_tra");
    expect(tesseractLangFor("ja")).toBe("jpn");
    expect(tesseractLangFor("ko")).toBe("kor");
    expect(tesseractLangFor("hi")).toBe("hin");
    expect(tesseractLangFor("pt-br")).toBe("por");
  });

  it("falls back to the base language for unknown variants", () => {
    // "de-CH" is not in the map — "de" is.
    expect(tesseractLangFor("de-CH")).toBe("deu");
  });

  it("falls back to English for unknown languages, auto and empty", () => {
    expect(tesseractLangFor("klingon")).toBe("eng");
    expect(tesseractLangFor("auto")).toBe("eng");
    expect(tesseractLangFor("")).toBe("eng");
    expect(tesseractLangFor(undefined)).toBe("eng");
  });
});
