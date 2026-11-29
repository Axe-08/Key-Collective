<script lang="ts">
  interface Props {
    text: string;
    label?: string;
  }

  let { text, label = 'More information' }: Props = $props();

  let triggerEl = $state<HTMLButtonElement | null>(null);
  let open = $state(false);
  let pos = $state<{ top: number; left: number; placeBelow: boolean }>({
    top: 0,
    left: 0,
    placeBelow: false,
  });

  function updatePosition() {
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const tooltipWidth = 224; // w-56 = 14rem = 224px
    const margin = 12;
    const centeredLeft = rect.left + rect.width / 2 - tooltipWidth / 2;
    const clampedLeft = Math.max(
      margin,
      Math.min(centeredLeft, window.innerWidth - tooltipWidth - margin)
    );
    const placeBelow = rect.top < 120;
    pos = {
      top: placeBelow ? rect.bottom + 8 : rect.top - 8,
      left: clampedLeft,
      placeBelow,
    };
  }

  function show() {
    updatePosition();
    open = true;
  }

  function hide() {
    open = false;
  }
</script>

<span class="relative inline-flex items-center align-middle">
  <button
    bind:this={triggerEl}
    type="button"
    aria-label={label}
    onmouseenter={show}
    onmouseleave={hide}
    onfocusin={show}
    onfocusout={hide}
    onclick={(e) => {
      e.stopPropagation();
      if (open) hide();
      else show();
    }}
    class="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-outline-variant/50 text-[9px] font-mono text-outline hover:text-on-surface hover:border-outline transition-colors cursor-help focus:outline-none focus:ring-1 focus:ring-primary"
  >
    ?
  </button>
  {#if open}
    <span
      role="tooltip"
      style={`top: ${pos.top}px; left: ${pos.left}px; transform: ${pos.placeBelow ? 'none' : 'translateY(-100%)'};`}
      class="fixed z-[9999] pointer-events-none w-56 px-2.5 py-2 rounded-lg bg-surface-container-highest border border-outline-variant/40 text-[11px] leading-snug text-on-surface font-sans font-normal normal-case tracking-normal shadow-xl"
    >
      {text}
    </span>
  {/if}
</span>
