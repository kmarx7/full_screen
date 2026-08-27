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
    const accessChallenge = await page.evaluate(() => {
      const title = document.title.toLowerCase();
      const text = (document.body?.innerText ?? "").slice(0, 10_000).toLowerCase();
      const hasChallengeFrame = Array.from(document.querySelectorAll("iframe")).some((frame) =>
        /challenges\.cloudflare\.com|captcha|turnstile/i.test(frame.src),
      );
      return hasChallengeFrame
        || title.includes("just a moment")
        || text.includes("verifying you are human")
        || (text.includes("verifying") && text.includes("cloudflare"));
    });
    if (accessChallenge) {
      throw new CaptureError(
        "ACCESS_CHALLENGE",
        "로그인 또는 보안 확인이 필요한 페이지입니다. 로그인된 현재 탭에서 FullSnap Chrome 확장 프로그램을 사용해 주세요.",
        422,
      );
    }
    const scrollPreparation = await page.evaluate(async () => {
      await document.fonts.ready;
      const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const root = (document.scrollingElement ?? document.documentElement) as HTMLElement;
      const candidates = Array.from(document.querySelectorAll("body *")).filter((element): element is HTMLElement => {
        if (!(element instanceof HTMLElement)) return false;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        const scrollable = /(auto|scroll)/.test(`${style.overflowY} ${style.overflow}`);
        return scrollable && element.scrollHeight > element.clientHeight + 80 && rect.width > 240 && rect.height > 180;
      });
      const score = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        return element.scrollHeight * Math.min(rect.width, innerWidth) * Math.min(rect.height / innerHeight, 1);
      };
      const nested = candidates.sort((a, b) => score(b) - score(a))[0];
      const rootScrollable = root.scrollHeight > innerHeight + 80;
      const target = nested && (!rootScrollable || score(nested) > root.scrollHeight * innerWidth * 0.6) ? nested : root;
      const isRoot = target === root || target === document.documentElement || target === document.body;

      // Trigger content that is loaded only as the document or an app-style inner panel scrolls.
      let y = 0;
      let iterations = 0;
      while (y < target.scrollHeight && iterations < 200) {
        if (isRoot) window.scrollTo(0, y); else target.scrollTo(0, y);
        await delay(100);
        y += Math.max(500, (isRoot ? innerHeight : target.clientHeight) * 0.8);
        iterations += 1;
      }
      await Promise.all(Array.from(document.images).map((img) => img.complete ? img.decode?.().catch(() => undefined) : new Promise<void>((resolve) => { img.addEventListener("load", () => resolve(), { once: true }); img.addEventListener("error", () => resolve(), { once: true }); })));

      const targetHeight = target.scrollHeight;
      if (isRoot) {
        window.scrollTo(0, 0);
      } else {
        target.scrollTop = 0;
        const targetWidth = target.getBoundingClientRect().width;
        target.style.setProperty("width", `${targetWidth}px`, "important");
        target.style.setProperty("height", `${targetHeight}px`, "important");
        target.style.setProperty("max-height", "none", "important");
        target.style.setProperty("overflow", "visible", "important");
        target.style.setProperty("contain", "none", "important");
        target.style.setProperty("flex", "none", "important");

        // Fixed-height app shells otherwise continue clipping the expanded panel.
        let ancestor = target.parentElement;
        while (ancestor) {
          ancestor.style.setProperty("height", "auto", "important");
          ancestor.style.setProperty("max-height", "none", "important");
          ancestor.style.setProperty("overflow", "visible", "important");
          ancestor.style.setProperty("contain", "none", "important");
          const position = getComputedStyle(ancestor).position;
          if (position === "fixed" || position === "sticky") ancestor.style.setProperty("position", "relative", "important");
          ancestor = ancestor.parentElement;
        }
        document.documentElement.style.setProperty("height", "auto", "important");
        document.body.style.setProperty("min-height", `${targetHeight}px`, "important");
        window.scrollTo(0, 0);
      }
      await delay(150);
      return { mode: isRoot ? "document" : "nested", targetHeight, candidateCount: candidates.length };
    });
    await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}html{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}" });
    await page.waitForTimeout(500);
    const dimensions = await page.evaluate(() => ({ width: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0), height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0) }));
    console.info("Capture dimensions", { url: target.origin, ...scrollPreparation, ...dimensions });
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
