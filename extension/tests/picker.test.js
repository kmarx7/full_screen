import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium } from "playwright-core";

// picker.js starts itself on its last line. Load everything but that call, so
// each test decides when the picker starts.
const pickerSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../picker.js"), "utf8")
  .replace(/fullsnapStartPicker\(\);\s*$/, "");

let browser;
let page;
beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
}, 60_000);
afterAll(async () => { await browser?.close(); }, 30_000);

const fixture = `<!doctype html><style>body { margin: 0; padding-top: 120px; } div, a, p { display: block; height: 40px; }</style>
  <div id="cookie-banner" style="color: red">Cookies</div>
  <div id="r-8f3a91">Hashed id</div>
  <section id="feed"><p class="item">One</p><p class="item">Two</p><p class="item">Three</p></section>
  <div><div><span>Nested</span></div></div>
  <a id="link" href="#moved">Link</a>
  <div class="ad css-1x9z2k promo">Ad</div>
  <iframe id="chat" style="display: block; height: 60px; border: 0" srcdoc="<button style='width:100%;height:50px' onclick=&quot;parent.postMessage('hit', '*')&quot;>Chat</button>"></iframe>
  <button id="close" style="display: block; height: 40px"><svg width="20" height="20"><path d="M0 0h20v20H0z"></path></svg></button>
  <script>window.frameHits = 0; addEventListener("message", (e) => { if (e.data === "hit") window.frameHits += 1; }); window.pageClicks = 0; document.addEventListener("click", () => { window.pageClicks += 1; });</script>`;

// While picking, a transparent layer covers the page, so click by position.
const pick = async (selector) => {
  const box = await page.locator(selector).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};
const saved = () => page.evaluate(() => window.__store);
const display = (selector) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).display, selector);
const hiddenCount = () => page.evaluate(() => document.querySelectorAll("[data-fullsnap-user-hidden]").length);

