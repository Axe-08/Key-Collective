<script lang="ts">
  interface Props {
    size?: number;
    className?: string;
  }

  let { size = 32, className = '' }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 64 64"
  fill="none"
  xmlns="http://www.w3.org/2000/svg"
  class={className}
  aria-hidden="true"
>
  <defs>
    <radialGradient id="kc-key-glow" cx="50%" cy="34%" r="36%">
      <stop offset="0%" stop-color="#c0c1ff" stop-opacity="0.55" />
      <stop offset="55%" stop-color="#6366f1" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#0c0e13" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="kc-key-fill" x1="32" y1="8" x2="32" y2="42" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" />
      <stop offset="45%" stop-color="#c0c1ff" />
      <stop offset="100%" stop-color="#818cf8" />
    </linearGradient>
    <linearGradient id="kc-hand-left" x1="8" y1="26" x2="29" y2="58" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#818cf8" />
      <stop offset="60%" stop-color="#6366f1" />
      <stop offset="100%" stop-color="#4edea3" />
    </linearGradient>
    <linearGradient id="kc-hand-right" x1="56" y1="26" x2="35" y2="58" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#818cf8" />
      <stop offset="60%" stop-color="#6366f1" />
      <stop offset="100%" stop-color="#4edea3" />
    </linearGradient>
  </defs>

  <!-- Radiant glow behind the shining key -->
  <circle cx="32" cy="22" r="21" fill="url(#kc-key-glow)" />

  <!-- Subtle light rays -->
  <g stroke="#c0c1ff" stroke-opacity="0.35" stroke-width="1" stroke-linecap="round">
    <line x1="32" y1="3" x2="32" y2="7" />
    <line x1="18" y1="9" x2="21" y2="12" />
    <line x1="46" y1="9" x2="43" y2="12" />
    <line x1="14" y1="21" x2="18" y2="21" />
    <line x1="50" y1="21" x2="46" y2="21" />
  </g>

  <!-- Sparkles -->
  <path d="M20 14L21 16.5L23.5 17.5L21 18.5L20 21L19 18.5L16.5 17.5L19 16.5Z" fill="#4edea3" />
  <path d="M44 12L44.8 14L46.8 14.8L44.8 15.6L44 17.6L43.2 15.6L41.2 14.8L43.2 14Z" fill="#c0c1ff" />
  <circle cx="24" cy="30" r="1" fill="#4edea3" />
  <circle cx="41" cy="27" r="1" fill="#c0c1ff" />

  <!-- Shining Key -->
  <path
    d="M32 9L38.5 12.8V20.5L34.5 23.5V39.5L32 42L29.5 39.5V36.5L31.5 35L29.5 33.5V30.5L31.5 29L29.5 27.5V23.5L25.5 20.5V12.8L32 9Z"
    fill="url(#kc-key-fill)"
    stroke="#ffffff"
    stroke-opacity="0.85"
    stroke-width="1.1"
    stroke-linejoin="round"
  />
  <!-- Keyhole -->
  <circle cx="32" cy="15.5" r="2.2" fill="#0c0e13" />

  <!-- Left Binary Hand (cupped silhouette + binary digits) -->
  <path
    d="M11 32C11 29.5 12.8 28.5 13.8 30.5L15.5 35.5V27.5C15.5 25.5 17.5 25.5 17.8 27.5L19 35.5L23.2 38.8C24.8 40 25.5 42 25.5 44.5V56.5H15.5C12.5 52.5 10.5 46.5 10.5 40.5L11 32Z"
    fill="#101426"
    stroke="url(#kc-hand-left)"
    stroke-width="1.5"
    stroke-linejoin="round"
  />
  <g fill="#4edea3" font-family="monospace" font-weight="700" font-size="5.2" text-anchor="middle">
    <text x="15.5" y="42">10</text>
    <text x="19" y="47.5" fill="#c0c1ff">01</text>
    <text x="20.5" y="53">10</text>
  </g>

  <!-- Right Binary Hand (cupped silhouette + binary digits) -->
  <path
    d="M53 32C53 29.5 51.2 28.5 50.2 30.5L48.5 35.5V27.5C48.5 25.5 46.5 25.5 46.2 27.5L45 35.5L40.8 38.8C39.2 40 38.5 42 38.5 44.5V56.5H48.5C51.5 52.5 53.5 46.5 53.5 40.5L53 32Z"
    fill="#101426"
    stroke="url(#kc-hand-right)"
    stroke-width="1.5"
    stroke-linejoin="round"
  />
  <g fill="#4edea3" font-family="monospace" font-weight="700" font-size="5.2" text-anchor="middle">
    <text x="48.5" y="42">01</text>
    <text x="45" y="47.5" fill="#c0c1ff">10</text>
    <text x="43.5" y="53">01</text>
  </g>
</svg>
