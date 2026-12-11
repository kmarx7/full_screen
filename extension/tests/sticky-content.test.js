import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium } from "playwright-core";
import { extractFunction } from "./extract-function.js";

let browser;
let page;
beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
}, 60_000);
afterAll(async () => { await browser?.close(); }, 30_000);

const injected = ["prepareScrollableArea", "suppressRepeatedPositionedElements", "restoreCaptureTarget"]
  .map(extractFunction).join("\n");

const state = (id) => page.evaluate((id) => {
  const element = document.getElementById(id);
  return {
    visibility: getComputedStyle(element).visibility,
    documentTop: Math.round(element.getBoundingClientRect().top + scrollY),
  };
}, id);

describe("sticky page content", () => {
  beforeEach(async () => {
    await page.setContent(`<!doctype html><style>
      body { margin: 0; }
      #photo { position: sticky; top: 20px; width: 500px; height: 500px; }
      #column { height: 2000px; padding-top: 100px; }
      #input { position: sticky; bottom: 0; height: 70px; }
      #button { position: fixed; right: 0; bottom: 100px; width: 80px; height: 80px; }
    </style><div id="column"><div id="photo" style="color: red">Product photo</div></div>
    <div style="height: 2000px"></div><div id="input">Ask</div><div id="button">Chat</div>`);
    await page.addScriptTag({ content: injected });
    await page.evaluate(() => { prepareScrollableArea(); });
  });

  it("keeps a sticky product photo, once, at its place in the page", async () => {
    await page.evaluate(() => suppressRepeatedPositionedElements(true));
    expect(await state("photo")).toEqual({ visibility: "visible", documentTop: 100 });
    await page.evaluate(() => window.scrollTo(0, 800));
    await page.evaluate(() => suppressRepeatedPositionedElements(true));
    expect(await state("photo")).toEqual({ visibility: "visible", documentTop: 100 });
  });

  it("still hides fixed UI and inputs pinned to the bottom", async () => {
    await page.evaluate(() => suppressRepeatedPositionedElements(true));
    expect((await state("button")).visibility).toBe("hidden");
    expect((await state("input")).visibility).toBe("hidden");
  });

  it("leaves pinned UI on the first PNG screen while releasing sticky content", async () => {
    await page.evaluate(() => suppressRepeatedPositionedElements(false));
    expect((await state("button")).visibility).toBe("visible");
    expect((await state("input")).visibility).toBe("visible");
    await page.evaluate(() => window.scrollTo(0, 800));
    expect((await state("photo")).documentTop).toBe(100);
  });

  it("hides sticky UI that sits outside the scrolling panel", async () => {
    await page.setContent(`<!doctype html><style>
      html, body { margin: 0; height: 100%; overflow: hidden; }
      #bar { position: sticky; top: 0; height: 60px; }
      #panel { height: 740px; overflow-y: auto; }
    </style><div id="bar">Bar</div><div id="panel"><div style="height: 5000px"></div></div>`);
    await page.addScriptTag({ content: injected });
    await page.evaluate(() => { prepareScrollableArea(); suppressRepeatedPositionedElements(true); });
    expect((await state("bar")).visibility).toBe("hidden");
  });

  it("restores the original sticky styles", async () => {
    await page.evaluate(() => { suppressRepeatedPositionedElements(true); restoreCaptureTarget(); });
    expect(await page.evaluate(() => {
      const photo = document.getElementById("photo");
      return [photo.getAttribute("style"), getComputedStyle(photo).position];
    })).toEqual(["color: red", "sticky"]);
  });
});
