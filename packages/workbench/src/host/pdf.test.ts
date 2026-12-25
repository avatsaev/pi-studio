import { beforeEach, describe, expect, it, vi } from "vitest";
import { installHost, resetHostForTests } from "./install.js";
import { createTestHost } from "../test/test-host.js";
import { loadPdfjs, PdfUnavailableError, pdfjsAssetUrls } from "../features/files/pdfjs-runtime.js";

beforeEach(() => resetHostForTests());

describe("pdf.js runtime through the host", () => {
  it("derives every data-directory URL from the host's base, with or without a trailing slash", () => {
    const expected = {
      cMapUrl: "https://app.example/sub/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "https://app.example/sub/pdfjs/standard_fonts/",
      wasmUrl: "https://app.example/sub/pdfjs/wasm/",
      iccUrl: "https://app.example/sub/pdfjs/iccs/",
    };
    expect(pdfjsAssetUrls("/sub/pdfjs/", "https://app.example/sub/index.html")).toEqual(expected);
    expect(pdfjsAssetUrls("/sub/pdfjs", "https://app.example/x")).toEqual(expected);
    expect(pdfjsAssetUrls("pdfjs/", "https://app.example/sub/")).toEqual(expected);
  });

  it("fails with the typed error when the host has no pdf member", () => {
    installHost(createTestHost());
    expect(() => loadPdfjs()).toThrow(PdfUnavailableError);
  });

  it("builds the worker once, from the host", () => {
    vi.stubGlobal("document", { baseURI: "https://app.example/" });
    // pdf.js accepts only `instanceof Worker` as its port; Node has no Worker, so provide a class.
    class FakeWorker {}
    vi.stubGlobal("Worker", FakeWorker);
    const createWorker = vi.fn(() => new FakeWorker() as unknown as Worker);
    installHost({ ...createTestHost(), pdf: { createWorker, assetBaseUrl: "/pdfjs/" } });

    const first = loadPdfjs();
    loadPdfjs();

    expect(createWorker).toHaveBeenCalledTimes(1);
    expect(first.assetUrls.wasmUrl).toBe("https://app.example/pdfjs/wasm/");
    vi.unstubAllGlobals();
  });
});
