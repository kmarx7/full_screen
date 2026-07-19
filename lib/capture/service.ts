import serverlessChromium from "@sparticuz/chromium";
import { chromium, type BrowserContext, type LaunchOptions } from "playwright-core";
import { VIEWPORTS } from "./constants";
import type { CaptureRequest, CaptureResult } from "./types";
import { assertPublicUrl, normalizeUrl } from "./url-security";
import { CaptureError } from "./errors";
import { saveCapture } from "./storage";

const timeout = Number(process.env.CAPTURE_TIMEOUT_MS ?? 30_000);
const maxHeight = Number(process.env.CAPTURE_MAX_PAGE_HEIGHT ?? 30_000);

async function secureContext(context: BrowserContext) {
  await context.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (!["http:", "https:", "data:", "blob:"].includes(requestUrl.protocol)) return route.abort("blockedbyclient");
    if (["data:", "blob:"].includes(requestUrl.protocol)) return route.continue();
    try { await assertPublicUrl(requestUrl); return route.continue(); } catch { return route.abort("blockedbyclient"); }
  });
}

export async function capturePage(input: CaptureRequest): Promise<CaptureResult> {
  const target = normalizeUrl(input.url);
  await assertPublicUrl(target);
  const viewport = VIEWPORTS[input.viewport];
  const launchOptions: LaunchOptions = process.env.VERCEL
    ? {
        args: serverlessChromium.args,
        executablePath: await serverlessChromium.executablePath(),
        headless: true,
      }
    : { headless: true };
  const browser = await chromium.launch(launchOptions);
  try {
    const context = await browser.newContext({ viewport, deviceScaleFactor: input.quality, colorScheme: "light", acceptDownloads: false });
    await secureContext(context);
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    await page.goto(target.href, { waitUntil: "domcontentloaded", timeout });
    await page.waitForLoadState("networkidle", { timeout: Math.min(timeout, 10_000) }).catch(() => undefined);
    await page.evaluate(async () => {
      await document.fonts.ready;
      const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      for (let y = 0; y < document.documentElement.scrollHeight; y += Math.max(500, innerHeight * 0.8)) { window.scrollTo(0, y); await delay(100); }
      await Promise.all(Array.from(document.images).map((img) => img.complete ? img.decode?.().catch(() => undefined) : new Promise<void>((resolve) => { img.addEventListener("load", () => resolve(), { once: true }); img.addEventListener("error", () => resolve(), { once: true }); })));
      window.scrollTo(0, 0);
    });
    await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}html{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}" });
    await page.waitForTimeout(500);
    const dimensions = await page.evaluate(() => ({ width: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0), height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0) }));
    if (dimensions.height > maxHeight) throw new CaptureError("PAGE_TOO_LONG", `페이지가 너무 깁니다. 현재 최대 ${maxHeight.toLocaleString()}px까지 지원합니다.`, 422);

    let buffer: Buffer;
    if (input.format === "png") {
      buffer = await page.screenshot({ type: "png", fullPage: true, animations: "disabled", caret: "hide", scale: "device" });
    } else {
      await page.emulateMedia({ media: "screen" });
      buffer = await page.pdf({ printBackground: true, preferCSSPageSize: true, width: `${dimensions.width}px`, height: `${dimensions.height}px`, margin: { top: 0, right: 0, bottom: 0, left: 0 }, tagged: true });
    }
    const stored = await saveCapture(buffer, input.format);
    return { id: stored.id, path: stored.filePath, mimeType: input.format === "png" ? "image/png" : "application/pdf", filename: `fullsnap-${stored.id.slice(0, 8)}.${input.format}`, format: input.format, width: dimensions.width * (input.format === "png" ? input.quality : 1), height: dimensions.height * (input.format === "png" ? input.quality : 1) };
  } finally { await browser.close(); }
}
