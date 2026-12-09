import { describe, expect, it } from "vitest";
import { customProviderSaveError, validateCustomProviderFields } from "./custom-provider-form.js";

const valid = { name: "My Lab", baseUrl: "https://llm.example.com/v1", apiKey: "" };

describe("validateCustomProviderFields", () => {
  it("accepts a name and an http(s) URL; the key is optional", () => {
    expect(validateCustomProviderFields(valid)).toEqual({});
    expect(
      validateCustomProviderFields({ ...valid, baseUrl: " http://localhost:11434/v1 " }),
    ).toEqual({});
  });

  it("rejects an empty name and a name with no letter or digit", () => {
    expect(validateCustomProviderFields({ ...valid, name: "  " }).name).toBeDefined();
    expect(validateCustomProviderFields({ ...valid, name: "---" }).name).toBeDefined();
    expect(validateCustomProviderFields({ ...valid, name: "日本語" })).toEqual({});
  });

  it("rejects a URL that is empty, unparseable or not http(s)", () => {
    expect(validateCustomProviderFields({ ...valid, baseUrl: "" }).baseUrl).toBeDefined();
    expect(
      validateCustomProviderFields({ ...valid, baseUrl: "llm.example.com" }).baseUrl,
    ).toBeDefined();
    expect(validateCustomProviderFields({ ...valid, baseUrl: "ftp://x/v1" }).baseUrl).toBeDefined();
  });
});

describe("customProviderSaveError", () => {
  it("carries the daemon's detail for a failed fetch", () => {
    expect(
      customProviderSaveError({
        ok: false,
        error: "models_fetch_failed",
        message: "GET https://x/v1/models answered HTTP 401 (check the API key)",
      }),
    ).toContain("HTTP 401");
  });

  it("tells the user to re-enter the key when only the key was not saved", () => {
    expect(customProviderSaveError({ ok: false, error: "key_not_saved" })).toContain("Edit it");
  });

  it("names an unknown error code instead of hiding it", () => {
    expect(customProviderSaveError({ ok: false, error: "from_the_future" })).toContain(
      "from_the_future",
    );
  });
});
