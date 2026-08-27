const pngButton = document.querySelector("#pngButton");
const a4Button = document.querySelector("#a4Button");
const pdfButton = document.querySelector("#pdfButton");
const progress = document.querySelector("#progress");
const progressText = document.querySelector("#progressText");
const progressPercent = document.querySelector("#progressPercent");
const progressBar = document.querySelector("#progressBar");
const message = document.querySelector("#message");
const stopButton = document.querySelector("#stopButton");
const stopButtonText = document.querySelector("#stopButtonText");
const openFolderButton = document.querySelector("#openFolderButton");

let stopRequested = false;
let lastDownloadId = null;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.windowId) throw new Error("현재 탭에 접근할 수 없습니다.");
  if (!/^https?:/i.test(tab.url ?? "")) throw new Error("일반 웹페이지에서만 캡처할 수 있습니다.");
  return tab;
}

async function initialize() {
  try {
    const tab = await currentTab();
    document.querySelector("#pageTitle").textContent = tab.title || "제목 없는 페이지";
    document.querySelector("#pageHost").textContent = new URL(tab.url).hostname;
  } catch (error) {
    showMessage(error.message);
    setBusy(true);
  }
}

function setBusy(busy) {
  pngButton.disabled = busy;
  a4Button.disabled = busy;
  pdfButton.disabled = busy;
}

function showProgress(label, percent) {
  progress.hidden = false;
  progressText.textContent = label;
  progressPercent.textContent = `${percent}%`;
  progressBar.style.width = `${percent}%`;
}

function showMessage(text, success = false) {
  message.hidden = false;
  message.textContent = text;
  message.classList.toggle("success", success);
}

function hideFeedback() {
  message.hidden = true;
  progress.hidden = true;
}

async function runInTab(tabId, func, args = []) {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  if (!result) throw new Error("페이지에서 캡처 정보를 읽지 못했습니다.");
  return result.result;
}

function prepareScrollableArea() {
  const marker = "data-fullsnap-capture-target";
  document.querySelectorAll(`[${marker}]`).forEach((element) => element.removeAttribute(marker));

  const root = document.scrollingElement || document.documentElement;
  const candidates = Array.from(document.querySelectorAll("body *")).filter((element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    const scrollable = /(auto|scroll)/.test(`${style.overflowY} ${style.overflow}`);
    const rect = element.getBoundingClientRect();
    return scrollable && element.scrollHeight > element.clientHeight + 80 && rect.width > 240 && rect.height > 180;
  });

  const score = (element) => {
    const rect = element.getBoundingClientRect();
    return element.scrollHeight * Math.min(rect.width, innerWidth) * Math.min(rect.height / innerHeight, 1);
  };
  const nested = candidates.sort((a, b) => score(b) - score(a))[0];
  const rootScrollable = root.scrollHeight > innerHeight + 80;
  const target = nested && (!rootScrollable || score(nested) > root.scrollHeight * innerWidth * 0.6) ? nested : root;

  document.querySelector("#fullsnap-capture-style")?.remove();
  const captureStyle = document.createElement("style");
  captureStyle.id = "fullsnap-capture-style";
  captureStyle.textContent = `
    html, body, [data-fullsnap-capture-target], [data-fullsnap-capture-target] * {
      scrollbar-width: none !important;
    }
    html::-webkit-scrollbar,
    body::-webkit-scrollbar,
    [data-fullsnap-capture-target]::-webkit-scrollbar,
    [data-fullsnap-capture-target] *::-webkit-scrollbar {
      width: 0 !important;
      height: 0 !important;
      display: none !important;
    }
  `;
  (document.head || document.documentElement).appendChild(captureStyle);

  target.setAttribute(marker, "true");
  const isRoot = target === root || target === document.documentElement || target === document.body;
  if (isRoot) window.scrollTo(0, 0); else target.scrollTop = 0;
  const rect = isRoot ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : target.getBoundingClientRect();

  return {
    isRoot,
    title: document.title || "fullsnap",
    viewportWidth: innerWidth,
    viewportHeight: innerHeight,
    left: Math.max(0, rect.left),
    top: Math.max(0, rect.top),
    width: Math.min(rect.width, innerWidth - Math.max(0, rect.left)),
    visibleHeight: Math.min(rect.height, innerHeight - Math.max(0, rect.top)),
    totalHeight: isRoot ? root.scrollHeight : target.scrollHeight,
  };
}

