/**
 * Key Collective v2 — Upstream URL Resolution Tests
 *
 * Conforms to:
 * - LLD 3.4: Providers and model catalog. Only `google` and `groq` are supported
 *   providers; unknown providers must raise a configuration error rather than
 *   guessing a URL.
 */

import { describe, it, expect } from "vitest";
import { buildProviderUrl } from "./urls";

describe("buildProviderUrl", () => {
  it("resolves the google provider to its OpenAI-compatible base URL", () => {
    expect(buildProviderUrl("google")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
    );
  });

  it("resolves the groq provider to its base URL", () => {
    expect(buildProviderUrl("groq")).toBe("https://api.groq.com/openai/v1/chat/completions");
  });

  it("throws a configuration error for an unknown provider instead of guessing a URL", () => {
    expect(() => buildProviderUrl("cerebras")).toThrow(/Unknown provider/);
  });

  it("strips /openai for native Google endpoints (TC-V45-07)", () => {
    expect(buildProviderUrl("google", ":generateContent", "gemini-2.5-flash")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    expect(buildProviderUrl("google", ":streamGenerateContent", "gemini-2.5-flash")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent"
    );
    expect(buildProviderUrl("gemini", ":embedContent", "text-embedding-004")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent"
    );
    expect(buildProviderUrl("google", "/interactions")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/interactions"
    );
    expect(buildProviderUrl("google", "decisions")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/decisions"
    );
  });
});
