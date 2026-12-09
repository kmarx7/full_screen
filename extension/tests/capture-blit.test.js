import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { extractFunction } from "./extract-function.js";

const plannerSource = extractFunction("planCaptureBlits");

// planCaptureBlits runs on the popup's only thread. A plan it cannot finish is
// not a slow plan, it is a frozen extension: no timeout can fire and no error
// can surface. So run it somewhere killable and treat "did not return" as the
// failure it is, rather than hanging this suite.
function plan(args, timeoutMs = 2_000) {
  const worker = new Worker(
    `${plannerSource}
     const { parentPort, workerData } = require("node:worker_threads");
     parentPort.postMessage(planCaptureBlits(workerData));`,
    { eval: true, workerData: args },
  );
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(
        `planCaptureBlits did not terminate within ${timeoutMs}ms — the stitching loop spins forever and freezes the popup`,
      ));
    }, timeoutMs);
    worker.on("message", (blits) => { clearTimeout(timer); worker.terminate(); resolvePromise(blits); });
    worker.on("error", (error) => { clearTimeout(timer); reject(error); });
  });
}

const base = {
  scale: 1,
  sourceScale: 1,
  maxPartHeight: 4_000,
  sourceTop: 0,
};

describe("planCaptureBlits", () => {
  it("terminates when rounding pushes the last row past the output height", async () => {
    // Found by sweeping the real arithmetic: rounding visibleStart and the row
    // count independently lands one pixel past outputHeight, every remaining
    // slice then measures zero, and the loop never finishes. This is the last
    // screen of a capture, which is why every report says "it stops at the end".
    const blits = await plan({
      ...base,
      visibleStart: 182.5,
      visibleEnd: 800,
      outputHeight: 800,
    });
    expect(Array.isArray(blits)).toBe(true);
  });

  it("never writes past the output height", async () => {
    const outputHeight = 800;
    const blits = await plan({ ...base, visibleStart: 182.5, visibleEnd: 800, outputHeight });
    for (const blit of blits) {
      expect(blit.height).toBeGreaterThan(0);
      expect(blit.partIndex * base.maxPartHeight + blit.localY + blit.height).toBeLessThanOrEqual(outputHeight);
    }
  });

  it("covers the requested rows on an ordinary screen", async () => {
    const blits = await plan({ ...base, visibleStart: 0, visibleEnd: 900, outputHeight: 10_000 });
    const covered = blits.reduce((sum, blit) => sum + blit.height, 0);
    expect(covered).toBe(900);
  });

  it("splits a screen that straddles a part boundary", async () => {
    const blits = await plan({
      ...base,
      visibleStart: 3_800,
      visibleEnd: 4_400,
      outputHeight: 10_000,
    });
    expect(blits.map((blit) => blit.partIndex)).toEqual([0, 1]);
    expect(blits.reduce((sum, blit) => sum + blit.height, 0)).toBe(600);
  });

  it("terminates for every scale, part size and fractional scroll offset", async () => {
    const cases = [];
    for (const scale of [1, 1.25, 0.8]) {
      for (const maxPartHeight of [4_000, 6_000]) {
        for (const totalHeight of [800, 1_337, 4_000.5, 12_000.25]) {
          for (const offset of [0.5, 182.5, 617.25, 900.75]) {
            const visibleStart = Math.max(0, totalHeight - offset);
            if (visibleStart >= totalHeight) continue;
            cases.push({
              scale,
              sourceScale: 1,
              maxPartHeight,
              sourceTop: 0,
              visibleStart,
              visibleEnd: totalHeight,
              outputHeight: Math.round(totalHeight * scale),
            });
          }
        }
      }
    }
    for (const args of cases) {
      const blits = await plan(args);
      for (const blit of blits) {
        expect(blit.height).toBeGreaterThan(0);
        expect(args.maxPartHeight * blit.partIndex + blit.localY + blit.height)
          .toBeLessThanOrEqual(args.outputHeight);
      }
    }
  }, 60_000);
});
