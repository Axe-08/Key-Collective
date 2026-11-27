import { describe, it, expect } from "vitest";
import {
  pearsonBitsetCorrelation,
  detectCoTrippingClusters,
  BUCKETS_PER_WINDOW,
} from "../../../src/pool/co_tripping";

describe("Pearson Co-Tripping Engine (T-M5.1.1 / T-M5.1.2, TC-V45-23)", () => {
  it("computes r = 1.0 for identical non-trivial 30-bucket bitsets", () => {
    const bits = 0b0010110010101;
    expect(pearsonBitsetCorrelation(bits, bits, BUCKETS_PER_WINDOW)).toBeCloseTo(1.0, 6);
  });

  it("clusters keys with r >= 0.85 across >= 3 consecutive 5-min windows and leaves unrelated keys unclustered", () => {
    const sharedPattern = 0b1011010011;
    const unrelatedPattern = 0b0100101100 << 10;

    const windows = [
      new Map([
        ["k1", sharedPattern],
        ["k2", sharedPattern],
        ["k3", unrelatedPattern],
        ["k4", 0],
        ["k5", 0],
      ]),
      new Map([
        ["k1", sharedPattern << 1],
        ["k2", sharedPattern << 1],
        ["k3", unrelatedPattern >> 2],
        ["k4", 0],
        ["k5", 0],
      ]),
      new Map([
        ["k1", sharedPattern << 2],
        ["k2", sharedPattern << 2],
        ["k3", unrelatedPattern << 3],
        ["k4", 0],
        ["k5", 0],
      ]),
    ];

    const clusters = detectCoTrippingClusters(windows, 6);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].sort()).toEqual(["k1", "k2"]);
  });

  it("suppresses clustering during provider-wide outages when > 50% of pool trips in a window", () => {
    const stormPattern = 0b111111;
    const windows = [
      new Map([
        ["k1", stormPattern],
        ["k2", stormPattern],
        ["k3", stormPattern],
        ["k4", 0],
      ]),
      new Map([
        ["k1", stormPattern],
        ["k2", stormPattern],
        ["k3", stormPattern],
        ["k4", 0],
      ]),
      new Map([
        ["k1", stormPattern],
        ["k2", stormPattern],
        ["k3", stormPattern],
        ["k4", 0],
      ]),
    ];

    // 3/4 = 75% > 50% -> outage suppression
    const clusters = detectCoTrippingClusters(windows, 4);
    expect(clusters).toHaveLength(0);
  });
});
