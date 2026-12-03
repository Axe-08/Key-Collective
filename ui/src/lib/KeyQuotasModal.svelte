<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from './api';
  import type { KeyQuotasResponse } from '../../../src/contracts/api/responses';

  interface Props {
    isOpen?: boolean;
    keyId: string;
    keyLabel: string;
    onClose?: () => void;
    onSaved?: () => void;
  }

  let { isOpen = false, keyId, keyLabel, onClose, onSaved }: Props = $props();

  let loading = $state(true);
  let saving = $state(false);
  let errorMsg = $state<string | null>(null);
  let data = $state<KeyQuotasResponse | null>(null);
  let globalRpdInput = $state<string>('');
  let modelInputs = $state<Record<string, string>>({});
  let modelRpmInputs = $state<Record<string, string>>({});

  async function loadQuotas() {
    loading = true;
    errorMsg = null;
    try {
      const res = await api.getKeyQuotas(keyId);
      data = res;
      globalRpdInput = res.rpd_limit !== null ? String(res.rpd_limit) : '';
      const nextRpd: Record<string, string> = {};
      const nextRpm: Record<string, string> = {};
      for (const m of res.models) {
        nextRpd[m.model] = m.custom_rpd_limit !== null ? String(m.custom_rpd_limit) : '';
        nextRpm[m.model] = m.custom_rpm_limit !== null ? String(m.custom_rpm_limit) : '';
      }
      modelInputs = nextRpd;
      modelRpmInputs = nextRpm;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Failed to load key quotas';
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    if (isOpen && keyId) {
      void loadQuotas();
    }
  });

  function formatCu(raw: string): string {
    try {
      return BigInt(raw).toLocaleString();
    } catch {
      return raw;
    }
  }

  async function handleSave(e: SubmitEvent) {
    e.preventDefault();
    if (!data) return;
    saving = true;
    errorMsg = null;
    try {
      const trimmedGlobal = String(globalRpdInput ?? '').trim();
      const parsedGlobal = trimmedGlobal === '' ? null : Number.parseInt(trimmedGlobal, 10);
      if (parsedGlobal !== null && (!Number.isFinite(parsedGlobal) || parsedGlobal < 1)) {
        errorMsg = 'Global daily request cap must be a positive integer or blank for unlimited.';
        saving = false;
        return;
      }

      const modelLimits: Record<string, number | null> = {};
      const modelRpmLimits: Record<string, number | null> = {};
      for (const m of data.models) {
        const raw = String(modelInputs[m.model] ?? '').trim();
        if (raw === '') {
          if (m.custom_rpd_limit !== null) {
            modelLimits[m.model] = null;
          }
        } else {
          const val = Number.parseInt(raw, 10);
          if (!Number.isFinite(val) || val < 0) {
            errorMsg = `Invalid daily limit for ${m.model}. Use 0 to disable or a positive integer.`;
            saving = false;
            return;
          }
          if (val !== m.custom_rpd_limit) {
            modelLimits[m.model] = val;
          }
        }

        const rawRpm = String(modelRpmInputs[m.model] ?? '').trim();
        if (rawRpm === '') {
          if (m.custom_rpm_limit !== null) {
            modelRpmLimits[m.model] = null;
          }
        } else {
          const rpmVal = Number.parseInt(rawRpm, 10);
          if (!Number.isFinite(rpmVal) || rpmVal < 0) {
            errorMsg = `Invalid RPM limit for ${m.model}. Use 0 to disable or a positive integer.`;
            saving = false;
            return;
          }
          if (rpmVal !== m.custom_rpm_limit) {
            modelRpmLimits[m.model] = rpmVal;
          }
        }
      }

      const updated = await api.updateKeyQuotas(keyId, {
        rpd_limit: parsedGlobal,
        ...(Object.keys(modelLimits).length > 0 ? { model_limits: modelLimits } : {}),
        ...(Object.keys(modelRpmLimits).length > 0 ? { model_rpm_limits: modelRpmLimits } : {}),
      });
      data = updated;
      onSaved?.();
      onClose?.();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Failed to save key quotas';
    } finally {
      saving = false;
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !saving) {
      onClose?.();
    }
  }
</script>

