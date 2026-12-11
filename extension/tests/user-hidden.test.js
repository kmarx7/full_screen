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
    expect(await page.evaluate(() => restoreUserHiddenElements())).toBe(2);
    expect(await page.evaluate(() => document.querySelector("#cookie").getAttribute("style"))).toBe("color: red");
    expect(await page.evaluate(() => document.querySelector("#chat").hasAttribute("style"))).toBe(false);
    expect(await page.evaluate((m) => document.querySelectorAll(m).length, markers)).toBe(0);
  });

  it("the capture's start-up cleanup leaves user-hidden elements hidden", async () => {
    // resolveCaptureContext() runs restoreCaptureTarget() before measuring the
    // page; it must not bring back what was hidden for this capture.
    await page.evaluate(() => applyUserHiddenElements(["#cookie"]));
    await page.evaluate(() => restoreCaptureTarget());
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#cookie")).display)).toBe("none");
  });

  it("stops a picker that is still open so its bar is not captured", async () => {
    await page.evaluate(() => {
      window.stopped = 0;
      window.addEventListener("fullsnap-stop-picker", () => { window.stopped += 1; });
      applyUserHiddenElements(["#cookie"]);
    });
    expect(await page.evaluate(() => window.stopped)).toBe(1);
  });

  it("skips broken or stale selectors without failing", async () => {
    expect(await page.evaluate(() => applyUserHiddenElements(["#gone", "div[", "#cookie"]))).toBe(1);
  });

  it("skips a saved selector that now matches several elements", async () => {
    // Selectors were unique when picked; several matches mean the page differs
    // (another path on the same site) and hiding them could drop real content.
    await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", "<p>More</p>"));
    expect(await page.evaluate(() => applyUserHiddenElements(["body > p", "#chat"]))).toBe(1);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("p")).display)).toBe("block");
  });

  it("keeps the original style when applied twice", async () => {
    await page.evaluate(() => { applyUserHiddenElements(["#cookie"]); applyUserHiddenElements(["#cookie"]); });
    await page.evaluate(() => restoreUserHiddenElements());
    expect(await page.evaluate(() => document.querySelector("#cookie").getAttribute("style"))).toBe("color: red");
  });
});

function loadApply(stored) {
  const runInTab = vi.fn(async () => [1]);
  const chrome = { storage: { local: { get: vi.fn(async (key) => (key in stored ? { [key]: stored[key] } : {})) } } };
  const applyUserHiddenElements = () => {};
  const restoreUserHiddenElements = () => {};
  const restoreCaptureTarget = () => {};
  const withTimeout = (promise) => promise;
  const { apply, restore, applied } = new Function("chrome", "runInTab", "applyUserHiddenElements", "restoreUserHiddenElements", "restoreCaptureTarget", "withTimeout",
    `let activeCaptureFrameId = 0;\nlet userHiddenApplied = false;\n${extractFunction("hiddenElementsKey")}\nasync ${extractFunction("loadHiddenSelectors")}\nasync ${extractFunction("applySavedHiddenElements")}\nasync ${extractFunction("restoreCaptureFrames")}
    return { apply: applySavedHiddenElements, restore: restoreCaptureFrames, applied: () => userHiddenApplied };`,
  )(chrome, runInTab, applyUserHiddenElements, restoreUserHiddenElements, restoreCaptureTarget, withTimeout);
  return { apply, restore, applied, runInTab, applyUserHiddenElements, restoreUserHiddenElements };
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

  it("brings remembered elements back after the capture, in the top frame", async () => {
    const { apply, restore, runInTab, restoreUserHiddenElements } = loadApply({ "hidden:example.com": ["#cookie"] });
    await apply({ id: 7, url: "https://example.com/page" });
    await restore(7);
    expect(runInTab).toHaveBeenCalledWith(7, restoreUserHiddenElements, [], 0);
  });

  it("injects no restore for sites with nothing saved", async () => {
    const { apply, restore, runInTab, restoreUserHiddenElements, applied } = loadApply({});
    await apply({ id: 7, url: "https://example.com/page" });
    await restore(7);
    expect(applied()).toBe(false);
    expect(runInTab).not.toHaveBeenCalledWith(7, restoreUserHiddenElements, [], 0);
  });
});
