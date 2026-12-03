import { describe, it, expect, afterEach } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import PricingTable from './api_docs/PricingTable.svelte';
import {
  generateNativeGeminiCurl,
  generateInteractionsCurl,
  generateEmbeddingsCurl,
  generateDecisionsCurl,
  generateAudioSttCurl,
  generateAudioTtsCurl,
  generateLiveWsSnippet,
} from './api_docs/generators';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('UI Modality, Quota Hints & v4.5 SDK Snippets (T-M3.3.1)', () => {
  it('renders modality badges and RPM/TPM/RPD quota hints in PricingTable', async () => {
    const comp = mount(PricingTable, {
      target: document.body,
      props: {
        modelsData: [
          {
            id: 'fixture-chat',
            owned_by: 'google',
            routing_engine: 'google',
            modality: 'chat',
            rpm_limit: 5,
            tpm_limit: 250000,
            rpd_limit: 20,
            cu_base: 25,
            cu_in_per_1k: 2,
            cu_cached_per_1k: 0,
            cu_out_per_1k: 6,
            bulletClass: 'bg-primary',
            isDeprecated: false,
          },
        ],
      },
    });
    await tick();
    expect(document.body.textContent).toContain('chat');
    expect(document.body.textContent).toContain('5 RPM');
    expect(document.body.textContent).toContain('20 RPD');
    unmount(comp);
  });

  it('generates v4.5 snippets for native Gemini, Interactions + Antigravity, Audio, Embeddings, Decisions, and Live WS', () => {
    expect(generateNativeGeminiCurl('https://api.test/v1', 'kc_tok', 'fixture-m')).toContain(':generateContent');
    expect(generateInteractionsCurl('https://api.test/v1', 'kc_tok', 'fixture-m', true)).toContain('environment');
    expect(generateEmbeddingsCurl('https://api.test/v1', 'kc_tok', 'fixture-m')).toContain('/embeddings');
    expect(generateDecisionsCurl('https://api.test/v1', 'kc_tok', 'fixture-m')).toContain('/decisions');
    expect(generateAudioSttCurl('https://api.test/v1', 'kc_tok', 'fixture-m')).toContain('/audio/transcriptions');
    expect(generateAudioTtsCurl('https://api.test/v1', 'kc_tok', 'fixture-m')).toContain('/audio/speech');
    expect(generateLiveWsSnippet('https://api.test/v1', 'kc_tok', 'fixture-m')).toContain('/v1beta/live');
  });
});