{#if isOpen}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
    role="dialog"
    aria-modal="true"
    aria-labelledby="key-quotas-title"
    tabindex="-1"
    onkeydown={handleKeydown}
    onclick={(e) => {
      if (e.target === e.currentTarget && !saving) onClose?.();
    }}
  >
    <div class="w-full max-w-2xl rounded-xl bg-surface-container border border-outline-variant/40 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
      <!-- Header -->
      <div class="px-5 py-4 border-b border-outline-variant/25 flex items-center justify-between bg-surface-container-low">
        <div>
          <h3 id="key-quotas-title" class="text-sm font-semibold text-on-surface">
            Key Quotas &amp; Model Limits — <span class="font-mono text-primary">{keyLabel}</span>
          </h3>
          <p class="text-[11px] text-outline mt-0.5">
            Set an optional overall daily request cap or customize per-model limits.
          </p>
        </div>
        <button
          type="button"
          onclick={() => !saving && onClose?.()}
          class="text-outline hover:text-on-surface text-xs px-2 py-1 rounded cursor-pointer"
          aria-label="Close quotas modal"
        >
          ✕
        </button>
      </div>

      {#if loading}
        <div class="p-8 text-center text-xs text-outline font-mono">Loading model quotas...</div>
      {:else if data}
        <form onsubmit={handleSave} class="flex flex-col overflow-hidden">
          <!-- Summary + Global RPD Cap -->
          <div class="px-5 py-3.5 bg-surface-container-lowest/60 border-b border-outline-variant/20 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div class="p-2.5 rounded-lg bg-surface-container-high/40 border border-outline-variant/20">
              <span class="text-[10px] text-outline block">24h Cumulative CU</span>
              <span class="text-xs font-mono font-semibold text-on-surface">
                {formatCu(data.cu_today)} / {formatCu(data.cu_budget_today)} CU
              </span>
            </div>
            <div class="p-2.5 rounded-lg bg-surface-container-high/40 border border-outline-variant/20">
              <span class="text-[10px] text-outline block">24h Requests</span>
              <span class="text-xs font-mono font-semibold text-on-surface">
                {data.dispatches_today.toLocaleString()} req
              </span>
            </div>
            <div>
              <label for="global-rpd-cap" class="block text-[10px] text-outline mb-1">
                Optional Global Daily Cap (req/day)
              </label>
              <input
                id="global-rpd-cap"
                type="number"
                min="1"
                step="1"
                bind:value={globalRpdInput}
                placeholder="Unlimited (per-model)"
                class="w-full px-2.5 py-1.5 rounded-md bg-surface-container-lowest border border-outline-variant/40 text-xs font-mono text-on-surface placeholder-outline/60 focus:outline-none focus:border-primary"
              />
            </div>
          </div>

          {#if errorMsg}
            <div class="mx-5 mt-3 px-3 py-2 rounded bg-error/15 border border-error/30 text-error text-xs">
              {errorMsg}
            </div>
          {/if}

          <!-- Per-Model Table -->
          <div class="overflow-y-auto px-5 py-3 flex-1">
            <table class="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr class="border-b border-outline-variant/25 text-[10px] text-outline">
                  <th class="py-2 pr-2 font-medium">Model</th>
                  <th class="py-2 px-2 font-medium">Today</th>
                  <th class="py-2 px-2 font-medium">CU Served</th>
                  <th class="py-2 px-2 font-medium text-right">RPM Limit</th>
                  <th class="py-2 pl-2 font-medium text-right">Daily Limit</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-outline-variant/15">
                {#each data.models as m (m.model)}
                  <tr>
                    <td class="py-2 pr-2">
                      <div class="font-semibold text-on-surface text-[11px]">{m.model}</div>
                      <div class="text-[10px] text-outline">
                        {m.modality} · {m.catalog_rpm_limit} RPM / {m.catalog_rpd_limit.toLocaleString()} RPD · {m.cu_base} CU/req
                      </div>
                    </td>
                    <td class="py-2 px-2 text-on-surface tabular-nums">
                      {m.dispatches_today.toLocaleString()} / {m.effective_rpd_limit.toLocaleString()}
                    </td>
                    <td class="py-2 px-2 text-secondary tabular-nums">
                      {formatCu(m.cu_served)} CU
                    </td>
                    <td class="py-2 px-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        aria-label={`RPM limit for ${m.model}`}
                        bind:value={modelRpmInputs[m.model]}
                        placeholder={String(m.catalog_rpm_limit)}
                        class="w-16 px-2 py-1 rounded bg-surface-container-lowest border border-outline-variant/40 text-right text-[11px] text-on-surface placeholder-outline/60 focus:outline-none focus:border-primary tabular-nums"
                      />
                    </td>
                    <td class="py-2 pl-2 text-right">
                      <div class="inline-flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0"
                          step="1"
                          aria-label={`Daily limit for ${m.model}`}
                          bind:value={modelInputs[m.model]}
                          placeholder={String(m.catalog_rpd_limit)}
                          class="w-20 px-2 py-1 rounded bg-surface-container-lowest border border-outline-variant/40 text-right text-[11px] text-on-surface placeholder-outline/60 focus:outline-none focus:border-primary tabular-nums"
                        />
                        {#if String(modelInputs[m.model] ?? '') !== '' || String(modelRpmInputs[m.model] ?? '') !== ''}
                          <button
                            type="button"
                            onclick={() => {
                              modelInputs[m.model] = '';
                              modelRpmInputs[m.model] = '';
                            }}
                            class="text-[10px] text-outline hover:text-on-surface cursor-pointer"
                            title="Reset to catalog defaults"
                          >
                            Reset
                          </button>
                        {/if}
                      </div>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>

          <!-- Footer -->
          <div class="px-5 py-3 border-t border-outline-variant/25 flex items-center justify-end gap-2 bg-surface-container-low">
            <button
              type="button"
              onclick={() => !saving && onClose?.()}
              class="px-3 py-1.5 rounded-md text-xs text-outline hover:text-on-surface cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              class="px-4 py-1.5 rounded-md bg-primary text-on-primary text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Limits'}
            </button>
          </div>
        </form>
      {:else if errorMsg}
        <div class="p-6 text-center text-xs text-error">{errorMsg}</div>
      {/if}
    </div>
  </div>
{/if}
