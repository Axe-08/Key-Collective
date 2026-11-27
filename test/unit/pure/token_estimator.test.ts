/**
 * Key Collective v2 — Cloudflare-Native LLM Router
 * Unit Tests: Binary/Audio Token Estimator Bounds (TC-V45-09)
 */

import { describe, it, expect } from "vitest";
import { estimateTokens } from "../../../src/router/capability/token_estimator";

describe("TC-V45-09: token_estimator binary & audio part bounds", () => {
  const payload500KB = "A".repeat(500 * 1024);

  it("bounds 500KB base64 input_audio part to ~800-1200 nominal tokens", () => {
    const part = {
      type: "input_audio",
      input_audio: {
        data: payload500KB,
        format: "wav",
      },
    };
    const tokens = estimateTokens(part);
    expect(tokens).toBeGreaterThanOrEqual(800);
    expect(tokens).toBeLessThanOrEqual(1200);
  });

  it("bounds 500KB base64 audio part to ~800-1200 nominal tokens", () => {
    const part = {
      type: "audio",
      audio: {
        data: payload500KB,
        format: "mp3",
      },
    };
    const tokens = estimateTokens(part);
    expect(tokens).toBeGreaterThanOrEqual(800);
    expect(tokens).toBeLessThanOrEqual(1200);
  });

  it("bounds 500KB base64 Gemini inlineData part to ~800-1200 nominal tokens", () => {
    const part = {
      inlineData: {
        mimeType: "audio/mp3",
        data: payload500KB,
      },
    };
    const tokens = estimateTokens(part);
    expect(tokens).toBeGreaterThanOrEqual(800);
    expect(tokens).toBeLessThanOrEqual(1200);
  });

  it("bounds 500KB base64 file_data part to ~800-1200 nominal tokens", () => {
    const typedPart = {
      type: "file_data",
      file_data: {
        file_uri: "gs://bucket/sample.wav",
        data: payload500KB,
      },
    };
    const untypedPart = {
      file_data: {
        mime_type: "audio/wav",
        data: payload500KB,
      },
    };
    for (const part of [typedPart, untypedPart]) {
      const tokens = estimateTokens(part);
      expect(tokens).toBeGreaterThanOrEqual(800);
      expect(tokens).toBeLessThanOrEqual(1200);
    }
  });

  it("bounds full message array containing 500KB audio attachment instead of ~125K tokens", () => {
    const messages = [
      {
        role: "user",
        content: [
          { type: "text", text: "Transcribe this audio clip." },
          {
            type: "input_audio",
            input_audio: {
              data: payload500KB,
              format: "mp3",
            },
          },
        ],
      },
    ];
    const tokens = estimateTokens(messages);
    expect(tokens).toBeGreaterThanOrEqual(800);
    expect(tokens).toBeLessThan(1500);
  });
});
