const pngButton = document.querySelector("#pngButton");
const pdfButton = document.querySelector("#pdfButton");
const progress = document.querySelector("#progress");
const progressText = document.querySelector("#progressText");
const progressPercent = document.querySelector("#progressPercent");
const progressBar = document.querySelector("#progressBar");
const message = document.querySelector("#message");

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

function restoreCaptureTarget() {
  const target = document.querySelector("[data-fullsnap-capture-target]");
  if (!target) return;
  const root = document.scrollingElement || document.documentElement;
  if (target === root || target === document.documentElement || target === document.body) window.scrollTo(0, 0);
  else target.scrollTop = 0;
  target.removeAttribute("data-fullsnap-capture-target");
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
  const objectUrl = URL.createObjectURL(blob);
  await chrome.downloads.download({ url: objectUrl, filename, saveAs: true });
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

async function capturePng() {
  hideFeedback();
  setBusy(true);
  let tab;
  try {
    tab = await currentTab();
    showProgress("스크롤 영역 분석 중", 3);
    const metrics = await runInTab(tab.id, prepareScrollableArea);
    if (!metrics || metrics.totalHeight <= 0 || metrics.width <= 0) throw new Error("캡처 가능한 스크롤 영역이 없습니다.");

    const positions = [];
    const step = Math.max(1, Math.floor(metrics.visibleHeight));
    for (let top = 0; top < metrics.totalHeight; top += step) positions.push(Math.min(top, Math.max(0, metrics.totalHeight - step)));
    const uniquePositions = [...new Set(positions)].sort((a, b) => a - b);

    let scale = 1;
    let outputWidth = 0;
    let outputHeight = 0;
    let canvases = [];
    const maxPartHeight = 28_000;
    let completedCss = 0;

    for (let index = 0; index < uniquePositions.length; index += 1) {
      const top = uniquePositions[index];
      const actualTop = await runInTab(tab.id, scrollCaptureTarget, [top]);
      await delay(180);
      const screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      const image = await imageFromDataUrl(screenshot);

      if (index === 0) {
        scale = image.width / metrics.viewportWidth;
        outputWidth = Math.round(metrics.width * scale);
        outputHeight = Math.round(metrics.totalHeight * scale);
        if (outputWidth > 16_384) throw new Error("출력 이미지 너비가 브라우저 한도를 초과합니다.");
        if (outputWidth * outputHeight > 220_000_000) throw new Error("페이지가 너무 깁니다. 화면 배율을 낮춘 뒤 다시 시도해 주세요.");
        const partCount = Math.ceil(outputHeight / maxPartHeight);
        canvases = Array.from({ length: partCount }, (_, partIndex) => {
          const canvas = document.createElement("canvas");
          canvas.width = outputWidth;
          canvas.height = Math.min(maxPartHeight, outputHeight - partIndex * maxPartHeight);
          return canvas;
        });
      }

      const visibleStart = Math.max(actualTop, completedCss);
      const visibleEnd = Math.min(actualTop + metrics.visibleHeight, metrics.totalHeight);
      if (visibleEnd > visibleStart) {
        let sourceY = Math.round((metrics.top + visibleStart - actualTop) * scale);
        let destinationY = Math.round(visibleStart * scale);
        let remaining = Math.round((visibleEnd - visibleStart) * scale);
        while (remaining > 0) {
          const partIndex = Math.floor(destinationY / maxPartHeight);
          const localY = destinationY - partIndex * maxPartHeight;
          const height = Math.min(remaining, canvases[partIndex].height - localY);
          const context = canvases[partIndex].getContext("2d", { alpha: false });
          context.drawImage(image, Math.round(metrics.left * scale), sourceY, outputWidth, height, 0, localY, outputWidth, height);
          sourceY += height;
          destinationY += height;
          remaining -= height;
        }
        completedCss = visibleEnd;
      }
      const percent = Math.min(94, Math.round(((index + 1) / uniquePositions.length) * 90) + 4);
      showProgress(`화면 ${index + 1}/${uniquePositions.length} 캡처 중`, percent);
    }

    await runInTab(tab.id, restoreCaptureTarget);
    showProgress("PNG 파일 생성 중", 97);
    const base = safeFilename(metrics.title);
    for (let index = 0; index < canvases.length; index += 1) {
      const suffix = canvases.length > 1 ? `-${index + 1}of${canvases.length}` : "";
      await downloadCanvas(canvases[index], `FullSnap/${base}${suffix}.png`);
    }
    showProgress("완료", 100);
    showMessage(canvases.length > 1 ? `페이지가 길어 PNG ${canvases.length}개로 나누어 저장했습니다.` : "전체 영역을 고화질 PNG로 저장했습니다.", true);
  } catch (error) {
    if (tab?.id) await runInTab(tab.id, restoreCaptureTarget).catch(() => undefined);
    showMessage(error instanceof Error ? error.message : "캡처 중 오류가 발생했습니다.");
  } finally {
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
pdfButton.addEventListener("click", printPdf);
initialize();
