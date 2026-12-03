<script lang="ts">
  import { onMount } from 'svelte';

  interface ClusterMember {
    keyId: string;
    tenantId: string;
  }

  interface QuotaCluster {
    clusterId: string;
    provider: string;
    clusterSize: number;
    sharedRpmCap: number;
    updatedAt: number;
    members: ClusterMember[];
  }

  let clusters = $state<QuotaCluster[]>([]);
  let loading = $state(true);

  async function loadClusters() {
    loading = true;
    try {
      const res = await fetch('/api/admin/clusters', { credentials: 'include' });
      if (res.ok) {
        const data = (await res.json()) as { clusters?: QuotaCluster[] };
        clusters = data.clusters ?? [];
      }
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadClusters();
  });
</script>

<div class="specular-card rounded-xl bg-surface-container-low/90 border border-outline-variant/30 p-5 shadow-lg space-y-4 font-mono">
  <div class="flex items-center justify-between border-b border-outline-variant/20 pb-3">
    <div>
      <h3 class="text-title-md font-semibold text-on-surface flex items-center gap-2">
        <span class="material-symbols-outlined text-primary text-[20px]">workspaces</span>
        <span>ADR-006 Co-Tripping Quota Clusters</span>
      </h3>
      <p class="text-xs text-outline mt-1">
        Keys sharing upstream Google Cloud project billing detected via Pearson 429 correlation (r &ge; 0.85 across &ge; 3 windows).
      </p>
    </div>
    <button
      type="button"
      onclick={loadClusters}
      class="px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-xs text-on-surface border border-outline-variant/30 cursor-pointer"
    >
      Refresh
    </button>
  </div>

  {#if loading}
    <p class="text-xs text-outline py-6 text-center">Loading quota clusters...</p>
  {:else if clusters.length === 0}
    <p class="text-xs text-outline py-6 text-center">No co-tripping project clusters detected yet.</p>
  {:else}
    <div class="overflow-x-auto">
      <table class="w-full text-left text-xs">
        <thead class="text-[11px] uppercase text-outline border-b border-outline-variant/20">
          <tr>
            <th class="py-2 px-3">Cluster ID</th>
            <th class="py-2 px-3">Provider</th>
            <th class="py-2 px-3">Size</th>
            <th class="py-2 px-3">Shared RPM Cap</th>
            <th class="py-2 px-3">Members</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant/10">
          {#each clusters as c (c.clusterId)}
            <tr class="hover:bg-surface-container-highest/30">
              <td class="py-2.5 px-3 font-semibold text-on-surface">{c.clusterId}</td>
              <td class="py-2.5 px-3 uppercase text-outline">{c.provider}</td>
              <td class="py-2.5 px-3 text-amber-300">{c.clusterSize} (1/{c.clusterSize} credit)</td>
              <td class="py-2.5 px-3 text-on-surface">{c.sharedRpmCap} RPM</td>
              <td class="py-2.5 px-3">
                <div class="flex flex-wrap gap-1">
                  {#each c.members as m (m.keyId)}
                    <span class="px-1.5 py-0.5 rounded bg-surface-container text-[10px] text-on-surface-variant border border-outline-variant/20">
                      {m.keyId} ({m.tenantId})
                    </span>
                  {/each}
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>
