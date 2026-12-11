import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright-core";
import { extractFunction } from "./extract-function.js";

let browser;
let page;
const fixture = `<!doctype html><style>
  html, body { margin: 0; height: 100%; }
  header { height: 1000px; }
  .responses { width: 600px; max-height: 400px; overflow-y: auto; }
  .responses p { height: 50px; margin: 0; }
</style><header>Survey charts</header>
${[15, 16].map((id) => `<section><h2>Q${id}</h2><div id="q${id}" class="responses" ${id === 16 ? 'style="color: navy"' : ""}>
${Array.from({ length: 17 }, (_, index) => `<p>Response ${index + 1}</p>`).join("")}
</div></section>`).join("")}`;
const injected = ["prepareScrollableArea", "restoreCaptureTarget"].map(extractFunction).join("\n");

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: fixture }));
}, 60_000);
afterAll(async () => { await browser?.close(); }, 30_000);

async function load(url = "https://docs.google.com/forms/d/test/viewanalytics") {
  await page.goto(url);
  await page.addScriptTag({ content: injected });
  await page.evaluate(() => {
    document.querySelector("#q15").scrollTop = 100;
    document.querySelector("#q16").scrollTop = 200;
  });
}

const cards = () => page.evaluate(() => Array.from(document.querySelectorAll(".responses")).map((element) => ({
  height: element.clientHeight, scrollHeight: element.scrollHeight,
  top: element.scrollTop, style: element.getAttribute("style"),
  lastFits: element.lastElementChild.getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom,
})));

describe("Google Forms response lists", () => {
  it("includes the final response in both cards and measures the expanded document", async () => {
    await load();
    const before = await page.evaluate(() => document.documentElement.scrollHeight);
    const metrics = await page.evaluate(() => prepareScrollableArea());
    for (const card of await cards()) {
      expect(card.height).toBe(850);
      expect(card.lastFits).toBe(true);
    }
    expect(metrics.totalHeight).toBe(before + 900);
  });

  it("restores exact inline styles and each list's original scroll offset", async () => {
    await load();
    const before = await cards();
    await page.evaluate(() => prepareScrollableArea());
    await page.evaluate(() => restoreCaptureTarget());
    expect(await cards()).toEqual(before);
    expect(await page.locator("[data-fullsnap-expanded-card]").count()).toBe(0);
  });

  it("recovers an interrupted run without losing the original card state", async () => {
    await load();
    const before = await cards();
    await page.evaluate(() => prepareScrollableArea());
    await page.evaluate(() => prepareScrollableArea());
    expect((await cards()).every((card) => card.lastFits)).toBe(true);
    await page.evaluate(() => restoreCaptureTarget());
    expect(await cards()).toEqual(before);
  });

  it("leaves scroll panels on other sites unchanged", async () => {
    await load("https://example.com/dashboard");
    const before = await cards();
    await page.evaluate(() => prepareScrollableArea());
    expect(await cards()).toEqual(before);
  });
});