describe("element picker", () => {
  beforeEach(async () => {
    // A fresh page per test: setContent keeps the same window, and with it the
    // listeners and flags an earlier test's picker left behind.
    await page?.close();
    page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.setContent(fixture);
    await page.evaluate(() => {
      window.__store = {};
      Object.defineProperty(window, "chrome", {
        configurable: true,
        value: { storage: { local: {
          get: async (key) => (key in window.__store ? { [key]: window.__store[key] } : {}),
          set: async (items) => { Object.assign(window.__store, items); },
        } } },
      });
    });
    await page.addScriptTag({ content: pickerSource });
  });

  it("builds a selector that resolves to exactly the clicked element", async () => {
    const misses = await page.evaluate(() => Array.from(document.querySelectorAll("body *"))
      .filter((element) => {
        const found = document.querySelectorAll(fullsnapBuildSelector(element));
        return found.length !== 1 || found[0] !== element;
      })
      .map((element) => element.outerHTML.slice(0, 60)));
    expect(misses).toEqual([]);
  });

  it("prefers a stable id and skips hashed ids and classes", async () => {
    expect(await page.evaluate(() => fullsnapBuildSelector(document.querySelector("#cookie-banner")))).toBe("#cookie-banner");
    expect(await page.evaluate(() => fullsnapBuildSelector(document.getElementById("r-8f3a91")))).not.toContain("8f3a91");
    expect(await page.evaluate(() => fullsnapBuildSelector(document.querySelector(".promo")))).not.toContain("css-1x9z2k");
  });

  it("hides the clicked element and remembers it for the site", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    await pick("#cookie-banner");
    expect(await display("#cookie-banner")).toBe("none");
    expect(await saved()).toEqual({ [`hidden:${await page.evaluate(() => location.hostname)}`]: ["#cookie-banner"] });
  });

  it("remembers a selector only once", async () => {
    await page.evaluate(async () => { await fullsnapRememberSelector("#cookie-banner", true); await fullsnapRememberSelector("#cookie-banner", true); });
    expect(Object.values(await saved())).toEqual([["#cookie-banner"]]);
  });

  it("does not follow links or run page handlers while picking", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    await pick("#link");
    expect(await page.evaluate(() => location.hash)).toBe("");
    expect(await page.evaluate(() => window.pageClicks)).toBe(0);
    expect(await display("#link")).toBe("none");
  });

  it("ignores html, body and its own bar", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    await page.mouse.click(500, 790);
    await page.click("#fullsnap-picker-bar");
    expect(await hiddenCount()).toBe(0);
    expect(await saved()).toEqual({});
  });

  it("undo restores the last element and forgets it", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    await pick("#cookie-banner");
    await pick("#link");
    await page.evaluate(() => document.querySelector("#fullsnap-picker-bar").shadowRoot.querySelector("[data-action=undo]").click());
    expect(await display("#link")).toBe("block");
    expect(Object.values(await saved())).toEqual([["#cookie-banner"]]);
    expect(await page.evaluate(() => document.querySelector("#link").hasAttribute("style"))).toBe(false);
    expect(await page.evaluate(() => document.querySelector("#cookie-banner").getAttribute("data-fullsnap-user-original-style"))).toBe("color: red");
  });

  it("Escape ends picking", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    await page.keyboard.press("Escape");
    await page.click("#cookie-banner");
    expect(await display("#cookie-banner")).toBe("block");
    expect(await page.evaluate(() => window.pageClicks)).toBe(1);
  });

  it("starting twice keeps a single bar", async () => {
    await page.evaluate(() => { fullsnapStartPicker(); fullsnapStartPicker(); });
    expect(await page.evaluate(() => document.querySelectorAll("#fullsnap-picker-bar").length)).toBe(1);
  });

  it("a starting capture stops an open picker and removes its bar", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    await page.evaluate(() => window.dispatchEvent(new Event("fullsnap-stop-picker")));
    expect(await page.evaluate(() => document.querySelectorAll("#fullsnap-picker-bar, #fullsnap-picker-highlight").length)).toBe(0);
    await page.click("#cookie-banner");
    expect(await display("#cookie-banner")).toBe("block");
    await page.evaluate(() => fullsnapStartPicker());
    expect(await page.evaluate(() => document.querySelectorAll("#fullsnap-picker-bar").length)).toBe(1);
    await page.waitForTimeout(4_200);
    await page.evaluate(() => fullsnapStartPicker());
    expect(await page.evaluate(() => document.querySelectorAll("#fullsnap-picker-bar").length)).toBe(1);
  });

  it("a capture right after Done removes the closing bar too", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.dispatchEvent(new Event("fullsnap-stop-picker")));
    expect(await page.evaluate(() => document.querySelectorAll("#fullsnap-picker-bar").length)).toBe(0);
  });

  it("picks an iframe as a whole and keeps the click out of it", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    await page.waitForTimeout(200);
    await pick("#chat");
    expect(await display("#chat")).toBe("none");
    expect(await page.evaluate(() => window.frameHits)).toBe(0);
    expect(Object.values(await saved())).toEqual([["#chat"]]);
  });

  it("an icon inside a button hides the button", async () => {
    await page.evaluate(() => fullsnapStartPicker());
    const box = await page.locator("#close svg").boundingBox();
    await page.mouse.click(box.x + 5, box.y + 5);
    expect(await display("#close")).toBe("none");
    expect(Object.values(await saved())).toEqual([["#close"]]);
  });

  it("the mouse wheel still scrolls the page and inner panels while picking", async () => {
    await page.evaluate(() => document.body.insertAdjacentHTML("afterbegin",
      '<div id="panel" style="position: absolute; top: 0; left: 600px; width: 300px; height: 100px; overflow: auto"><div style="height: 1000px">Long</div></div>'
      + '<div style="height: 3000px"></div>'));
    await page.evaluate(() => fullsnapStartPicker());
    await page.mouse.move(700, 50);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => document.querySelector("#panel").scrollTop)).toBeGreaterThan(0);
    await page.mouse.move(100, 600);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  });
});
