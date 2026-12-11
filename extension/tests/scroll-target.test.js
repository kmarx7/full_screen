import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright-core";
import { extractFunction } from "./extract-function.js";

let browser;
let page;
beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
}, 60_000);
afterAll(async () => { await browser?.close(); }, 30_000);

const injected = ["analyzeScrollableArea", "prepareScrollableArea", "restoreCaptureTarget"]
  .map(extractFunction).join("\n") + "\nasync " + extractFunction("scrollCaptureTarget");

describe("scroll target selection", () => {
  it("preserves document scrolling with a viewport-height body, as in Google Forms", async () => {
    await page.setContent(`<!doctype html><style>
      html, body { margin: 0; height: 100%; }
      #content { height: 6378px; }
    </style><div id="content">Survey responses</div>`);
    await page.addScriptTag({ content: injected });
    expect((await page.evaluate(() => analyzeScrollableArea())).totalHeight).toBe(6378);
    const metrics = await page.evaluate(() => prepareScrollableArea());
    expect(metrics.totalHeight).toBe(6378);
    const state = await page.evaluate(() => scrollCaptureTarget(5578));
    expect(state.top).toBe(5578);
    expect(state.totalHeight).toBe(6378);
  });

  it.each(["body", "panel"])("captures past the first screen when %s owns scrolling", async (owner) => {
    await page.setContent(`<!doctype html><style>
      html, body { margin: 0; height: 100%; overflow: hidden; }
      ${owner === "body" ? "body" : "#panel"} { height: 100%; overflow-y: auto; }
      #content { height: 5000px; }
    </style><div id="panel"><div id="content">Survey responses</div></div>`);
    await page.addScriptTag({ content: injected });
    const analysis = await page.evaluate(() => analyzeScrollableArea());
    expect(analysis.totalHeight).toBe(5000);
    const metrics = await page.evaluate(() => prepareScrollableArea());
    expect(metrics.totalHeight).toBe(5000);
    const state = await page.evaluate(() => scrollCaptureTarget(800));
    expect(state.top).toBe(800);
    expect(state.maxScrollTop).toBe(4200);
    await page.evaluate(() => restoreCaptureTarget());
    expect(await page.evaluate((owner) => (owner === "body" ? document.body : document.querySelector("#panel")).scrollTop, owner)).toBe(0);
  });

  it("detects a smooth-scrolling panel without waiting for an animation", async () => {
    await page.setContent(`<!doctype html><style>
      html, body { margin: 0; height: 100%; overflow: hidden; }
      #panel { height: 100%; overflow-y: auto; scroll-behavior: smooth; }
      #content { height: 5000px; }
    </style><div id="panel"><div id="content">Survey responses</div></div>`);
    await page.addScriptTag({ content: injected });
    expect((await page.evaluate(() => analyzeScrollableArea())).totalHeight).toBe(5000);
    expect((await page.evaluate(() => prepareScrollableArea())).totalHeight).toBe(5000);
    expect((await page.evaluate(() => scrollCaptureTarget(800))).top).toBe(800);
  });
});
