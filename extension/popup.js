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
const hideElementsButton = document.querySelector("#hideElementsButton");
const hiddenSummary = document.querySelector("#hiddenSummary");
const hiddenCount = document.querySelector("#hiddenCount");
const resetHiddenButton = document.querySelector("#resetHiddenButton");

let stopRequested = false;
let activeCaptureFrameId = 0;
// Set when this capture hid remembered elements, so only then a restore is injected.
let userHiddenApplied = false;
let lastVisibleCaptureStartedAt = 0;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, timeoutMs, message) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.windowId) throw new Error("현재 탭에 접근할 수 없습니다.");
  if (!/^https?:/i.test(tab.url ?? "")) throw new Error("일반 웹페이지에서만 캡처할 수 있습니다.");
  return tab;
}

async function initialize() {
  try {
    document.querySelector("#extensionVersion").textContent = `현재 탭 전체 캡처 · v${chrome.runtime.getManifest().version}`;
    const tab = await currentTab();
    document.querySelector("#pageTitle").textContent = tab.title || "제목 없는 페이지";
    document.querySelector("#pageHost").textContent = new URL(tab.url).hostname;
    await renderHiddenSummary(new URL(tab.url).hostname).catch(() => undefined);
  } catch (error) {
    showMessage(error.message);
    setBusy(true);
  }
}

function setBusy(busy) {
  pngButton.disabled = busy;
  a4Button.disabled = busy;
  pdfButton.disabled = busy;
  hideElementsButton.disabled = busy;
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

async function runInTab(tabId, func, args = [], frameId = 0) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const execution = chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func, args });
      const [result] = await withTimeout(execution, 4_000, "페이지 스크립트 응답 시간이 초과되었습니다.");
      if (!result) throw new Error("페이지에서 캡처 정보를 읽지 못했습니다.");
      return result.result;
    } catch (error) {
      lastError = error;
      if (attempt === 0) await delay(250);
    }
  }
  throw lastError;
}

async function runInAllFrames(tabId, func, args = []) {
  return withTimeout(
    chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func, args }),
    6_000,
    "페이지 프레임 분석 시간이 초과되었습니다.",
  );
}

async function waitForCaptureLayout() {
  const pendingImages = Array.from(document.images).filter((image) => !image.complete);
  if (pendingImages.length > 0) {
    await Promise.race([
      Promise.allSettled(pendingImages.map((image) => image.decode?.() ?? new Promise((resolve) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", resolve, { once: true });
      }))),
      new Promise((resolve) => setTimeout(resolve, 12_000)),
    ]);
  }
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function analyzeScrollableArea() {
  const root = document.scrollingElement || document.documentElement;
  const candidates = Array.from(document.querySelectorAll("body, body *")).filter((element) => {
    if (!(element instanceof HTMLElement)) return false;
    const rect = element.getBoundingClientRect();
    if (element.scrollHeight <= element.clientHeight + 80 || rect.width <= 240 || rect.height <= 180) return false;

    const originalTop = element.scrollTop;
    const maxTop = element.scrollHeight - element.clientHeight;
    const probeTop = originalTop < maxTop ? Math.min(maxTop, originalTop + 1) : Math.max(0, originalTop - 1);
    element.scrollTo({ top: probeTop, behavior: "instant" });
    const canScroll = Math.abs(element.scrollTop - originalTop) > 0;
    element.scrollTo({ top: originalTop, behavior: "instant" });
    return canScroll;
  });
  const score = (element) => {
    const rect = element.getBoundingClientRect();
    const visibleWidth = Math.min(rect.width, innerWidth);
    const visibleHeight = Math.min(rect.height, innerHeight);
    const scrollDistance = element.scrollHeight - element.clientHeight;
    const largePanelBonus = rect.width >= innerWidth * 0.35 && rect.height >= innerHeight * 0.5 ? 3 : 1;
    const kaggleNotebookBonus = /(^|\.)kaggle\.com$/i.test(location.hostname)
      && rect.left < innerWidth * 0.7
      && rect.right > innerWidth * 0.35
      && rect.height >= innerHeight * 0.45 ? 3 : 1;
    const smallPanelPenalty = rect.height < innerHeight * 0.35 ? 0.1 : 1;
    return scrollDistance * visibleWidth * visibleHeight * largePanelBonus * kaggleNotebookBonus * smallPanelPenalty;
  };
  const nested = candidates.sort((a, b) => score(b) - score(a))[0];
  const rootScrollable = root.scrollHeight > innerHeight + 80;
  const rootScore = Math.max(0, root.scrollHeight - innerHeight) * innerWidth * innerHeight;
  const target = nested && (!rootScrollable || score(nested) > rootScore * 0.6) ? nested : root;
  const isRoot = target === root;
  const rect = isRoot ? { width: innerWidth, height: innerHeight } : target.getBoundingClientRect();
  const visibleHeight = isRoot ? innerHeight : Math.min(rect.height, innerHeight - Math.max(0, rect.top));
  const totalHeight = isRoot ? root.scrollHeight : target.scrollHeight;

  return {
    frameUrl: location.href,
    isTopFrame: window === window.top,
    width: Math.min(rect.width, innerWidth),
    visibleHeight,
    totalHeight,
    scrollDistance: Math.max(0, totalHeight - visibleHeight),
  };
}

function visibleIframeRects() {
  return Array.from(document.querySelectorAll("iframe")).map((frame) => {
    const rect = frame.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(innerWidth, rect.right);
    const bottom = Math.min(innerHeight, rect.bottom);
    return {
      src: frame.src,
      title: frame.title,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      left,
      top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
    };
  }).filter((frame) => frame.width > 240 && frame.height > 180);
}

function urlsReferToSameFrame(left, right) {
  try {
    const first = new URL(left);
    const second = new URL(right);
    first.hash = "";
    second.hash = "";
    return first.href === second.href;
  } catch {
    return left === right;
  }
}

function urlsShareOrigin(left, right) {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
}

