import { describe, it, expect } from "vitest";
import { buildGoogleSttPayload, normalizeGoogleSttResponse } from "../../../src/proxy/adapters/stt";
import { buildGoogleTtsPayload, extractGoogleTtsAudioBytes } from "../../../src/proxy/adapters/tts";

describe("Audio STT & TTS Protocol Translators (T-M4.3.1 - T-M4.3.3)", () => {
  it("translates audio bytes into Google inlineData STT payload and normalizes response to OpenAI format", () => {
    const audioBytes = new Uint8Array([1, 2, 3, 4]);
    const payload = buildGoogleSttPayload(audioBytes, "audio/mpeg", "en");
    const contents = payload.contents as Array<{ parts: Array<Record<string, unknown>> }>;
    expect(contents[0].parts[1]).toEqual({
      inlineData: { mimeType: "audio/mpeg", data: "AQIDBA==" },
    });

    const normalized = normalizeGoogleSttResponse({
      candidates: [{ content: { parts: [{ text: "Hello world" }] } }],
    });
    expect(normalized).toEqual({ text: "Hello world" });
  });

  it("translates OpenAI TTS request to Google AUDIO generationConfig and decodes base64 audio bytes", () => {
    const payload = buildGoogleTtsPayload("Hello from KC", "Kore");
    const genCfg = payload.generationConfig as {
      responseModalities: string[];
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: string } } };
    };
    expect(genCfg.responseModalities).toEqual(["AUDIO"]);
    expect(genCfg.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Kore");

    const extracted = extractGoogleTtsAudioBytes({
      candidates: [
        {
          content: {
            parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: "AQIDBA==" } }],
          },
        },
      ],
    });
    expect(extracted).not.toBeNull();
    // Wrapped as WAV (44-byte RIFF header + 4 PCM bytes = 48 bytes)
    expect(extracted?.mimeType).toBe("audio/wav");
    expect(extracted?.bytes.byteLength).toBe(48);
  });
});
