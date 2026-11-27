/**
 * Key Collective v2 — Speech-to-Text (STT) Protocol Translator (T-M4.3.2)
 *
 * Translates OpenAI multipart audio uploads into Google `inlineData` payloads
 * and normalizes Gemini transcription responses to `{ text }`.
 */

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function buildGoogleSttPayload(
  audioBytes: Uint8Array,
  mimeType: string,
  language?: string,
  prompt?: string
): Record<string, unknown> {
  const instruction = [
    "Transcribe the provided audio verbatim.",
    language ? `Language hint: ${language}.` : "",
    prompt ? `Context: ${prompt}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    contents: [
      {
        role: "user",
        parts: [
          { text: instruction },
          {
            inlineData: {
              mimeType: mimeType || "audio/mpeg",
              data: uint8ArrayToBase64(audioBytes),
            },
          },
        ],
      },
    ],
  };
}

export function normalizeGoogleSttResponse(body: {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
}): { text: string } {
  const parts = body.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  return { text };
}
