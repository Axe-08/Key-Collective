/**
 * Key Collective v2 — ADR-006 Pearson Co-Tripping Correlation Engine (T-M5.1.2, TC-V45-23)
 *
 * Detects keys sharing an upstream Google Cloud project / billing quota by correlating
 * 30-bucket × 10-second 429 trip bitsets across >= 3 5-minute windows (`r_ij >= 0.85`).
 * Suppresses windows where > 50% of active keys trip (provider-wide outage).
 */

export const BUCKETS_PER_WINDOW = 30;
export const BUCKET_MS = 10_000;
export const WINDOW_MS = BUCKETS_PER_WINDOW * BUCKET_MS; // 300,000 ms (5 min)
export const MIN_CORRELATION_THRESHOLD = 0.85;
export const MIN_CONSECUTIVE_WINDOWS = 3;

export function pearsonBitsetCorrelation(
  bitA: number,
  bitB: number,
  buckets = BUCKETS_PER_WINDOW
): number {
  let sumA = 0;
  let sumB = 0;
  let sumAB = 0;

  for (let i = 0; i < buckets; i++) {
    const a = (bitA >>> i) & 1;
    const b = (bitB >>> i) & 1;
    sumA += a;
    sumB += b;
    sumAB += a & b;
  }

  const num = buckets * sumAB - sumA * sumB;
  const denA = buckets * sumA - sumA * sumA;
  const denB = buckets * sumB - sumB * sumB;
  const den = Math.sqrt(denA * denB);

  if (den <= 0) {
    return 0;
  }
  return num / den;
}

/**
 * Given recent 5-minute window bitset maps (`keyId -> bitset`) and total active pool size,
 * returns connected components of keys that correlate at `r >= 0.85` across `>= 3` valid windows.
 */
export function detectCoTrippingClusters(
  windows: readonly ReadonlyMap<string, number>[],
  totalActivePoolKeys: number,
  threshold = MIN_CORRELATION_THRESHOLD,
  minWindows = MIN_CONSECUTIVE_WINDOWS
): string[][] {
  // Filter out provider-wide outage windows (>50% of active pool keys tripped)
  const validWindows = windows.filter((win) => {
    if (totalActivePoolKeys <= 0) return false;
    let trippedCount = 0;
    for (const bits of win.values()) {
      if (bits !== 0) trippedCount += 1;
    }
    return trippedCount * 2 <= totalActivePoolKeys;
  });

  if (validWindows.length < minWindows) {
    return [];
  }

  const allKeys = new Set<string>();
  for (const win of validWindows) {
    for (const k of win.keys()) {
      allKeys.add(k);
    }
  }
  const keyList = Array.from(allKeys).sort();
  const adj = new Map<string, Set<string>>();
  for (const k of keyList) adj.set(k, new Set());

  for (let i = 0; i < keyList.length; i++) {
    for (let j = i + 1; j < keyList.length; j++) {
      const kA = keyList[i];
      const kB = keyList[j];
      let matchedWindows = 0;

      for (const win of validWindows) {
        const bA = win.get(kA) ?? 0;
        const bB = win.get(kB) ?? 0;
        if (bA !== 0 && bB !== 0 && pearsonBitsetCorrelation(bA, bB) >= threshold) {
          matchedWindows += 1;
        }
      }

      if (matchedWindows >= minWindows) {
        adj.get(kA)!.add(kB);
        adj.get(kB)!.add(kA);
      }
    }
  }

  const visited = new Set<string>();
  const clusters: string[][] = [];

  for (const k of keyList) {
    if (visited.has(k)) continue;
    const neighbors = adj.get(k)!;
    if (neighbors.size === 0) continue;

    const component: string[] = [];
    const queue: string[] = [k];
    visited.add(k);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      component.push(curr);
      for (const nxt of adj.get(curr)!) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }

    if (component.length >= 2) {
      clusters.push(component.sort());
    }
  }

  return clusters;
}