async function scrollCaptureTarget(top) {
  const target = document.querySelector("[data-fullsnap-capture-target]");
  if (!target) throw new Error("캡처 영역을 찾을 수 없습니다.");
  const root = document.scrollingElement || document.documentElement;
  const isRoot = target === root || target === document.documentElement || target === document.body;
  if (isRoot) window.scrollTo({ top, behavior: "instant" }); else target.scrollTo({ top, behavior: "instant" });
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise((resolve) => setTimeout(resolve, 420));
  return isRoot ? window.scrollY : target.scrollTop;
}

function suppressRepeatedPositionedElements() {
  const target = document.querySelector("[data-fullsnap-capture-target]");
  if (!target) return 0;

  const marker = "data-fullsnap-suppressed-positioned";
  const originalStyle = "data-fullsnap-original-style";
  const missingStyle = "data-fullsnap-original-style-missing";
  let suppressedCount = 0;

  for (const element of document.querySelectorAll("body *")) {
    if (!(element instanceof HTMLElement)) continue;
    if (element === target || element.contains(target)) continue;
    if (element.hasAttribute(marker)) continue;

    const style = getComputedStyle(element);
    if (style.position !== "fixed" && style.position !== "sticky") continue;
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;

    const rect = element.getBoundingClientRect();
    const visible = rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight;
    const overlaySized = rect.height <= innerHeight * 0.5 || rect.width <= innerWidth * 0.5;
    if (!visible || rect.width <= 0 || rect.height <= 0 || !overlaySized) continue;

    const inlineStyle = element.getAttribute("style");
    if (inlineStyle === null) element.setAttribute(missingStyle, "true");
    else element.setAttribute(originalStyle, inlineStyle);
    element.setAttribute(marker, "true");
    element.style.setProperty("visibility", "hidden", "important");
    suppressedCount += 1;
  }

  return suppressedCount;
}

function restoreCaptureTarget() {
  const target = document.querySelector("[data-fullsnap-capture-target]");
  if (target) {
    const root = document.scrollingElement || document.documentElement;
    if (target === root || target === document.documentElement || target === document.body) window.scrollTo(0, 0);
    else target.scrollTop = 0;
    target.removeAttribute("data-fullsnap-capture-target");
  }

  for (const element of document.querySelectorAll("[data-fullsnap-suppressed-positioned]")) {
    if (!(element instanceof HTMLElement)) continue;
    if (element.hasAttribute("data-fullsnap-original-style-missing")) element.removeAttribute("style");
    else element.setAttribute("style", element.getAttribute("data-fullsnap-original-style") ?? "");
    element.removeAttribute("data-fullsnap-suppressed-positioned");
    element.removeAttribute("data-fullsnap-original-style");
    element.removeAttribute("data-fullsnap-original-style-missing");
  }
  document.querySelector("#fullsnap-capture-style")?.remove();
}

function safeFilename(value) {
  return value.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 80) || "fullsnap";
}

function imageFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("화면 이미지를 처리하지 못했습니다."));
    image.src = dataUrl;
  });
}

function canvasBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("PNG 파일을 만들지 못했습니다.")), "image/png"));
}

async function downloadCanvas(canvas, filename) {
  const blob = await canvasBlob(canvas);
  return downloadBlob(blob, filename);
}

async function downloadBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const downloadId = await chrome.downloads.download({ url: objectUrl, filename, saveAs: false });
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
  return downloadId;
}

