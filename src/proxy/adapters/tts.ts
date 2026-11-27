/**
 * Key Collective v2 — Text-to-Speech (TTS) Protocol Translator (T-M4.3.3)
 *
 * Translates OpenAI `/v1/audio/speech` JSON into Google `AUDIO` `generationConfig`
 * and normalizes base64 L16 PCM into a RIFF/WAV binary response.
 */

export function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function wrapPcmAsWav(pcmBytes: Uint8Array, sampleRate = 24_000): Uint8Array {
  const wav = new Uint8Array(44 + pcmBytes.length);
  const view = new DataView(wav.buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      wav[offset + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, "data");
  view.setUint32(40, pcmBytes.length, true);
  wav.set(pcmBytes, 44);
  return wav;
}

export function buildGoogleTtsPayload(
  inputText: string,
  voice = "Kore"
): Record<string, unknown> {
  return {
    contents: [{ role: "user", parts: [{ text: inputText }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: voice,
          },
        },
      },
    },
  };
}

export function extractGoogleTtsAudioBytes(body: {
  candidates?: Array<{
    content?: {
      parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
    };
  }>;
}): { bytes: Uint8Array; mimeType: string } | null {
  const parts = body.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    const inline = part.inlineData;
    if (inline?.data) {
      const raw = base64ToUint8Array(inline.data);
      const mime = (inline.mimeType ?? "audio/L16;rate=24000").toLowerCase();
      if (mime.includes("l16") || mime.includes("pcm")) {
        const rateMatch = /rate=(\d+)/.exec(mime);
        const rate = rateMatch ? parseInt(rateMatch[1], 10) : 24_000;
        return { bytes: wrapPcmAsWav(raw, rate), mimeType: "audio/wav" };
      }
      return { bytes: raw, mimeType: inline.mimeType ?? "audio/wav" };
    }
  }
  return null;
}
