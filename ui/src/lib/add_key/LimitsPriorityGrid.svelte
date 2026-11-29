<script lang="ts">
  import HelpTooltip from '../HelpTooltip.svelte';

  let {
    rpmLimit = $bindable(),
    rpdLimit = $bindable(),
    priority = $bindable(),
  }: {
    rpmLimit: number;
    rpdLimit: number | string;
    priority: number;
  } = $props();
</script>

<div class="grid grid-cols-3 gap-3">
  <!-- RPM Limit -->
  <div>
    <label for="rpm-limit" class="block text-slate-400 font-medium mb-1 text-[11px]">
      RPM limit
    </label>
    <input
      id="rpm-limit"
      type="number"
      min="1"
      max="10000"
      bind:value={rpmLimit}
      required
      class="w-full px-3 py-1.5 rounded-lg bg-slate-950/80 border border-white/10 text-slate-200 focus:outline-none focus:border-indigo-500 text-xs tabular-nums"
    />
  </div>

  <!-- Optional Daily Cap -->
  <div>
    <label for="rpd-limit" class="flex items-center gap-1 text-slate-400 font-medium mb-1 text-[11px]">
      <span>Daily cap (optional)</span>
      <HelpTooltip
        label="About optional daily cap"
        text="Leave blank to let each model use its own free-tier daily limit (e.g. 14,400/day for Gemma, 20/day for Flash)."
      />
    </label>
    <input
      id="rpd-limit"
      type="number"
      min="1"
      max="500000"
      bind:value={rpdLimit}
      placeholder="Unlimited"
      class="w-full px-3 py-1.5 rounded-lg bg-slate-950/80 border border-white/10 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 text-xs tabular-nums"
    />
  </div>

  <!-- Priority -->
  <div>
    <label for="priority" class="block text-slate-400 font-medium mb-1 text-[11px]" title="0 is highest priority">
      Priority (0–10)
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
</div>
