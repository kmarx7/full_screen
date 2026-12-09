// Manual integration check: node extension/tests/verify-live.mjs <url> <output-dir>
// Uses the shipped capture/PDF pipeline, bridging Chrome APIs to a test browser.
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const [url, outputDir] = process.argv.slice(2);
if (!url || !outputDir) throw new Error("Provide a page URL and output directory.");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const target = await context.newPage();
  await target.goto(url, { waitUntil: "networkidle" });
  const title = await target.title();
  const runner = await context.newPage();
  const saves = [];
  runner.on("download", (download) => {
    saves.push(download.saveAs(resolve(outputDir, download.suggestedFilename())));
  });
  await runner.exposeFunction("executeInTarget", (source, args) => target.evaluate(
    ({ source, args }) => (0, eval)(`(${source})`)(...args), { source, args },
  ));
  await runner.exposeFunction("captureTarget", async (options) => {
    const bytes = await target.screenshot({ type: options.format, ...(options.format === "jpeg" ? { quality: options.quality } : {}) });
    return `data:image/${options.format};base64,${bytes.toString("base64")}`;
  });
  await runner.setContent(await readFile(new URL("../popup.html", import.meta.url), "utf8"));
  await runner.evaluate(({ url, title }) => {
    globalThis.chrome = {
      runtime: {
        getManifest: () => ({ version: "test" }),
        sendMessage: (message, callback) => captureTarget(message.options)
          .then((dataUrl) => callback({ ok: true, dataUrl }))
          .catch((error) => callback({ ok: false, error: error.message })),
      },
      tabs: { query: async () => [{ id: 1, windowId: 1, url, title }] },
      scripting: {
        executeScript: async ({ func, args = [] }) => [{ frameId: 0, result: await executeInTarget(func.toString(), args) }],
      },
      downloads: {
        download: async ({ url, filename }) => {
          const link = document.createElement("a");
          link.href = url;
          link.download = filename.split("/").pop();
          link.click();
          return 1;
        },
      },
    };
  }, { url, title });
  await runner.addScriptTag({ path: resolve("extension/vendor/jspdf.umd.min.js") });
  await runner.addScriptTag({ path: resolve("extension/popup.js") });
  const downloaded = runner.waitForEvent("download", { timeout: 120_000 });
  await runner.evaluate(() => captureA4Pdf());
  const result = await runner.locator("#message").textContent();
  console.log(result);
  if (!await runner.locator("#message").evaluate((element) => element.classList.contains("success"))) {
    throw new Error(result);
  }
  await downloaded;
  await Promise.all(saves);
} finally {
  await browser.close();
}
