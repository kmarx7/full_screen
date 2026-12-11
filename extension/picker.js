// FullSnap element picker. The popup injects this file into the top frame and
// closes; the user then clicks the parts of the page to leave out of captures.
// The file can be injected again into the same page, so it declares only
// functions: a second top-level const/let would throw on re-injection.

function fullsnapIsStableToken(value, maxLength) {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && /^[A-Za-z][\w-]*$/.test(value)
    && !/\d{3,}/.test(value)
    // Generated ids and class names mix letters and digits (r-8f3a91, css-1x9z2k);
    // a word with one trailing digit (step2) is still hand-written.
    && !value.split(/[-_]/).some((part) => /\d/.test(part) && /[a-z]/i.test(part) && !/^[a-z]+\d$/i.test(part));
}

function fullsnapBuildSelector(element) {
  const isUnique = (selector, target) => {
    try {
      const found = document.querySelectorAll(selector);
      return found.length === 1 && found[0] === target;
    } catch {
      return false;
    }
  };
  const stableId = (node) => fullsnapIsStableToken(node.id, 40) && isUnique(`#${CSS.escape(node.id)}`, node);
  const nthOfType = (node) => {
    const siblings = Array.from(node.parentElement?.children ?? []).filter((sibling) => sibling.tagName === node.tagName);
    return siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(node) + 1})` : "";
  };

  if (stableId(element)) return `#${CSS.escape(element.id)}`;

  const parts = [];
  let node = element;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node !== element && stableId(node)) {
      parts.unshift(`#${CSS.escape(node.id)}`);
      break;
    }
    const tag = node.tagName.toLowerCase();
    const classes = Array.from(node.classList).filter((name) => !/\d/.test(name) && fullsnapIsStableToken(name, 30));
    const classPart = classes.map((name) => `.${CSS.escape(name)}`).join("");
    const parent = node.parentElement;
    const clash = parent && Array.from(parent.children).some((sibling) => sibling !== node && sibling.matches(`${tag}${classPart}`));
    parts.unshift(`${tag}${classPart}${clash ? nthOfType(node) : ""}`);
    node = parent;
  }
  if (!parts[0]?.startsWith("#")) parts.unshift("body");

  const selector = parts.join(" > ");
  if (isUnique(selector, element)) return selector;

  // Fall back to a plain positional path from body, which is always unique.
  const path = [];
  for (let current = element; current && current !== document.body; current = current.parentElement) {
    path.unshift(`${current.tagName.toLowerCase()}:nth-of-type(${Array.from(current.parentElement.children).filter((sibling) => sibling.tagName === current.tagName).indexOf(current) + 1})`);
  }
  return ["body", ...path].join(" > ");
}

function fullsnapHideElement(element) {
  if (element.hasAttribute("data-fullsnap-user-hidden")) return;
  if (element.hasAttribute("style")) element.setAttribute("data-fullsnap-user-original-style", element.getAttribute("style"));
  else element.setAttribute("data-fullsnap-user-original-style-missing", "");
  element.setAttribute("data-fullsnap-user-hidden", "");
  element.style.setProperty("display", "none", "important");
}

function fullsnapUnhideElement(element) {
  if (!element.hasAttribute("data-fullsnap-user-hidden")) return;
  // Chrome writes inline style changes back to the attribute lazily. Removing
  // the attribute while a write is pending leaves a stray style="" behind, so
  // read it once to flush the pending write first.
  element.getAttribute("style");
  if (element.hasAttribute("data-fullsnap-user-original-style-missing")) element.removeAttribute("style");
  else element.setAttribute("style", element.getAttribute("data-fullsnap-user-original-style") ?? "");
  element.removeAttribute("data-fullsnap-user-hidden");
  element.removeAttribute("data-fullsnap-user-original-style");
  element.removeAttribute("data-fullsnap-user-original-style-missing");
}

function fullsnapRememberSelector(selector, remember) {
  // Clicks and undo arrive faster than storage answers: queue each
  // read-modify-write so one never overwrites another.
  const update = async () => {
    const key = `hidden:${location.hostname}`;
    const stored = (await chrome.storage.local.get(key))[key];
    const current = Array.isArray(stored) ? stored : [];
    const next = remember
      ? (current.includes(selector) ? current : [...current, selector])
      : current.filter((entry) => entry !== selector);
    await chrome.storage.local.set({ [key]: next });
  };
  window.__fullsnapSaveQueue = (window.__fullsnapSaveQueue ?? Promise.resolve()).then(update, update);
  return window.__fullsnapSaveQueue;
}