async function resolveCaptureContext(tabId) {
  // Clear an abandoned run's leftovers in every frame before measuring anything.
  // Elements it left hidden would otherwise skew scrollHeight and the frame scores.
  await runInAllFrames(tabId, restoreCaptureTarget).catch(() => undefined);

  // Image-only modals often omit intrinsic image dimensions. Wait until those
  // images establish their layout so scrollHeight does not change mid-capture.
  await runInAllFrames(tabId, waitForCaptureLayout).catch(() => undefined);

  let analyses;
  try {
    analyses = await runInAllFrames(tabId, analyzeScrollableArea);
  } catch {
    analyses = [];
  }

  const iframeRects = await runInTab(tabId, visibleIframeRects).catch(() => []);
  const notebookFrameRect = iframeRects.find((frame) => /notebook/i.test(frame.title));
  const candidates = analyses.flatMap((injection) => {
    const analysis = injection.result;
    if (!analysis || analysis.width <= 0 || analysis.visibleHeight <= 0 || analysis.totalHeight <= 0) return [];
    if (injection.frameId === 0) {
      return [{ frameId: 0, analysis, outerFrameRect: null, score: analysis.totalHeight * analysis.width }];
    }

    const outerFrameRect = iframeRects.find((frame) => urlsReferToSameFrame(frame.src, analysis.frameUrl))
      ?? iframeRects.find((frame) => urlsShareOrigin(frame.src, analysis.frameUrl))
      ?? (/kaggleusercontent\.com$/i.test(new URL(analysis.frameUrl).hostname) ? notebookFrameRect : null)
      ?? (iframeRects.length === 1 ? iframeRects[0] : null);
    if (!outerFrameRect || analysis.scrollDistance <= 80) return [];
    const visibleWidth = Math.min(analysis.width, outerFrameRect.width);
    const visibleHeight = Math.min(analysis.visibleHeight, outerFrameRect.height);
    const notebookBoost = /notebook/i.test(outerFrameRect.title) ? 4 : 1;
    const score = analysis.totalHeight * visibleWidth * Math.min(1, visibleHeight / Math.max(1, analysis.visibleHeight)) * notebookBoost;
    return [{ frameId: injection.frameId, analysis, outerFrameRect, score }];
  });

  const selected = candidates.sort((a, b) => b.score - a.score)[0] ?? { frameId: 0, outerFrameRect: null };
  const metrics = await runInTab(tabId, prepareScrollableArea, [selected.outerFrameRect], selected.frameId);
  return { frameId: selected.frameId, metrics };
}

