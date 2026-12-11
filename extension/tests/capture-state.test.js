import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright-core";
import { extractFunction } from "./extract-function.js";

const injected = [
  "prepareScrollableArea",
  "suppressRepeatedPositionedElements",
  "restoreCaptureTarget",
].map(extractFunction).join("\n\n");

// A long page with one fixed toolbar overlay — the shape suppressRepeatedPositionedElements targets.
const PAGE = `
  <style>
    body { margin: 0; }
    #article { height: 8000px; background: #eee; }
    #toolbar {
      position: fixed; top: 0; left: 0;
      width: 100vw; height: 60px; background: #333;
    }
  </style>
  <div id="toolbar"><button>a</button><button>b</button></div>
  <div id="article">article body</div>
`;

let browser;
let page;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
}, 60_000);

afterAll(async () => { await browser?.close(); }, 30_000);

async function loadPage() {
  await page.setContent(PAGE);
  // addScriptTag runs the source as a script, so the function declarations
  // land on the page's global scope (page.evaluate would parse it as an expression).
  await page.addScriptTag({ content: injected });
}

const overlayVisibility = () => page.evaluate(
  () => getComputedStyle(document.querySelector("#toolbar")).visibility,
);
const leftoverCount = () => page.evaluate(
  () => document.querySelectorAll("[data-fullsnap-suppressed-positioned]").length,
);

describe("capture state between consecutive runs", () => {
  it("suppresses a fixed overlay during a run and restores it afterwards", async () => {
    await loadPage();

    await page.evaluate(() => prepareScrollableArea(null));
    const suppressed = await page.evaluate(() => suppressRepeatedPositionedElements());
    expect(suppressed).toBe(1);
    expect(await overlayVisibility()).toBe("hidden");

    await page.evaluate(() => restoreCaptureTarget());
    expect(await overlayVisibility()).toBe("visible");
    expect(await leftoverCount()).toBe(0);
  });

  it("starts a second run from a clean page when the previous restore was abandoned", async () => {
    await loadPage();

    // Run 1 — suppress, then never restore. This is what happens today whenever
    // restoreCaptureFrames() hits its 1.5s timeout: the abandonment is swallowed
    // by Promise.allSettled and .catch(() => undefined), leaving the page dirty.
    await page.evaluate(() => prepareScrollableArea(null));
    await page.evaluate(() => suppressRepeatedPositionedElements());
    expect(await overlayVisibility()).toBe("hidden");

    // Run 2 — preparing the page again must hand back an undamaged document.
    await page.evaluate(() => prepareScrollableArea(null));

    expect(await leftoverCount()).toBe(0);
    expect(await overlayVisibility()).toBe("visible");
  });

  it("re-suppresses the overlay on the second run instead of skipping it", async () => {
    await loadPage();

    await page.evaluate(() => prepareScrollableArea(null));
    await page.evaluate(() => suppressRepeatedPositionedElements());

    await page.evaluate(() => prepareScrollableArea(null));
    const suppressedAgain = await page.evaluate(() => suppressRepeatedPositionedElements());

    // Today this returns 0: the leftover marker makes every suppress helper skip
    // the element, so the run reports "0 fixed elements removed" while the page
    // stays hidden for the whole capture.
    expect(suppressedAgain).toBe(1);
  });
});
