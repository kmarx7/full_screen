import { describe, expect, it, vi } from "vitest";
import { extractFunction } from "./extract-function.js";

const names = ["hiddenElementsKey", "loadHiddenSelectors", "renderHiddenSummary", "resetHiddenElements", "startElementPicker"];

function loadPopup(stored, { executeScript = vi.fn(async () => [{}]) } = {}) {
  const elements = { hiddenSummary: { hidden: true }, hiddenCount: { textContent: "" } };
  const chrome = {
    storage: { local: {
      get: vi.fn(async (key) => (key in stored ? { [key]: stored[key] } : {})),
      remove: vi.fn(async (key) => { delete stored[key]; }),
    } },
    scripting: { executeScript },
  };
  const deps = {
    runInTab: vi.fn(async () => 0),
    restoreUserHiddenElements: () => {},
    showMessage: vi.fn(),
    currentTab: vi.fn(async () => ({ id: 7, url: "https://example.com/page" })),
    closePopup: vi.fn(),
  };
  const body = names.map((name) => {
    const source = extractFunction(name);
    return /^function (renderHiddenSummary|resetHiddenElements|startElementPicker|loadHiddenSelectors)/.test(source) ? `async ${source}` : source;
  }).join("\n");
  const fns = new Function("chrome", "hiddenSummary", "hiddenCount", ...Object.keys(deps),
    `${body}\nreturn { renderHiddenSummary, resetHiddenElements, startElementPicker };`,
  )(chrome, elements.hiddenSummary, elements.hiddenCount, ...Object.values(deps));
  return { ...fns, chrome, elements, deps };
}

describe("hide-elements popup controls", () => {
  it("shows how many elements are hidden on this site", async () => {
    const { renderHiddenSummary, elements } = loadPopup({ "hidden:example.com": ["#a", "#b", "#c"] });
    await renderHiddenSummary("example.com");
    expect(elements.hiddenSummary.hidden).toBe(false);
    expect(elements.hiddenCount.textContent).toBe("이 사이트에서 3개 숨김");
  });

  it("stays out of sight when nothing is saved", async () => {
    const { renderHiddenSummary, elements } = loadPopup({});
    await renderHiddenSummary("example.com");
    expect(elements.hiddenSummary.hidden).toBe(true);
  });

  it("reset forgets the site and unhides the page", async () => {
    const { resetHiddenElements, chrome, deps, elements } = loadPopup({ "hidden:example.com": ["#a"] });
    elements.hiddenSummary.hidden = false;
    await resetHiddenElements({ id: 7, url: "https://example.com/page" });
    expect(chrome.storage.local.remove).toHaveBeenCalledWith("hidden:example.com");
    expect(deps.runInTab).toHaveBeenCalledWith(7, deps.restoreUserHiddenElements, [], 0);
    expect(elements.hiddenSummary.hidden).toBe(true);
  });

  it("starts the picker in the page and closes the popup", async () => {
    const { startElementPicker, chrome, deps } = loadPopup({});
    await startElementPicker();
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: ["picker.js"] });
    expect(deps.closePopup).toHaveBeenCalled();
  });

  it("explains instead of closing when the page refuses the picker", async () => {
    const { startElementPicker, deps } = loadPopup({}, { executeScript: vi.fn(async () => { throw new Error("Cannot access"); }) });
    await startElementPicker();
    expect(deps.closePopup).not.toHaveBeenCalled();
    expect(deps.showMessage).toHaveBeenCalledWith("이 페이지에서는 요소를 지울 수 없습니다.");
  });
});

describe("result message", () => {
  const note = new Function(`${extractFunction("userHiddenNote")}\nreturn userHiddenNote;`)();
  it("says how many remembered elements were left out", () => {
    expect(note(2)).toBe(" 지정한 요소 2개를 빼고 저장했습니다.");
  });
  it("adds nothing when none were hidden", () => {
    expect(note(0)).toBe("");
  });
});
