/**
 * Key Collective v4.5 — Multi-Turn thought_signature & reasoning_effort Passthrough (TC-V45-08)
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env, fetchMock, SELF } from "cloudflare:test";
import { addProviderKey, createAuthToken, createUser } from "../../helpers/world";

describe("thought_signature & reasoning_effort Passthrough (TC-V45-08)", () => {
  beforeAll(() => {
    fetchMock.activate();
    fetchMock.disableNetConnect();
  });

  afterAll(() => {
    fetchMock.deactivate();
  });

  it("preserves extra_content.google.thought_signature on non-streaming tool calls and strips reasoning_effort='none' on Gemini 3/4", async () => {
    await createUser(env.DB, { id: "usr_sig_1", email: "sig1@test.local" });
    const { token } = await createAuthToken(env.DB, "usr_sig_1");
    await addProviderKey(env.DB, {
      id: "key_sig_google_1",
      tenantId: "usr_sig_1",
      provider: "google",
      rawKey: "AIzaSyTestSigGoogle1",
      poolType: "PRIVATE",
    });

    const sig = "CiQBj8xSigEncryptedThoughtSignatureBase64Token==";
    let capturedBody: Record<string, unknown> = {};

    fetchMock
      .get("https://generativelanguage.googleapis.com")
      .intercept({ path: "/v1beta/openai/chat/completions", method: "POST" })
      .reply((opts) => {
        capturedBody = JSON.parse(String(opts.body ?? "{}")) as Record<string, unknown>;
        return {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          data: {
            id: "cmpl-google-sig-1",
            object: "chat.completion",
            model: "gemini-3.8-flash",
            choices: [
              {
                index: 0,
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: { name: "get_weather", arguments: '{"city":"Tokyo"}' },
                      extra_content: { google: { thought_signature: sig } },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 15, completion_tokens: 12, total_tokens: 27 },
          },
        };
      });

    const res = await SELF.fetch("https://api.test/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "gemini-3.8-flash",
        reasoning_effort: "none",
        messages: [
          {
            role: "assistant",
            tool_calls: [
              {
                id: "call_prev",
                type: "function",
                function: { name: "prev_fn", arguments: "{}" },
                extra_content: { google: { thought_signature: "PrevSig==" } },
              },
            ],
          },
          { role: "tool", tool_call_id: "call_prev", content: '{"ok":true}' },
        ],
      }),
    });

    expect(res.status).toBe(200);
    // reasoning_effort: "none" must be stripped on Gemini 3/4
    expect(capturedBody.reasoning_effort).toBeUndefined();
    const sentMsgs = capturedBody.messages as Array<{
      tool_calls?: Array<{ extra_content?: { google?: { thought_signature?: string } } }>;
    }>;
    expect(sentMsgs[0].tool_calls?.[0].extra_content?.google?.thought_signature).toBe("PrevSig==");

    const json = (await res.json()) as {
      choices: Array<{
        message: {
          tool_calls: Array<{ extra_content?: { google?: { thought_signature?: string } } }>;
        };
      }>;
    };
    expect(json.choices[0].message.tool_calls[0].extra_content?.google?.thought_signature).toBe(sig);
  });

  it("strips extra_content.google when falling back from Google to Groq", async () => {
    await createUser(env.DB, { id: "usr_sig_2", email: "sig2@test.local" });
    const { token } = await createAuthToken(env.DB, "usr_sig_2");
    await addProviderKey(env.DB, {
      id: "key_sig_google_2",
      tenantId: "usr_sig_2",
      provider: "google",
      rawKey: "AIzaSyTestSigGoogle2",
      poolType: "PRIVATE",
    });
    await addProviderKey(env.DB, {
      id: "key_sig_groq_2",
      tenantId: "usr_sig_2",
      provider: "groq",
      rawKey: "gsk_TestSigGroq2",
      poolType: "PRIVATE",
    });

    let groqCapturedBody: Record<string, unknown> = {};

    fetchMock
      .get("https://generativelanguage.googleapis.com")
      .intercept({ path: "/v1beta/openai/chat/completions", method: "POST" })
      .reply(429, { error: { code: 429, message: "Rate limited", status: "RESOURCE_EXHAUSTED" } });

    fetchMock
      .get("https://api.groq.com")
      .intercept({ path: "/openai/v1/chat/completions", method: "POST" })
      .reply((opts) => {
        groqCapturedBody = JSON.parse(String(opts.body ?? "{}")) as Record<string, unknown>;
        return {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          data: {
            id: "cmpl-groq-2",
            object: "chat.completion",
            model: "openai/gpt-oss-120b",
            choices: [
              { index: 0, message: { role: "assistant", content: "Fallback OK" }, finish_reason: "stop" },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
          },
        };
      });

    const res = await SELF.fetch("https://api.test/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "gemini-3.8-flash",
        fallbackModels: ["openai/gpt-oss-120b"],
        messages: [
          {
            role: "assistant",
            tool_calls: [
              {
                id: "call_g1",
                type: "function",
                function: { name: "search", arguments: "{}" },
                extra_content: { google: { thought_signature: "GoogleSig==" } },
              },
            ],
          },
          { role: "tool", tool_call_id: "call_g1", content: "done" },
        ],
      }),
    });

    expect(res.status).toBe(200);
    const groqMsgs = groqCapturedBody.messages as Array<{
      tool_calls?: Array<{ extra_content?: unknown }>;
    }>;
    expect(groqMsgs[0].tool_calls?.[0].extra_content).toBeUndefined();
  });
});
