<script lang="ts">
  interface Props {
    text: string;
    label?: string;
  }

  let { text, label = 'More information' }: Props = $props();
</script>

<span class="relative inline-flex items-center group align-middle">
  <button
    type="button"
    aria-label={label}
    class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-outline-variant/50 text-[9px] font-mono text-outline hover:text-on-surface hover:border-outline transition-colors cursor-help focus:outline-none focus:ring-1 focus:ring-primary"
  >
    ?
  </button>
  <span
    role="tooltip"
    class="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-50 w-56 px-2.5 py-2 rounded-lg bg-surface-container-highest border border-outline-variant/40 text-[11px] leading-snug text-on-surface font-sans font-normal normal-case tracking-normal shadow-lg"
  >
    {text}
  </span>
</span>