function beginCaptureControls() {
  stopRequested = false;
  stopButton.hidden = false;
  stopButton.disabled = true;
  stopButtonText.textContent = "여기까지 저장";
}

function endCaptureControls() {
  stopButton.hidden = true;
  stopButton.disabled = true;
}

async function capturePageCanvases(tab, onPartReady, preferredScale = 1, options = {}) {
  const suppressPositionedFromFirstFrame = options.suppressPositionedFromFirstFrame === true;
  beginCaptureControls();
  showProgress("스크롤 영역 분석 중", 3);
  const metrics = await runInTab(tab.id, prepareScrollableArea);
  if (!metrics || metrics.totalHeight <= 0 || metrics.width <= 0 || metrics.visibleHeight <= 0) {
    throw new Error("캡처 가능한 스크롤 영역이 없습니다.");
  }

  const estimatedScreens = Math.max(1, Math.ceil(metrics.totalHeight / metrics.visibleHeight));
  const maxScrollTop = Math.max(0, metrics.totalHeight - metrics.visibleHeight);
  const maxCaptureAttempts = estimatedScreens * 3 + 10;

  let scale = 1;
  let sourceScale = 1;
  let wasDownscaled = false;
  let outputWidth = 0;
  let outputHeight = 0;
  let canvases = [];
  const maxPartHeight = 28_000;
  let completedCss = 0;
  let nextPartToFlush = 0;
  let suppressedPositionedCount = 0;

  function canvasForPart(partIndex) {
    if (!canvases[partIndex]) {
      const canvas = document.createElement("canvas");
      canvas.width = outputWidth;
      canvas.height = Math.min(maxPartHeight, outputHeight - partIndex * maxPartHeight);
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      canvases[partIndex] = canvas;
    }
    return canvases[partIndex];
  }

  let index = 0;
  while (completedCss < metrics.totalHeight && index < maxCaptureAttempts) {
    const requestedTop = Math.min(completedCss, maxScrollTop);
    let actualTop = await runInTab(tab.id, scrollCaptureTarget, [requestedTop]);

    // Some pages snap or asynchronously adjust their scroll position. Retry the
    // first uncovered row so a jump can never leave a black band in the output.
    if (actualTop > completedCss + 2) {
      actualTop = await runInTab(tab.id, scrollCaptureTarget, [completedCss]);
    }
    if (actualTop > completedCss + 2) {
      throw new Error("페이지가 캡처 위치를 건너뛰어 연속 이미지를 만들 수 없습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    }

    if (index > 0 || suppressPositionedFromFirstFrame) {
      suppressedPositionedCount += await runInTab(tab.id, suppressRepeatedPositionedElements);
    }
    await delay(180);
    const screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const image = await imageFromDataUrl(screenshot);

    if (index === 0) {
      sourceScale = image.width / metrics.viewportWidth;
      const maxTotalPixels = 96_000_000;
      const maxWidth = 16_384;
      const safeAreaScale = Math.sqrt(maxTotalPixels / (metrics.width * metrics.totalHeight));
      const safeWidthScale = maxWidth / metrics.width;
      // Streamed parts retain the requested readable scale regardless of total page height.
      scale = onPartReady
        ? Math.min(sourceScale, preferredScale, safeWidthScale)
        : Math.min(sourceScale, safeAreaScale, safeWidthScale);
      wasDownscaled = scale < sourceScale - 0.01;
      outputWidth = Math.round(metrics.width * scale);
      outputHeight = Math.round(metrics.totalHeight * scale);
    }

    const previousCompletedCss = completedCss;
    const visibleStart = Math.max(actualTop, completedCss);
    const visibleEnd = Math.min(actualTop + metrics.visibleHeight, metrics.totalHeight);
    if (visibleEnd > visibleStart) {
      let sourceY = (metrics.top + visibleStart - actualTop) * sourceScale;
      let destinationY = Math.round(visibleStart * scale);
      let remaining = Math.round((visibleEnd - visibleStart) * scale);
      while (remaining > 0) {
        const partIndex = Math.floor(destinationY / maxPartHeight);
        const localY = destinationY - partIndex * maxPartHeight;
        const canvas = canvasForPart(partIndex);
        const height = Math.min(remaining, canvas.height - localY);
        const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
        const sourceHeight = height * sourceScale / scale;
        context.drawImage(
          image,
          Math.round(metrics.left * sourceScale),
          sourceY,
          Math.round(metrics.width * sourceScale),
          sourceHeight,
          0,
          localY,
          outputWidth,
          height,
        );
        sourceY += sourceHeight;
        destinationY += height;
        remaining -= height;
      }
      completedCss = visibleEnd;
      stopButton.disabled = false;
    }

    if (completedCss <= previousCompletedCss + 0.5 && !stopRequested) {
      throw new Error("스크롤이 다음 캡처 위치로 이동하지 않았습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    }

    if (onPartReady) {
      const completedOutput = Math.floor(completedCss * scale);
      while ((nextPartToFlush + 1) * maxPartHeight <= completedOutput) {
        await onPartReady(canvases[nextPartToFlush], nextPartToFlush, metrics, { outputWidth, outputHeight, scale });
        canvases[nextPartToFlush] = null;
        nextPartToFlush += 1;
      }
    }
    const screenTotal = Math.max(estimatedScreens, index + 1);
    const percent = Math.min(94, Math.round((completedCss / metrics.totalHeight) * 90) + 4);
    showProgress(`화면 ${index + 1}/${screenTotal} 캡처 중`, percent);
    if (stopRequested) break;
    index += 1;
  }

  if (!stopRequested && completedCss < metrics.totalHeight - 0.5) {
    throw new Error("페이지 전체를 연속으로 캡처하지 못했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
  }

  await runInTab(tab.id, restoreCaptureTarget);
  const wasStopped = stopRequested && completedCss < metrics.totalHeight;
  if (wasStopped) outputHeight = Math.max(1, Math.round(completedCss * scale));
  const partCount = Math.ceil(outputHeight / maxPartHeight);

  if (onPartReady) {
    while (nextPartToFlush < partCount) {
      const isLast = nextPartToFlush === partCount - 1;
      let canvas = canvasForPart(nextPartToFlush);
      const requiredHeight = isLast ? outputHeight - nextPartToFlush * maxPartHeight : maxPartHeight;
      if (canvas.height !== requiredHeight) {
        const cropped = document.createElement("canvas");
        cropped.width = outputWidth;
        cropped.height = requiredHeight;
        const croppedContext = cropped.getContext("2d", { alpha: false, willReadFrequently: true });
        croppedContext.fillStyle = "#ffffff";
        croppedContext.fillRect(0, 0, cropped.width, cropped.height);
        croppedContext.drawImage(canvas, 0, 0);
        canvas = cropped;
      }
      await onPartReady(canvas, nextPartToFlush, metrics, { outputWidth, outputHeight, scale });
      canvases[nextPartToFlush] = null;
      nextPartToFlush += 1;
    }
    canvases = [];
  } else if (wasStopped) {
    const requiredCount = Math.ceil(outputHeight / maxPartHeight);
    canvases = canvases.slice(0, requiredCount);
    const lastIndex = canvases.length - 1;
    const lastHeight = outputHeight - lastIndex * maxPartHeight;
    if (canvases[lastIndex].height !== lastHeight) {
      const cropped = document.createElement("canvas");
      cropped.width = outputWidth;
      cropped.height = lastHeight;
      const croppedContext = cropped.getContext("2d", { alpha: false, willReadFrequently: true });
      croppedContext.fillStyle = "#ffffff";
      croppedContext.fillRect(0, 0, cropped.width, cropped.height);
      croppedContext.drawImage(canvases[lastIndex], 0, 0);
      canvases[lastIndex] = cropped;
    }
  }
  return { canvases, metrics, outputWidth, outputHeight, scale, wasDownscaled, wasStopped, partCount, suppressedPositionedCount };
}

async function capturePng() {
  hideFeedback();
  setBusy(true);
  let tab;
  try {
    tab = await currentTab();
    let savedPartCount = 0;
    const capture = await capturePageCanvases(tab, async (canvas, index, metrics) => {
      showProgress(`PNG ${index + 1}번 조각 저장 중`, 96);
      const partNumber = String(index + 1).padStart(3, "0");
      lastDownloadId = await downloadCanvas(canvas, `FullSnap/${safeFilename(metrics.title)}-part-${partNumber}.png`);
      savedPartCount += 1;
    });
    const { wasDownscaled, wasStopped, suppressedPositionedCount } = capture;
    showProgress("완료", 100);
    const resolutionNote = wasDownscaled ? " 브라우저 메모리 한도에 맞춰 해상도를 자동 조정했습니다." : "";
    const fixedElementNote = suppressedPositionedCount > 0 ? ` 반복되는 고정 요소 ${suppressedPositionedCount}개를 제거했습니다.` : "";
    const resultMessage = wasStopped
      ? `요청한 위치까지 PNG ${savedPartCount}개로 저장했습니다.`
      : (savedPartCount > 1 ? `페이지가 길어 PNG ${savedPartCount}개로 나누어 저장했습니다.` : "전체 영역을 고화질 PNG로 저장했습니다.");
    showMessage(resultMessage + fixedElementNote + resolutionNote, true);
  } catch (error) {
    if (tab?.id) await runInTab(tab.id, restoreCaptureTarget).catch(() => undefined);
    showMessage(error instanceof Error ? error.message : "캡처 중 오류가 발생했습니다.");
  } finally {
    endCaptureControls();
    setBusy(false);
  }
}

function renderCanvasSlice(canvases, outputWidth, startY, sliceHeight) {
  const slice = document.createElement("canvas");
  slice.width = outputWidth;
  slice.height = sliceHeight;
  const context = slice.getContext("2d", { alpha: false, willReadFrequently: true });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, outputWidth, sliceHeight);

  let sourceTop = 0;
  for (const canvas of canvases) {
    const sourceBottom = sourceTop + canvas.height;
    const overlapTop = Math.max(startY, sourceTop);
    const overlapBottom = Math.min(startY + sliceHeight, sourceBottom);
    if (overlapBottom > overlapTop) {
      const height = overlapBottom - overlapTop;
      context.drawImage(canvas, 0, overlapTop - sourceTop, outputWidth, height, 0, overlapTop - startY, outputWidth, height);
    }
    sourceTop = sourceBottom;
    if (sourceTop >= startY + sliceHeight) break;
  }
  return slice;
}

function findNaturalSliceHeight(canvas, startY, idealHeight, scale = 1) {
  const remaining = canvas.height - startY;
  if (remaining <= idealHeight) return remaining;

  const minimumHeight = Math.max(1, Math.floor(idealHeight * 0.78));
  const searchStart = startY + minimumHeight;
  const searchEnd = Math.min(canvas.height, startY + idealHeight);
  const searchHeight = searchEnd - searchStart;
  if (searchHeight <= 0) return Math.min(idealHeight, remaining);

  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  let pixels;
  try {
    pixels = context.getImageData(0, searchStart, canvas.width, searchHeight).data;
  } catch {
    return Math.min(idealHeight, remaining);
  }

  const left = Math.floor(canvas.width * 0.12);
  const right = Math.max(left + 1, Math.ceil(canvas.width * 0.88));
  const sampleStep = Math.max(2, Math.round(4 * scale));
  const samplesPerRow = Math.max(1, Math.ceil((right - left) / sampleStep));
  const allowedInk = Math.max(1, Math.floor(samplesPerRow * 0.006));
  const requiredBlankRows = Math.max(6, Math.round(8 * scale));
  let blankRows = 0;

  for (let y = searchHeight - 1; y >= 0; y -= 1) {
    let ink = 0;
    for (let x = left; x < right; x += sampleStep) {
      const offset = (y * canvas.width + x) * 4;
      const red = pixels[offset];
      const green = pixels[offset + 1];
      const blue = pixels[offset + 2];
      const alpha = pixels[offset + 3];
      const luminance = (red * 299 + green * 587 + blue * 114) / 1000;
      const colorSpread = Math.max(red, green, blue) - Math.min(red, green, blue);
      if (alpha > 20 && (luminance < 238 || colorSpread > 20)) ink += 1;
      if (ink > allowedInk) break;
    }

    if (ink <= allowedInk) blankRows += 1;
    else blankRows = 0;

    if (blankRows >= requiredBlankRows) {
      const bandMiddle = y + Math.floor(blankRows / 2);
      return Math.max(minimumHeight, searchStart + bandMiddle - startY);
    }
  }

  return Math.min(idealHeight, remaining);
}

function createA4PdfWriter(baseName) {
  const JsPdf = globalThis.jspdf?.jsPDF;
  if (!JsPdf) throw new Error("PDF 생성 모듈을 불러오지 못했습니다. 확장 프로그램을 새로고침해 주세요.");

  const maxPagesPerFile = 40;
  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const marginMm = 8;
  const contentWidthMm = pageWidthMm - marginMm * 2;
  const contentHeightMm = pageHeightMm - marginMm * 2;
  let pdf = null;
  let pagesInFile = 0;
  let totalPages = 0;
  let fileCount = 0;

  function ensurePdf() {
    if (!pdf) pdf = new JsPdf({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    return pdf;
  }

  async function saveCurrentFile() {
    if (!pdf || pagesInFile === 0) return;
    fileCount += 1;
    showProgress(`A4 PDF ${fileCount}번 파일 저장 중`, 96);
    const partNumber = String(fileCount).padStart(3, "0");
    lastDownloadId = await downloadBlob(pdf.output("blob"), `FullSnap/${baseName}-A4-part-${partNumber}.pdf`);
    pdf = null;
    pagesInFile = 0;
    await delay(0);
  }

  async function addCanvas(canvas, capture) {
    const pagePixelHeight = Math.max(1, Math.floor(capture.outputWidth * contentHeightMm / contentWidthMm));
    const minimumLastPageHeight = Math.floor(pagePixelHeight * 0.28);
    let startY = 0;

    while (startY < canvas.height) {
      if (pagesInFile >= maxPagesPerFile) await saveCurrentFile();
      const remaining = canvas.height - startY;
      let idealHeight = Math.min(pagePixelHeight, remaining);
      if (remaining > pagePixelHeight && remaining - pagePixelHeight < minimumLastPageHeight) {
        idealHeight = Math.max(Math.floor(pagePixelHeight * 0.72), remaining - minimumLastPageHeight);
      }
      const sliceHeight = findNaturalSliceHeight(canvas, startY, idealHeight, capture.scale);
      const slice = renderCanvasSlice([canvas], capture.outputWidth, startY, sliceHeight);
      const renderedHeightMm = sliceHeight / capture.outputWidth * contentWidthMm;
      const activePdf = ensurePdf();
      if (pagesInFile > 0) activePdf.addPage("a4", "portrait");
      activePdf.addImage(slice, "PNG", marginMm, marginMm, contentWidthMm, renderedHeightMm, undefined, "FAST");
      slice.width = 1;
      slice.height = 1;
      pagesInFile += 1;
      totalPages += 1;
      showProgress(`A4 PDF ${totalPages}페이지 생성 중`, 95);
      await delay(0);
      startY += sliceHeight;
    }
    canvas.width = 1;
    canvas.height = 1;
  }

  async function finish() {
    await saveCurrentFile();
    return { fileCount, totalPages };
  }

  return { addCanvas, finish };
}

async function captureA4Pdf() {
  hideFeedback();
  setBusy(true);
  let tab;
  try {
    tab = await currentTab();
    const writer = createA4PdfWriter(safeFilename(tab.title || "fullsnap"));
    const capture = await capturePageCanvases(
      tab,
      async (canvas, _index, _metrics, captureInfo) => writer.addCanvas(canvas, captureInfo),
      1.25,
      { suppressPositionedFromFirstFrame: true },
    );
    const { fileCount, totalPages } = await writer.finish();
    showProgress("완료", 100);
    showMessage(`${capture.wasStopped ? "요청한 위치까지" : "전체 영역을"} 고화질 A4 PDF ${fileCount}개·총 ${totalPages}페이지로 저장했습니다. 반복 UI와 스크롤바를 제거하고 내용 사이에서 페이지를 나눴습니다.`, true);
    openFolderButton.hidden = false;
  } catch (error) {
    if (tab?.id) await runInTab(tab.id, restoreCaptureTarget).catch(() => undefined);
    showMessage(error instanceof Error ? error.message : "A4 PDF를 만들지 못했습니다.");
  } finally {
    endCaptureControls();
    setBusy(false);
  }
}

async function prepareAndPrint() {
  const root = document.scrollingElement || document.documentElement;
  const candidates = Array.from(document.querySelectorAll("body *")).filter((element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    return /(auto|scroll)/.test(`${style.overflowY} ${style.overflow}`) && element.scrollHeight > element.clientHeight + 80;
  });
  const target = candidates.sort((a, b) => (b.scrollHeight * b.clientWidth) - (a.scrollHeight * a.clientWidth))[0] || root;
  const original = target.getAttribute("style");
  for (let top = 0; top < target.scrollHeight; top += Math.max(400, target.clientHeight * 0.8)) {
    target.scrollTop = top;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  target.scrollTop = 0;
  target.style.setProperty("height", "auto", "important");
  target.style.setProperty("max-height", "none", "important");
  target.style.setProperty("overflow", "visible", "important");
  const printStyle = document.createElement("style");
  printStyle.id = "fullsnap-print-style";
  printStyle.textContent = "@media print{html,body{height:auto!important;overflow:visible!important}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}}";
  document.head.appendChild(printStyle);
  const restore = () => {
    if (original === null) target.removeAttribute("style"); else target.setAttribute("style", original);
    printStyle.remove();
  };
  window.addEventListener("afterprint", restore, { once: true });
  setTimeout(() => { window.print(); setTimeout(restore, 1500); }, 150);
}

async function printPdf() {
  hideFeedback();
  setBusy(true);
  try {
    const tab = await currentTab();
    showProgress("PDF 인쇄 화면 준비 중", 30);
    await runInTab(tab.id, prepareAndPrint);
    showProgress("인쇄 창에서 PDF로 저장하세요", 100);
    showMessage("인쇄 대상에서 ‘PDF로 저장’을 선택하세요. 복잡한 내부 스크롤 페이지는 PNG 저장이 더 정확합니다.", true);
  } catch (error) {
    showMessage(error instanceof Error ? error.message : "PDF 인쇄를 시작하지 못했습니다.");
  } finally {
    setBusy(false);
  }
}

pngButton.addEventListener("click", capturePng);
a4Button.addEventListener("click", captureA4Pdf);
pdfButton.addEventListener("click", printPdf);
stopButton.addEventListener("click", () => {
  stopRequested = true;
  stopButton.disabled = true;
  stopButtonText.textContent = "현재 위치까지 정리 중…";
  showProgress("현재 위치까지 저장 준비 중", Number.parseInt(progressPercent.textContent, 10) || 3);
});
openFolderButton.addEventListener("click", () => {
  if (typeof lastDownloadId === "number") chrome.downloads.show(lastDownloadId);
  else chrome.downloads.showDefaultFolder();
});
initialize();