function fullsnapStartPicker() {
  if (window.__fullsnapPickerActive) return;
  window.__fullsnapPickerActive = true;

  const bar = document.createElement("div");
  bar.id = "fullsnap-picker-bar";
  bar.style.cssText = "all: initial; position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483647;";
  const shadow = bar.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>
    .bar { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 10px; background: #183a2a; color: white;
      font: 600 13px/1.3 system-ui, -apple-system, "Apple SD Gothic Neo", sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.25); }
    button { font: inherit; border: 1px solid rgba(255,255,255,.35); background: transparent; color: white; border-radius: 7px; padding: 5px 10px; cursor: pointer; }
    button.done { background: white; color: #183a2a; border-color: white; }
    button[hidden] { display: none; }
  </style><div class="bar"><span class="label">지울 부분을 클릭하세요</span>
    <button type="button" data-action="undo">되돌리기</button><button type="button" class="done" data-action="done">완료</button></div>`;
  document.documentElement.append(bar);

  const highlight = document.createElement("div");
  highlight.id = "fullsnap-picker-highlight";
  highlight.style.cssText = "all: initial; position: fixed; pointer-events: none; z-index: 2147483646; border: 2px solid #e5484d; background: rgba(229,72,77,.12); display: none;";
  document.documentElement.append(highlight);

  // A transparent layer over the page receives every pointer event while
  // picking. Without it, events inside an iframe (chat widgets, ads) never reach
  // this window and the click would go into the iframe's own page.
  const layer = document.createElement("div");
  layer.id = "fullsnap-picker-layer";
  layer.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483645; cursor: crosshair; background: transparent;";
  document.documentElement.append(layer);
  layer.addEventListener("wheel", (event) => onWheel(event), { passive: false });

  const history = [];
  let closeTimer = 0;
  let finished = false;
  const fromBar = (event) => event.composedPath().includes(bar);
  const pickable = (element) => element instanceof HTMLElement
    && element !== document.documentElement && element !== document.body
    && element !== bar && element !== highlight && element !== layer;
  // The page element under the pointer. An SVG icon resolves to its nearest
  // HTML ancestor, because captures hide HTML elements only.
  const targetAt = (event) => {
    layer.style.display = "none";
    let element = document.elementFromPoint(event.clientX, event.clientY);
    layer.style.display = "block";
    while (element && !(element instanceof HTMLElement)) element = element.parentElement;
    return element;
  };

  // The layer is not inside the page's scroll containers, so pass the wheel on
  // to the nearest one under the pointer that can still move that way.
  const onWheel = (event) => {
    event.preventDefault();
    const canScroll = (element) => {
      const style = getComputedStyle(element);
      const vertical = /(auto|scroll|overlay)/.test(style.overflowY) && element.scrollHeight > element.clientHeight;
      const horizontal = /(auto|scroll|overlay)/.test(style.overflowX) && element.scrollWidth > element.clientWidth;
      if (event.deltaY > 0 && vertical && element.scrollTop + element.clientHeight < element.scrollHeight) return true;
      if (event.deltaY < 0 && vertical && element.scrollTop > 0) return true;
      return event.deltaX !== 0 && horizontal;
    };
    let element = targetAt(event);
    while (element && element !== document.body && element !== document.documentElement && !canScroll(element)) {
      element = element.parentElement;
    }
    const scroller = element && element !== document.body && element !== document.documentElement ? element : window;
    scroller.scrollBy({ top: event.deltaY, left: event.deltaX, behavior: "instant" });
  };
  const onMove = (event) => {
    const target = targetAt(event);
    if (fromBar(event) || !pickable(target)) {
      highlight.style.display = "none";
      return;
    }
    const rect = target.getBoundingClientRect();
    Object.assign(highlight.style, { display: "block", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  };
  const swallow = (event) => {
    if (fromBar(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onClick = (event) => {
    if (fromBar(event)) return;
    swallow(event);
    const target = targetAt(event);
    if (!pickable(target)) return;
    const selector = fullsnapBuildSelector(target);
    fullsnapHideElement(target);
    highlight.style.display = "none";
    history.push({ element: target, selector });
    fullsnapRememberSelector(selector, true).catch(() => undefined);
  };
  const blocked = ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "auxclick", "contextmenu"];
  const finish = () => {
    if (finished) return;
    finished = true;
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKey, true);
    blocked.forEach((type) => window.removeEventListener(type, swallow, true));
    highlight.remove();
    layer.remove();
    shadow.querySelector(".label").textContent = "아이콘을 다시 눌러 저장하세요";
    shadow.querySelectorAll("button").forEach((button) => { button.hidden = true; });
    closeTimer = setTimeout(() => {
      window.removeEventListener("fullsnap-stop-picker", onStop);
      bar.remove();
      window.__fullsnapPickerActive = false;
    }, 4_000);
  };
  // A capture starting from the popup stops the picker at once, bar included.
  const onStop = () => {
    window.removeEventListener("fullsnap-stop-picker", onStop);
    finish();
    clearTimeout(closeTimer);
    bar.remove();
    window.__fullsnapPickerActive = false;
  };
  const onKey = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finish();
  };

  shadow.querySelector("[data-action=undo]").addEventListener("click", () => {
    const last = history.pop();
    if (!last) return;
    fullsnapUnhideElement(last.element);
    fullsnapRememberSelector(last.selector, false).catch(() => undefined);
  });
  shadow.querySelector("[data-action=done]").addEventListener("click", finish);

  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("fullsnap-stop-picker", onStop);
  blocked.forEach((type) => window.addEventListener(type, swallow, true));
}

fullsnapStartPicker();
