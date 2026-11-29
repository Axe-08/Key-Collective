<script lang="ts">
  import HelpTooltip from '../HelpTooltip.svelte';

  let {
    rpmLimit = $bindable(),
    rpdLimit = $bindable(),
    priority = $bindable(),
  }: {
    rpmLimit?: number | string;
    rpdLimit?: number | string;
    priority: number;
  } = $props();
</script>

<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
  <!-- Priority -->
  <div>
    <label for="priority" class="flex items-center gap-1 text-slate-400 font-medium mb-1 text-[11px]" title="0 is highest priority">
      <span>Priority (0–10)</span>
      <HelpTooltip
        label="About key priority"
        text="Lower numbers are chosen first when multiple keys are healthy (0 = highest priority)."
      />
    </label>
    <input
      id="priority"
      type="number"
      min="0"
      max="10"
      bind:value={priority}
      required
      class="w-full px-3 py-1.5 rounded-lg bg-slate-950/80 border border-white/10 text-slate-200 focus:outline-none focus:border-indigo-500 text-xs tabular-nums"
    />
  </div>

  <!-- Per-model quotas note -->
  <div class="sm:col-span-2 text-[11px] text-slate-400 leading-snug bg-slate-950/50 border border-white/10 rounded-lg px-3 py-2">
    Per-model RPM &amp; daily limits are applied automatically and can be customized per key after adding.
  </div>
</div>
