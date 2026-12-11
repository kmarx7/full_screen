import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chromium } from "playwright-core";
import { extractFunction } from "./extract-function.js";

let browser;
let page;
beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
}, 60_000);
afterAll(async () => { await browser?.close(); }, 30_000);

const injected = ["applyUserHiddenElements", "restoreUserHiddenElements", "restoreCaptureTarget"]
  .map((name) => extractFunction(name)).join("\n");
const markers = "[data-fullsnap-user-hidden], [data-fullsnap-user-original-style], [data-fullsnap-user-original-style-missing]";

describe("hiding remembered elements in the page", () => {
  beforeEach(async () => {
    await page?.close();
    page = await browser.newPage();
    await page.setContent(`<div id="cookie" style="color: red">Cookies</div><div id="chat">Chat</div><p>Body</p>`);
    await page.addScriptTag({ content: injected });
  });

  it("hides saved elements and restores their exact style", async () => {
    expect(await page.evaluate(() => applyUserHiddenElements(["#cookie", "#chat"]))).toBe(2);
    expect(await page.evaluate(() => ["#cookie", "#chat"].map((s) => getComputedStyle(document.querySelector(s)).display))).toEqual(["none", "none"]);
    await page.evaluate(() => restoreCaptureTarget());
    expect(await page.evaluate(() => document.querySelector("#cookie").getAttribute("style"))).toBe("color: red");
    expect(await page.evaluate(() => document.querySelector("#chat").hasAttribute("style"))).toBe(false);
    expect(await page.evaluate((m) => document.querySelectorAll(m).length, markers)).toBe(0);
  });

  it("restoreUserHiddenElements brings them back on its own", async () => {
    await page.evaluate(() => applyUserHiddenElements(["#cookie", "#chat"]));
    expect(await page.evaluate(() => restoreUserHiddenElements())).toBe(2);
    expect(await page.evaluate(() => document.querySelector("#chat").hasAttribute("style"))).toBe(false);
    expect(await page.evaluate(() => document.querySelector("#cookie").getAttribute("style"))).toBe("color: red");
  });

  it("skips broken or stale selectors without failing", async () => {
    expect(await page.evaluate(() => applyUserHiddenElements(["#gone", "div[", "#cookie"]))).toBe(1);
  });

  it("keeps the original style when applied twice", async () => {
    await page.evaluate(() => { applyUserHiddenElements(["#cookie"]); applyUserHiddenElements(["#cookie"]); });
    await page.evaluate(() => restoreCaptureTarget());
    expect(await page.evaluate(() => document.querySelector("#cookie").getAttribute("style"))).toBe("color: red");
  });
});

function loadApply(stored) {
  const runInTab = vi.fn(async () => [1]);
  const chrome = { storage: { local: { get: vi.fn(async (key) => (key in stored ? { [key]: stored[key] } : {})) } } };
  const applyUserHiddenElements = () => {};
  const apply = new Function("chrome", "runInTab", "applyUserHiddenElements",
    `${extractFunction("hiddenElementsKey")}\nasync ${extractFunction("loadHiddenSelectors")}\nasync ${extractFunction("applySavedHiddenElements")}\nreturn applySavedHiddenElements;`,
  )(chrome, runInTab, applyUserHiddenElements);
  return { apply, runInTab, applyUserHiddenElements };
}

describe("applying saved selectors when a capture starts", () => {
  it("does not inject anything when the site has nothing saved", async () => {
    const { apply, runInTab } = loadApply({});
    expect(await apply({ id: 7, url: "https://example.com/page" })).toBe(0);
    expect(runInTab).not.toHaveBeenCalled();
  });

  it("ignores a stored value that is not a list", async () => {
    const { apply, runInTab } = loadApply({ "hidden:example.com": "#cookie" });
    expect(await apply({ id: 7, url: "https://example.com/page" })).toBe(0);
    expect(runInTab).not.toHaveBeenCalled();
  });

  it("injects into the top frame with the saved selectors", async () => {
    const { apply, runInTab, applyUserHiddenElements } = loadApply({ "hidden:example.com": ["#cookie"] });
    await apply({ id: 7, url: "https://example.com/page" });
    expect(runInTab).toHaveBeenCalledWith(7, applyUserHiddenElements, [["#cookie"]], 0);
  });
});
