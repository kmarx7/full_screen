import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright-core";
import { extractFunction } from "./extract-function.js";

const sources = ["a4PagePixelHeight", "findPageBreak", "createA4PdfWriter"].map(extractFunction).join("\n");
const findPageBreak = new Function(`${extractFunction("findPageBreak")}\nreturn findPageBreak;`)();

// Build an RGBA strip from a per-pixel grey value.
function strip(width, height, grey) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) pixels.fill(grey(x, y), (y * width + x) * 4, (y * width + x) * 4 + 4);
  }
  return pixels;
}
const texture = (x, y) => ((x * 7 + y * 13) % 5) * 50;

describe("findPageBreak", () => {
  it("cuts inside the lowest blank gap", () => {
    const pixels = strip(60, 200, (x, y) => ((y >= 40 && y < 60) || (y >= 100 && y < 120) ? 255 : texture(x, y)));
    const row = findPageBreak(pixels, 60, 200);
    expect(row).toBeGreaterThan(100);
    expect(row).toBeLessThanOrEqual(120);
  });

  it("uses the full page when the boundary is already blank", () => {
    expect(findPageBreak(strip(60, 200, (x, y) => (y >= 180 ? 255 : texture(x, y))), 60, 200)).toBe(200);
  });

  it("uses the full page when there is no gap, as inside a tall photo", () => {
    expect(findPageBreak(strip(60, 200, texture), 60, 200)).toBe(200);
  });

  it("accepts a gap crossed by vertical borders and coloured columns", () => {
    const pixels = strip(60, 200, (x, y) => (y >= 100 && y < 140 ? (x < 20 ? 90 : 255) : texture(x, y)));
    const row = findPageBreak(pixels, 60, 200);
    expect(row).toBeGreaterThan(100);
    expect(row).toBeLessThanOrEqual(140);
  });
});

describe("A4 PDF pages", () => {
  let browser;
  let page;
  beforeAll(async () => {
    browser = await chromium.launch({ channel: "chrome" });
    page = await browser.newPage();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 30_000);

  // Feed the writer canvases and record where each PDF page starts and ends.
  const paginate = (partHeights, draw) => page.evaluate(async ({ sources, partHeights, draw }) => {
    const pages = [];
    let covered = 0;
    class FakePdf {
      addPage() {}
      setFillColor() {}
      addImage(_bytes, _type, _x, y, width, height) { this.image = { y, width, height }; }
      rect(x, y, width) {
        // The bottom mask starts where the page's content ends.
        if (x === 0 && width === 210 && y > 0) {
          const height = Math.round((y - 8) / 194 * 1940);
          pages.push({ start: covered, height });
          covered += height;
        }
      }
      output() { return new Blob(); }
    }
    globalThis.jspdf = { jsPDF: FakePdf };
    const writer = new Function("showProgress", "delay", "canvasBlob", "downloadBlob",
      `${sources}\nreturn createA4PdfWriter("test");`)(
      () => {}, async () => {}, (canvas) => new Promise((done) => canvas.toBlob(done, "image/jpeg")), async () => 1,
    );
    const paint = new Function("context", "top", draw);
    let top = 0;
    for (const height of partHeights) {
      const canvas = document.createElement("canvas");
      canvas.width = 1940;
      canvas.height = height;
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 1940, height);
      paint(context, top);
      await writer.addCanvas(canvas);
      top += height;
    }
    const result = await writer.finish();
    return { pages, result };
  }, { sources, partHeights, draw });

  // 300px striped blocks separated by 100px of white.
  const blocks = `for (let i = 0; i < 60; i += 1) for (let x = 0; x < 1940; x += 20) {
    context.fillStyle = x % 40 ? "#000" : "#c33";
    for (let y = 0; y < 300; y += 10) context.fillRect(x + y % 20, i * 400 + y - top, 10, 10);
  }`;

  it("never splits a block, covers every row, and leaves no near-empty page between parts", async () => {
    const { pages, result } = await paginate([6000, 6000, 1300], blocks);
    expect(pages.reduce((sum, { height }) => sum + height, 0)).toBe(13_300);
    expect(result.totalPages).toBe(pages.length);
    for (const { start, height } of pages.slice(0, -1)) {
      expect((start + height) % 400).toBeGreaterThanOrEqual(300);
      expect(height).toBeGreaterThanOrEqual(2810 * 0.75);
      expect(height).toBeLessThanOrEqual(2810);
    }
  });

  it("fills every page but the last when the content has no gaps", async () => {
    const { pages } = await paginate([6000, 6000], `for (let y = 0; y < 6000; y += 4) for (let x = 0; x < 1940; x += 20) {
      context.fillStyle = (x + y + top) % 40 < 20 ? "#000" : "#c33"; context.fillRect(x + y % 20, y, 10, 4);
    }`);
    expect(pages.map(({ height }) => height)).toEqual([2810, 2810, 2810, 2810, 760]);
  });
});