function prepareScrollableArea(outerFrameRect = null) {
  const marker = "data-fullsnap-capture-target";

  // A previous run can end without restoring the page: restoreCaptureFrames()
  // abandons the restore script after 1.5s. Every suppress helper skips elements
  // that already carry the suppression marker, so leftovers would stay hidden for
  // this entire capture and the page would be captured blank. Clear them first.
  // This repeats restoreCaptureTarget() because injected functions are serialized
  // one at a time and cannot call each other in the page.
  for (const element of document.querySelectorAll("[data-fullsnap-suppressed-positioned]")) {
    if (!(element instanceof HTMLElement)) continue;
    if (element.hasAttribute("data-fullsnap-original-style-missing")) element.removeAttribute("style");
    else element.setAttribute("style", element.getAttribute("data-fullsnap-original-style") ?? "");
    element.removeAttribute("data-fullsnap-suppressed-positioned");
    element.removeAttribute("data-fullsnap-original-style");
    element.removeAttribute("data-fullsnap-original-style-missing");
  }
  for (const element of document.querySelectorAll("[data-fullsnap-probe-top], [data-fullsnap-probe-scroll]")) {
    element.removeAttribute("data-fullsnap-probe-top");
    element.removeAttribute("data-fullsnap-probe-scroll");
  }
  document.querySelectorAll(`[${marker}]`).forEach((element) => element.removeAttribute(marker));

  // Recover expanded response cards if an earlier popup closed before cleanup.
  for (const element of document.querySelectorAll("[data-fullsnap-expanded-card]")) {
    const saved = JSON.parse(element.getAttribute("data-fullsnap-expanded-card"));
    element.removeAttribute("data-fullsnap-expanded-card");
    element.scrollTo({ top: saved.top, left: saved.left, behavior: "instant" });
  }

  const root = document.scrollingElement || document.documentElement;
  const candidates = Array.from(document.querySelectorAll("body, body *")).filter((element) => {
    if (!(element instanceof HTMLElement)) return false;
    const rect = element.getBoundingClientRect();
    if (element.scrollHeight <= element.clientHeight + 80 || rect.width <= 240 || rect.height <= 180) return false;

    const originalTop = element.scrollTop;
    const maxTop = element.scrollHeight - element.clientHeight;
    const probeTop = originalTop < maxTop ? Math.min(maxTop, originalTop + 1) : Math.max(0, originalTop - 1);
    element.scrollTo({ top: probeTop, behavior: "instant" });
    const canScroll = Math.abs(element.scrollTop - originalTop) > 0;
    element.scrollTo({ top: originalTop, behavior: "instant" });
    return canScroll;
  });

  const score = (element) => {
    const rect = element.getBoundingClientRect();
    const visibleWidth = Math.min(rect.width, innerWidth);
    const visibleHeight = Math.min(rect.height, innerHeight);
    const scrollDistance = element.scrollHeight - element.clientHeight;
    const largePanelBonus = rect.width >= innerWidth * 0.35 && rect.height >= innerHeight * 0.5 ? 3 : 1;
    const kaggleNotebookBonus = /(^|\.)kaggle\.com$/i.test(location.hostname)
      && rect.left < innerWidth * 0.7
      && rect.right > innerWidth * 0.35
      && rect.height >= innerHeight * 0.45 ? 3 : 1;
    const smallPanelPenalty = rect.height < innerHeight * 0.35 ? 0.1 : 1;
    return scrollDistance * visibleWidth * visibleHeight * largePanelBonus * kaggleNotebookBonus * smallPanelPenalty;
  };
  const nested = candidates.sort((a, b) => score(b) - score(a))[0];
  const rootScrollable = root.scrollHeight > innerHeight + 80;
  const rootScore = Math.max(0, root.scrollHeight - innerHeight) * innerWidth * innerHeight;
  const target = nested && (!rootScrollable || score(nested) > rootScore * 0.6) ? nested : root;

  // Google Forms renders all text responses, but clips each list at 400px.
  // Expand these in-flow lists before measuring the document. Keep this scoped
  // to Forms analytics: arbitrary app panels may virtualize or load on scroll.
  if (location.hostname === "docs.google.com" && /^\/forms\/.*\/viewanalytics\/?$/.test(location.pathname)) {
    const cards = Array.from(target.querySelectorAll("div")).filter((element) => {
      const style = getComputedStyle(element);
      return /^(auto|scroll)$/.test(style.overflowY)
        && (style.position === "static" || style.position === "relative")
        && element.clientWidth > 240 && element.clientHeight > 60
        && element.scrollHeight > element.clientHeight + 1;
    });
    for (const element of cards) {
      element.setAttribute("data-fullsnap-expanded-card", JSON.stringify({
        top: element.scrollTop, left: element.scrollLeft,
      }));
    }
  }

  document.querySelector("#fullsnap-capture-style")?.remove();
  const captureStyle = document.createElement("style");
  captureStyle.id = "fullsnap-capture-style";
  captureStyle.textContent = `
    [data-fullsnap-expanded-card] {
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
    }
    html, body, [data-fullsnap-capture-target], [data-fullsnap-capture-target] * {
      scrollbar-width: none !important;
    }
    [data-fullsnap-capture-target] {
      overflow-x: hidden !important;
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
  // A fixed-height body can scroll independently of document.scrollingElement.
  const isRoot = target === root;
  if (isRoot) window.scrollTo({ top: 0, behavior: "instant" });
  else target.scrollTo({ top: 0, behavior: "instant" });
  const rect = isRoot ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : target.getBoundingClientRect();
  const frameLeft = outerFrameRect?.left ?? 0;
  const frameTop = outerFrameRect?.top ?? 0;
  const frameWidth = outerFrameRect?.width ?? innerWidth;
  const frameHeight = outerFrameRect?.height ?? innerHeight;
  const localLeft = Math.max(0, rect.left);
  const localTop = Math.max(0, rect.top);

  return {
    isRoot,
    title: document.title || "fullsnap",
    viewportWidth: outerFrameRect?.viewportWidth ?? innerWidth,
    viewportHeight: outerFrameRect?.viewportHeight ?? innerHeight,
    left: frameLeft + localLeft,
    top: frameTop + localTop,
    width: Math.min(rect.width, innerWidth - localLeft, frameWidth - localLeft),
    visibleHeight: Math.min(rect.height, innerHeight - localTop, frameHeight - localTop),
    totalHeight: isRoot ? root.scrollHeight : target.scrollHeight,
    clientHeight: isRoot ? innerHeight : target.clientHeight,
  };
}

async function scrollCaptureTarget(top) {
  const target = document.querySelector("[data-fullsnap-capture-target]");
  if (!target) throw new Error("캡처 영역을 찾을 수 없습니다.");
  const root = document.scrollingElement || document.documentElement;
  const isRoot = target === root;
  if (isRoot) window.scrollTo({ top, behavior: "instant" }); else target.scrollTo({ top, behavior: "instant" });
  // A nested requestAnimationFrame can be throttled indefinitely on some
  // image-heavy modals while the extension popup owns focus.
  await new Promise((resolve) => setTimeout(resolve, 450));
  const totalHeight = isRoot ? root.scrollHeight : target.scrollHeight;
  const clientHeight = isRoot ? innerHeight : target.clientHeight;
  return {
    top: isRoot ? window.scrollY : target.scrollTop,
    totalHeight,
    clientHeight,
    maxScrollTop: Math.max(0, totalHeight - clientHeight),
  };
}

function captureVisibleTabOnce(tab, captureOptions) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Chrome 화면 캡처가 4초 안에 응답하지 않았습니다."));
    }, 4_000);

    chrome.runtime.sendMessage({
      type: "fullsnap:capture-visible-tab",
      windowId: tab.windowId,
      options: captureOptions,
    }, (response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      const apiError = chrome.runtime.lastError;
      if (apiError) reject(new Error(apiError.message));
      else if (!response?.ok) reject(new Error(response?.error || "Chrome에서 화면 이미지를 반환하지 않았습니다."));
      else resolve(response.dataUrl);
    });
  });
}

async function captureVisibleTabWithRetry(tab, format = "png", quality = 100, onRetry) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const captureOptions = format === "jpeg" ? { format, quality } : { format: "png" };
      const elapsed = performance.now() - lastVisibleCaptureStartedAt;
      if (elapsed < 800) await delay(800 - elapsed);
      lastVisibleCaptureStartedAt = performance.now();
      return await captureVisibleTabOnce(tab, captureOptions);
    } catch (error) {
      lastError = error;
      if (attempt === 0) {
        onRetry?.();
        await delay(800);
      }
    }
  }
  throw lastError;
}

// Sticky content (product photos, table headers) has its own place in the page,
// so release it there instead of hiding it. Fixed UI, and sticky bars pinned to
// the bottom such as chat inputs, only float over the page and are hidden.
function suppressRepeatedPositionedElements(hidePinned = true) {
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

    const pinnedToBottom = style.bottom !== "auto" && style.top === "auto";
    const release = style.position === "sticky" && target.contains(element) && !pinnedToBottom;
    if (!release && !hidePinned) continue;

    const inlineStyle = element.getAttribute("style");
    if (inlineStyle === null) element.setAttribute(missingStyle, "true");
    else element.setAttribute(originalStyle, inlineStyle);
    element.setAttribute(marker, "true");
    if (release) {
      // Relative keeps the same layout box and still anchors absolute children.
      element.style.setProperty("position", "relative", "important");
      element.style.setProperty("inset", "auto", "important");
    } else {
      element.style.setProperty("visibility", "hidden", "important");
    }
    suppressedCount += 1;
  }

  return suppressedCount;
}

function suppressCustomScrollbars() {
  const target = document.querySelector("[data-fullsnap-capture-target]");
  if (!target) return 0;

  const marker = "data-fullsnap-suppressed-positioned";
  const originalStyle = "data-fullsnap-original-style";
  const missingStyle = "data-fullsnap-original-style-missing";
  const selectors = [
    "[role='scrollbar']",
    "[class*='scrollbar' i]",
    "[class*='scroll-bar' i]",
    "[data-testid*='scrollbar' i]",
    "[data-testid*='scroll-bar' i]",
  ];
  let suppressedCount = 0;

  for (const element of target.querySelectorAll(selectors.join(","))) {
    if (!(element instanceof HTMLElement) || element.hasAttribute(marker)) continue;
    const rect = element.getBoundingClientRect();
    const horizontalBar = rect.width >= 120 && rect.height > 0 && rect.height <= 40;
    const verticalBar = rect.height >= 120 && rect.width > 0 && rect.width <= 40;
    if (!horizontalBar && !verticalBar) continue;

    const inlineStyle = element.getAttribute("style");
    if (inlineStyle === null) element.setAttribute(missingStyle, "true");
    else element.setAttribute(originalStyle, inlineStyle);
    element.setAttribute(marker, "true");
    element.style.setProperty("visibility", "hidden", "important");
    suppressedCount += 1;
  }

  return suppressedCount;
}

function suppressTopFrameOverlays(captureRect) {
  const marker = "data-fullsnap-suppressed-positioned";
  const originalStyle = "data-fullsnap-original-style";
  const missingStyle = "data-fullsnap-original-style-missing";
  const captureRight = captureRect.left + captureRect.width;
  const captureBottom = captureRect.top + captureRect.height;
  let suppressedCount = 0;

  for (const element of document.querySelectorAll("body *")) {
    if (!(element instanceof HTMLElement) || element instanceof HTMLIFrameElement || element.hasAttribute(marker)) continue;
    const style = getComputedStyle(element);
    if (style.position !== "fixed" && style.position !== "sticky") continue;
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;

    const rect = element.getBoundingClientRect();
    const overlapsCapture = rect.right > captureRect.left
      && rect.bottom > captureRect.top
      && rect.left < captureRight
      && rect.top < captureBottom;
    const overlaySized = rect.height <= innerHeight * 0.5 || rect.width <= innerWidth * 0.5;
    if (!overlapsCapture || !overlaySized || rect.width <= 0 || rect.height <= 0) continue;

    const inlineStyle = element.getAttribute("style");
    if (inlineStyle === null) element.setAttribute(missingStyle, "true");
    else element.setAttribute(originalStyle, inlineStyle);
    element.setAttribute(marker, "true");
    element.style.setProperty("visibility", "hidden", "important");
    suppressedCount += 1;
  }

  return suppressedCount;
}

function suppressStationaryInteractiveOverlays(currentScrollTop) {
  const target = document.querySelector("[data-fullsnap-capture-target]");
  if (!target) return 0;

  const marker = "data-fullsnap-suppressed-positioned";
  const originalStyle = "data-fullsnap-original-style";
  const missingStyle = "data-fullsnap-original-style-missing";
  const probeTop = "data-fullsnap-probe-top";
  const probeScroll = "data-fullsnap-probe-scroll";
  const targetRect = target.getBoundingClientRect();
  let suppressedCount = 0;

  for (const element of document.querySelectorAll("body *")) {
    if (!(element instanceof HTMLElement) || element === target || element.contains(target) || element.hasAttribute(marker)) continue;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;

    const rect = element.getBoundingClientRect();
    const overlapsTarget = rect.right > targetRect.left
      && rect.bottom > targetRect.top
      && rect.left < targetRect.right
      && rect.top < targetRect.bottom;
    const toolbarShape = rect.width >= Math.min(320, targetRect.width * 0.35)
      && rect.height >= 24
      && rect.height <= 180;
    const interactiveCount = element.querySelectorAll("button, a, [role='button']").length;
    if (!overlapsTarget || !toolbarShape || interactiveCount < 2) continue;

    const previousTop = Number.parseFloat(element.getAttribute(probeTop) ?? "NaN");
    const previousScroll = Number.parseFloat(element.getAttribute(probeScroll) ?? "NaN");
    const movedThroughDocument = Number.isFinite(previousScroll) && Math.abs(currentScrollTop - previousScroll) > 80;
    const stayedOnScreen = Number.isFinite(previousTop) && Math.abs(rect.top - previousTop) < 4;

    if (movedThroughDocument && stayedOnScreen) {
      const inlineStyle = element.getAttribute("style");
      if (inlineStyle === null) element.setAttribute(missingStyle, "true");
      else element.setAttribute(originalStyle, inlineStyle);
      element.setAttribute(marker, "true");
      element.style.setProperty("visibility", "hidden", "important");
      suppressedCount += 1;
      continue;
    }

    element.setAttribute(probeTop, String(rect.top));
    element.setAttribute(probeScroll, String(currentScrollTop));
  }

  return suppressedCount;
}

function restoreCaptureTarget() {
  const target = document.querySelector("[data-fullsnap-capture-target]");
  if (target) {
    const root = document.scrollingElement || document.documentElement;
    if (target === root) window.scrollTo({ top: 0, behavior: "instant" });
    else target.scrollTo({ top: 0, behavior: "instant" });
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
  for (const element of document.querySelectorAll("[data-fullsnap-probe-top], [data-fullsnap-probe-scroll]")) {
    element.removeAttribute("data-fullsnap-probe-top");
    element.removeAttribute("data-fullsnap-probe-scroll");
  }
  document.querySelector("#fullsnap-capture-style")?.remove();
  for (const element of document.querySelectorAll("[data-fullsnap-expanded-card]")) {
    const saved = JSON.parse(element.getAttribute("data-fullsnap-expanded-card"));
    element.removeAttribute("data-fullsnap-expanded-card");
    element.scrollTo({ top: saved.top, left: saved.left, behavior: "instant" });
  }
}

function hiddenElementsKey(hostname) {
  return `hidden:${hostname}`;
}

async function loadHiddenSelectors(hostname) {
  const key = hiddenElementsKey(hostname);
  const stored = (await chrome.storage.local.get(key))[key];
  return Array.isArray(stored) ? stored.filter((entry) => typeof entry === "string") : [];
}

// Elements the user removed with the picker (picker.js), applied in the top
// frame before a capture. Uses the same markers as the picker.
function applyUserHiddenElements(selectors) {
  // A picker left open (or its closing bar) would otherwise be captured.
  window.dispatchEvent(new Event("fullsnap-stop-picker"));
  let hidden = 0;
  for (const selector of selectors) {
    let elements;
    try {
      elements = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    // Each selector matched exactly one element when it was picked. More than
    // one now means a different page on the same site: leave them visible.
    if (elements.length !== 1) continue;
    for (const element of elements) {
      if (!(element instanceof HTMLElement)) continue;
      if (!element.hasAttribute("data-fullsnap-user-hidden")) {
        if (element.hasAttribute("style")) element.setAttribute("data-fullsnap-user-original-style", element.getAttribute("style"));
        else element.setAttribute("data-fullsnap-user-original-style-missing", "");
        element.setAttribute("data-fullsnap-user-hidden", "");
        element.style.setProperty("display", "none", "important");
      }
      hidden += 1;
    }
  }
  return hidden;
}

function restoreUserHiddenElements() {
  let restored = 0;
  for (const element of document.querySelectorAll("[data-fullsnap-user-hidden]")) {
    element.getAttribute("style"); // flush Chrome's lazy inline-style write first
    if (element.hasAttribute("data-fullsnap-user-original-style-missing")) element.removeAttribute("style");
    else element.setAttribute("style", element.getAttribute("data-fullsnap-user-original-style") ?? "");
    element.removeAttribute("data-fullsnap-user-hidden");
    element.removeAttribute("data-fullsnap-user-original-style");
    element.removeAttribute("data-fullsnap-user-original-style-missing");
    restored += 1;
  }
  return restored;
}

// Empty for sites with nothing remembered, so their messages stay as before.
function userHiddenNote(count) {
  return count > 0 ? ` 지정한 요소 ${count}개를 빼고 저장했습니다.` : "";
}

async function applySavedHiddenElements(tab) {
  const selectors = await loadHiddenSelectors(new URL(tab.url).hostname);
  if (selectors.length === 0) return 0;
  userHiddenApplied = true;
  return runInTab(tab.id, applyUserHiddenElements, [selectors], 0);
}

async function renderHiddenSummary(hostname) {
  const count = (await loadHiddenSelectors(hostname)).length;
  hiddenSummary.hidden = count === 0;
  hiddenCount.textContent = count > 0 ? `이 사이트에서 ${count}개 숨김` : "";
}

async function resetHiddenElements(tab) {
  await chrome.storage.local.remove(hiddenElementsKey(new URL(tab.url).hostname));
  await runInTab(tab.id, restoreUserHiddenElements, [], 0).catch(() => 0);
  hiddenSummary.hidden = true;
}

function closePopup() {
  window.close();
}

// The popup closes as soon as the page is clicked, so picking happens in the
// page (picker.js) and the user reopens the popup to capture.
async function startElementPicker() {
  try {
    const tab = await currentTab();
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["picker.js"] });
    closePopup();
  } catch {
    showMessage("이 페이지에서는 요소를 지울 수 없습니다.");
  }
}

async function restoreCaptureFrames(tabId) {
  const restoreJobs = [runInTab(tabId, restoreCaptureTarget, [], activeCaptureFrameId)];
  if (activeCaptureFrameId !== 0) {
    restoreJobs.push(runInTab(tabId, restoreCaptureTarget, [], 0));
  }
  // Kept out of restoreCaptureTarget(): that also runs before a capture, and
  // would bring back what was just hidden for it.
  if (userHiddenApplied) {
    restoreJobs.push(runInTab(tabId, restoreUserHiddenElements, [], 0));
    userHiddenApplied = false;
  }
  // The restore is capped so a slow page cannot hold up an already-finished file.
  // When the cap wins, the page keeps this run's artifacts; the next run clears
  // them in prepareScrollableArea() and resolveCaptureContext().
  const outcome = await withTimeout(
    Promise.allSettled(restoreJobs),
    1_500,
    "페이지 복원 시간이 초과되었습니다.",
  ).catch((error) => error);
  return Array.isArray(outcome) && outcome.every((job) => job.status === "fulfilled");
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

function canvasBlob(canvas, type = "image/png", quality) {
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("이미지 파일을 만들지 못했습니다.")),
    type,
    quality,
  ));
}

async function downloadCanvas(canvas, filename) {
  await delay(30);
  const blob = await canvasBlob(canvas);
  return downloadBlob(blob, filename);
}

async function downloadBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const downloadId = await chrome.downloads.download({ url: objectUrl, filename, saveAs: false });
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
  return downloadId;
}

// Ask Chrome rather than remember the file here: the popup loses its memory
// every time it closes.
async function findLatestCapture() {
  const items = await chrome.downloads.search({ state: "complete", orderBy: ["-startTime"], limit: 0 });
  return items.find((item) => item.byExtensionId === chrome.runtime.id && item.exists);
}

async function openCaptureFolder() {
  const capture = await findLatestCapture();
  if (capture) chrome.downloads.show(capture.id);
  else showMessage("저장된 캡처를 찾지 못했습니다. 먼저 캡처하거나, 다운로드 폴더 안의 FullSnap 폴더를 확인해 주세요.");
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

// Split one screenshot into the canvas parts it spans. Kept pure so the
// stitching geometry can be tested without a canvas.
function planCaptureBlits({ visibleStart, visibleEnd, scale, sourceScale, maxPartHeight, outputHeight, sourceTop }) {
  const blits = [];
  let sourceY = sourceTop;
  let destinationY = Math.round(visibleStart * scale);
  // The offset and the row count are rounded independently, so on the last
  // screen — where visibleEnd is clamped to the page height — their sum can land
  // one row past outputHeight. Every slice then measures zero, `remaining` never
  // reaches zero, and the popup's only thread spins forever: no timeout can fire
  // and no error can surface. Clamp to the output rather than trust the two
  // roundings to agree.
  let remaining = Math.min(
    Math.round((visibleEnd - visibleStart) * scale),
    Math.max(0, outputHeight - destinationY),
  );
  while (remaining > 0) {
    const partIndex = Math.floor(destinationY / maxPartHeight);
    const localY = destinationY - partIndex * maxPartHeight;
    const partHeight = Math.min(maxPartHeight, outputHeight - partIndex * maxPartHeight);
    const height = Math.min(remaining, partHeight - localY);
    // Belt and braces: a zero-height slice can never consume `remaining`, so
    // stop instead of looping. Reachable only if outputHeight shrinks mid-capture.
    if (height <= 0) break;
    const sourceHeight = height * sourceScale / scale;
    blits.push({ partIndex, localY, height, sourceY, sourceHeight });
    sourceY += sourceHeight;
    destinationY += height;
    remaining -= height;
  }
  return blits;
}

// Pixel height of one A4 page's content area (194 × 281mm inside 8mm margins).
function a4PagePixelHeight(outputWidth) {
  return Math.max(1, Math.floor(outputWidth * 281 / 194));
}

// Find the lowest row of an RGBA strip where a page can end without cutting
// through text or a picture. Returns `height` (a full page) when there is none.
function findPageBreak(pixels, width, height) {
  const tolerance = 12; // JPEG screenshots are never perfectly flat.
  const minBlankRows = 8;
  // Rows that repeat vertically are safe around borders and coloured columns,
  // but large letters have vertical strokes too, so ask for a taller gap.
  const minRepeatedRows = 24;
  const stride = width * 4;

  const matches = (y, referenceAt) => {
    const rowStart = y * stride;
    for (let x = 0; x < stride; x += 4) {
      const reference = referenceAt(rowStart, x);
      for (let channel = 0; channel < 3; channel += 1) {
        if (Math.abs(pixels[rowStart + x + channel] - pixels[reference + channel]) > tolerance) return false;
      }
    }
    return true;
  };
  const firstPixel = (rowStart) => rowStart;
  const pixelAbove = (rowStart, x) => rowStart - stride + x;

  let blankRows = 0;
  let repeatedRows = 0;
  for (let y = height - 1; y >= 0; y -= 1) {
    blankRows = matches(y, firstPixel) ? blankRows + 1 : 0;
    repeatedRows = y > 0 && matches(y, pixelAbove) ? repeatedRows + 1 : 0;
    const gapRows = blankRows >= minBlankRows ? blankRows : (repeatedRows >= minRepeatedRows ? repeatedRows : 0);
    if (gapRows > 0) {
      const gapEnd = y + gapRows;
      return gapEnd === height ? height : gapEnd - minBlankRows / 2;
    }
  }
  return height;
}

async function capturePageCanvases(tab, onPartReady, preferredScale = 1, options = {}) {
  const suppressPositionedFromFirstFrame = options.suppressPositionedFromFirstFrame === true;
  const screenshotFormat = options.screenshotFormat === "jpeg" ? "jpeg" : "png";
  const screenshotQuality = Number.isFinite(options.screenshotQuality) ? options.screenshotQuality : 100;
  const requestedPartHeight = Number.isFinite(options.maxPartHeight) ? options.maxPartHeight : 28_000;
  beginCaptureControls();
  showProgress("스크롤 영역 분석 중", 3);
  // Only sites with remembered elements get anything injected here.
  const userHiddenCount = await applySavedHiddenElements(tab).catch(() => 0);
  const context = await resolveCaptureContext(tab.id);
  activeCaptureFrameId = context.frameId;
  const metrics = context.metrics;
  if (!metrics || metrics.totalHeight <= 0 || metrics.width <= 0 || metrics.visibleHeight <= 0) {
    throw new Error("캡처 가능한 스크롤 영역이 없습니다.");
  }

  let maxScrollTop = Math.max(0, metrics.totalHeight - metrics.clientHeight);
  // Cross-origin notebook iframes can paint their horizontal scrollbar into
  // the bottom edge of every screenshot. Overlap adjacent frames and discard
  // that edge so it can never become a dark seam in the stitched output.
  const seamGuardCss = activeCaptureFrameId === 0 ? 0 : Math.min(24, Math.floor(metrics.visibleHeight * 0.05));
  const captureStep = Math.max(1, metrics.visibleHeight - seamGuardCss);
  const guardedEstimatedScreens = Math.max(1, Math.ceil(metrics.totalHeight / captureStep));
  const maxCaptureAttempts = guardedEstimatedScreens * 3 + 10;

  let scale = 1;
  let sourceScale = 1;
  let wasDownscaled = false;
  let outputWidth = 0;
  let outputHeight = 0;
  let canvases = [];
  const maxPartHeight = Math.max(2_000, requestedPartHeight);
  let completedCss = 0;
  let nextPartToFlush = 0;
  let suppressedPositionedCount = 0;
  let suppressedScrollbarCount = 0;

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
    const startingPercent = Math.min(93, Math.round((completedCss / metrics.totalHeight) * 90) + 4);
    showProgress(`화면 ${index + 1} · 다음 위치로 이동 중`, startingPercent);
    await delay(30);
    const requestedTop = Math.min(completedCss, maxScrollTop);
    let scrollState = await runInTab(tab.id, scrollCaptureTarget, [requestedTop], activeCaptureFrameId);
    let actualTop = scrollState.top;

    // Re-read the browser's real scroll limit. Nested modal viewports can have
    // a clientHeight that differs from their clipped on-screen capture height.
    maxScrollTop = scrollState.maxScrollTop;
    const layoutShrank = scrollState.totalHeight < metrics.totalHeight - 0.5;
    if ((index === 0 || layoutShrank) && Math.abs(scrollState.totalHeight - metrics.totalHeight) > 0.5) {
      metrics.totalHeight = scrollState.totalHeight;
      if (outputHeight > 0) outputHeight = Math.max(1, Math.round(metrics.totalHeight * scale));
    }
    if (completedCss >= metrics.totalHeight - 0.5) {
      completedCss = metrics.totalHeight;
      showProgress(`화면 ${index} · 전체 캡처 완료`, 94);
      break;
    }

    // Some pages snap or asynchronously adjust their scroll position. Retry the
    // first uncovered row so a jump can never leave a black band in the output.
    if (actualTop > completedCss + 2) {
      scrollState = await runInTab(tab.id, scrollCaptureTarget, [Math.min(completedCss, maxScrollTop)], activeCaptureFrameId);
      actualTop = scrollState.top;
      maxScrollTop = scrollState.maxScrollTop;
    }
    if (actualTop > completedCss + 2) {
      throw new Error("페이지가 캡처 위치를 건너뛰어 연속 이미지를 만들 수 없습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    }
    const reachedBottom = actualTop >= scrollState.maxScrollTop - 1;

    suppressedScrollbarCount += await runInTab(tab.id, suppressCustomScrollbars, [], activeCaptureFrameId);
    suppressedPositionedCount += await runInTab(tab.id, suppressStationaryInteractiveOverlays, [actualTop], activeCaptureFrameId);
    const hidePinned = index > 0 || suppressPositionedFromFirstFrame;
    suppressedPositionedCount += await runInTab(tab.id, suppressRepeatedPositionedElements, [hidePinned], activeCaptureFrameId);
    if (hidePinned && activeCaptureFrameId !== 0) {
      suppressedPositionedCount += await runInTab(tab.id, suppressTopFrameOverlays, [{
        left: metrics.left,
        top: metrics.top,
        width: metrics.width,
        height: metrics.visibleHeight,
      }], 0);
    }
    await delay(180);
    showProgress(`화면 ${index + 1} · 캡처 중`, startingPercent);
    let screenshot = await captureVisibleTabWithRetry(
      tab,
      screenshotFormat,
      screenshotQuality,
      () => showProgress(`화면 ${index + 1} · 캡처 재시도 중`, startingPercent),
    );
    const image = await withTimeout(imageFromDataUrl(screenshot), 12_000, "마지막 화면 이미지를 처리하지 못했습니다.");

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
    const atBottom = reachedBottom;
    const usableVisibleHeight = atBottom ? metrics.visibleHeight : captureStep;
    const visibleEnd = Math.min(actualTop + usableVisibleHeight, metrics.totalHeight);
    if (visibleEnd > visibleStart) {
      const blits = planCaptureBlits({
        visibleStart,
        visibleEnd,
        scale,
        sourceScale,
        maxPartHeight,
        outputHeight,
        sourceTop: (metrics.top + visibleStart - actualTop) * sourceScale,
      });
      for (const blit of blits) {
        const canvas = canvasForPart(blit.partIndex);
        const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
        context.drawImage(
          image,
          Math.round(metrics.left * sourceScale),
          blit.sourceY,
          Math.round(metrics.width * sourceScale),
          blit.sourceHeight,
          0,
          blit.localY,
          outputWidth,
          blit.height,
        );
      }
      completedCss = visibleEnd;
      stopButton.disabled = false;
    }
    image.removeAttribute("src");
    screenshot = null;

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
    const percent = Math.min(94, Math.round((completedCss / metrics.totalHeight) * 90) + 4);
    showProgress(`화면 ${index + 1} · ${percent}% 완료`, percent);
    if (stopRequested) break;
    index += 1;
  }

  if (!stopRequested && completedCss < metrics.totalHeight - 0.5) {
    throw new Error("페이지 전체를 연속으로 캡처하지 못했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
  }

  showProgress("캡처 완료 · 페이지 복원 중", 94);
  await delay(30);
  await restoreCaptureFrames(tab.id);
  const wasStopped = stopRequested && completedCss < metrics.totalHeight;
  if (wasStopped) outputHeight = Math.max(1, Math.round(completedCss * scale));
  const partCount = Math.ceil(outputHeight / maxPartHeight);

  if (onPartReady) {
    showProgress("캡처 완료 · 파일 변환 준비 중", 95);
    await delay(0);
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
  return { canvases, metrics, outputWidth, outputHeight, scale, wasDownscaled, wasStopped, partCount, suppressedPositionedCount, suppressedScrollbarCount, userHiddenCount };
}

async function capturePng() {
  hideFeedback();
  setBusy(true);
  let tab;
  try {
    tab = await currentTab();
    let savedPartCount = 0;
    const capture = await capturePageCanvases(
      tab,
      async (canvas, index, metrics) => {
        showProgress(`PNG ${index + 1}번 조각 압축·저장 중`, 96);
        const partNumber = String(index + 1).padStart(3, "0");
        await downloadCanvas(canvas, `FullSnap/${safeFilename(metrics.title)}-part-${partNumber}.png`);
        savedPartCount += 1;
      },
      1,
      {
        // Keep lossless PNG encoding responsive by releasing completed bitmap
        // sections throughout capture instead of encoding one very tall canvas.
        maxPartHeight: 4_000,
      },
    );
    const { wasDownscaled, wasStopped, suppressedPositionedCount, suppressedScrollbarCount } = capture;
    showProgress("완료", 100);
    const resolutionNote = wasDownscaled ? " 브라우저 메모리 한도에 맞춰 해상도를 자동 조정했습니다." : "";
    const fixedElementNote = suppressedPositionedCount > 0 ? ` 고정 요소 ${suppressedPositionedCount}개가 반복되지 않게 정리했습니다.` : "";
    const scrollbarNote = suppressedScrollbarCount > 0 ? ` 스크롤바 ${suppressedScrollbarCount}개를 제거했습니다.` : "";
    const resultMessage = wasStopped
      ? `요청한 위치까지 PNG ${savedPartCount}개로 저장했습니다.`
      : (savedPartCount > 1 ? `페이지가 길어 PNG ${savedPartCount}개로 나누어 저장했습니다.` : "전체 영역을 고화질 PNG로 저장했습니다.");
    showMessage(resultMessage + fixedElementNote + scrollbarNote + resolutionNote + userHiddenNote(capture.userHiddenCount), true);
  } catch (error) {
    if (tab?.id) await restoreCaptureFrames(tab.id);
    showMessage(error instanceof Error ? error.message : "캡처 중 오류가 발생했습니다.");
  } finally {
    endCaptureControls();
    setBusy(false);
  }
}

function createA4PdfWriter(baseName) {
  const JsPdf = globalThis.jspdf?.jsPDF;
  if (!JsPdf) throw new Error("PDF 생성 모듈을 불러오지 못했습니다. 확장 프로그램을 새로고침해 주세요.");

  const maxPagesPerFile = 40;
  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const marginMm = 8;
  const contentWidthMm = pageWidthMm - marginMm * 2;
  let pdf = null;
  let pagesInFile = 0;
  let totalPages = 0;
  let fileCount = 0;
  let imageSequence = 0;
  // Rows after the last page break, waiting for the next part to complete the page.
  let carried = null;

  function ensurePdf() {
    if (!pdf) pdf = new JsPdf({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    return pdf;
  }

  async function saveCurrentFile() {
    if (!pdf || pagesInFile === 0) return;
    fileCount += 1;
    showProgress(`A4 PDF ${fileCount}번 파일 저장 중`, 96);
    await delay(30);
    const partNumber = String(fileCount).padStart(3, "0");
    await downloadBlob(pdf.output("blob"), `FullSnap/${baseName}-A4-part-${partNumber}.pdf`);
    pdf = null;
    pagesInFile = 0;
    await delay(0);
  }

  function copyRows(sources, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    let top = 0;
    for (const { source, from } of sources) {
      context.drawImage(source, 0, top - from);
      top += source.height - from;
    }
    return canvas;
  }

  function release(canvas) {
    canvas.width = 1;
    canvas.height = 1;
  }

  // End offsets of the pages that fit in the canvas. Only the bottom quarter of
  // each page is searched, so moving a break never leaves a mostly empty page.
  function planPageEnds(canvas, isLast) {
    const pageHeight = a4PagePixelHeight(canvas.width);
    const searchHeight = Math.floor(pageHeight / 4);
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    const ends = [];
    let start = 0;
    while (canvas.height - start > pageHeight) {
      const searchTop = start + pageHeight - searchHeight;
      const { data } = context.getImageData(0, searchTop, canvas.width, searchHeight);
      start = searchTop + findPageBreak(data, canvas.width, searchHeight);
      ends.push(start);
    }
    if (isLast) ends.push(canvas.height);
    return ends;
  }

  async function writePages(canvas, pageEnds) {
    const mmPerPixel = contentWidthMm / canvas.width;
    const imageAlias = `fullsnap-${imageSequence}`;
    imageSequence += 1;
    showProgress("A4 PDF 이미지 압축 중", 95);
    await delay(30);
    const imageBlob = await canvasBlob(canvas, "image/jpeg", 0.96);
    const imageBytes = new Uint8Array(await imageBlob.arrayBuffer());
    let startY = 0;

    for (const endY of pageEnds) {
      if (pagesInFile >= maxPagesPerFile) await saveCurrentFile();
      showProgress(`A4 PDF ${totalPages + 1}페이지 생성 중`, 95);
      await delay(30);
      const activePdf = ensurePdf();
      if (pagesInFile > 0) activePdf.addPage("a4", "portrait");
      activePdf.addImage(
        imageBytes,
        "JPEG",
        marginMm,
        marginMm - startY * mmPerPixel,
        contentWidthMm,
        canvas.height * mmPerPixel,
        imageAlias,
        "FAST",
      );
      const contentBottomMm = marginMm + (endY - startY) * mmPerPixel;
      activePdf.setFillColor(255, 255, 255);
      activePdf.rect(0, 0, pageWidthMm, marginMm, "F");
      // Overshoot the paper edge: viewers round it up and would show a sliver.
      activePdf.rect(0, contentBottomMm, pageWidthMm, pageHeightMm - contentBottomMm + 2, "F");
      activePdf.rect(0, 0, marginMm, pageHeightMm, "F");
      activePdf.rect(pageWidthMm - marginMm, 0, marginMm, pageHeightMm, "F");
      pagesInFile += 1;
      totalPages += 1;
      startY = endY;
    }
  }

  async function addCanvas(part) {
    let canvas = part;
    if (carried) {
      canvas = copyRows([{ source: carried, from: 0 }, { source: part, from: 0 }], part.width, carried.height + part.height);
      release(carried);
      release(part);
      carried = null;
    }
    const pageEnds = planPageEnds(canvas, false);
    const writtenHeight = pageEnds.at(-1) ?? 0;
    carried = copyRows([{ source: canvas, from: writtenHeight }], canvas.width, canvas.height - writtenHeight);
    if (writtenHeight > 0) {
      const pages = copyRows([{ source: canvas, from: 0 }], canvas.width, writtenHeight);
      release(canvas);
      await writePages(pages, pageEnds);
      release(pages);
    } else {
      release(canvas);
    }
  }

  async function finish() {
    if (carried) {
      await writePages(carried, planPageEnds(carried, true));
      release(carried);
      carried = null;
    }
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
      async (canvas) => writer.addCanvas(canvas),
      1.25,
      {
        suppressPositionedFromFirstFrame: true,
        screenshotFormat: "jpeg",
        screenshotQuality: 96,
        // Flush completed sections into the PDF throughout capture instead of
        // retaining one page-sized bitmap until the final screenshot.
        maxPartHeight: 6_000,
      },
    );
    const { fileCount, totalPages } = await writer.finish();
    showProgress("완료", 100);
    showMessage(`${capture.wasStopped ? "요청한 위치까지" : "전체 영역을"} 고화질 A4 PDF ${fileCount}개·총 ${totalPages}페이지로 저장했습니다. 반복 UI와 스크롤바를 제거하고 내용 사이에서 페이지를 나눴습니다.${userHiddenNote(capture.userHiddenCount)}`, true);
    openFolderButton.hidden = false;
  } catch (error) {
    if (tab?.id) await restoreCaptureFrames(tab.id);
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
hideElementsButton.addEventListener("click", startElementPicker);
resetHiddenButton.addEventListener("click", () => {
  currentTab().then(resetHiddenElements).catch(() => showMessage("숨긴 요소를 초기화하지 못했습니다."));
});
openFolderButton.addEventListener("click", () => {
  openCaptureFolder().catch((error) => showMessage(error instanceof Error ? error.message : "저장 폴더를 열지 못했습니다."));
});
initialize();
// Chrome refreshes each file's `exists` flag only after a search, so ask once
// now and deleted files are already known when the folder button is clicked.
findLatestCapture().catch(() => {});
