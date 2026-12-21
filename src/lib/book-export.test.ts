import { describe, expect, it } from "vitest";
import { bookFileName, downloadFileName, originalFormatChoice } from "./book-export";

describe("book-export format mapping", () => {
  it("mirrors the uploaded format", () => {
    expect(originalFormatChoice("pdf")).toBe("pdf");
    expect(originalFormatChoice("epub")).toBe("epub");
    expect(originalFormatChoice("docx")).toBe("docx");
    expect(originalFormatChoice("cbz")).toBe("cbz");
    expect(originalFormatChoice("txt")).toBe("txt");
    expect(originalFormatChoice("md")).toBe("md");
    expect(originalFormatChoice("html")).toBe("html");
    expect(originalFormatChoice("fb2")).toBe("fb2");
  });

  it("falls back to sensible formats for close cousins", () => {
    expect(originalFormatChoice("htm")).toBe("html");
    expect(originalFormatChoice("xhtml")).toBe("html");
    expect(originalFormatChoice("rtf")).toBe("docx");
    expect(originalFormatChoice("unknown")).toBeNull();
    expect(originalFormatChoice(undefined)).toBeNull();
  });

  it("builds safe download filenames with the target language", () => {
    const job = { name: "My: Book?", targetLang: "de" } as Parameters<typeof bookFileName>[0];
    expect(bookFileName(job, "pdf")).toBe("My_ Book_.de.pdf");
  });
});

describe("book-export custom download name", () => {
  const job = { name: "My Novel", targetLang: "de" } as Parameters<typeof bookFileName>[0];

  it("uses the custom name when provided (extension added per format)", () => {
    expect(downloadFileName(job, "pdf", "mein buch")).toBe("mein buch.pdf");
    expect(downloadFileName(job, "epub", "  spaced  name  ")).toBe("spaced name.epub");
  });

  it("strips a typed extension instead of doubling it", () => {
    expect(downloadFileName(job, "docx", "chapter1.docx")).toBe("chapter1.docx");
  });

  it("sanitizes file-system-unsafe characters", () => {
    expect(downloadFileName(job, "txt", 'a/b\\c:d*e?f"g<h>i|j')).toBe("a_b_c_d_e_f_g_h_i_j.txt");
    expect(downloadFileName(job, "txt", "bad\x01name")).toBe("bad_name.txt");
  });

  it("falls back to the default name when empty or only punctuation", () => {
    expect(downloadFileName(job, "pdf", "")).toBe("My Novel.de.pdf");
    expect(downloadFileName(job, "pdf", "   ")).toBe("My Novel.de.pdf");
    expect(downloadFileName(job, "pdf", ".pdf")).toBe("My Novel.de.pdf");
  });
});
