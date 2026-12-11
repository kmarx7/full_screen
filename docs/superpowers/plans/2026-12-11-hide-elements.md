# 캡처 전에 요소 지우기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 페이지에서 클릭으로 요소를 숨기고 사이트별로 기억해, PNG·A4 캡처 때 자동으로 숨긴다.

**Architecture:** 선택 도구는 새 파일 `extension/picker.js`로, 팝업이 `executeScript({files})`로 최상위 프레임에 주입한 뒤 닫힌다. 선택 도구와 캡처는 같은 표식(`data-fullsnap-user-hidden` + 원래 style 보관)으로 숨기며, 저장값은 `chrome.storage.local["hidden:<hostname>"]`(선택자 문자열 배열). 팝업은 캡처 시작 시 저장값이 있을 때만 숨김 함수를 주입하고, 기존 복원 함수가 이 표식도 되돌린다.

**Tech Stack:** Chrome MV3, plain JS, vitest + playwright-core(channel "chrome").

**Spec:** `docs/superpowers/specs/2026-12-11-hide-elements-design.md`

## Global Constraints

- 저장값이 없는 사이트에서는 기존 캡처 동작·결과가 달라지면 안 된다(아무것도 주입하지 않는다).
- 기존 버튼·문구·흐름 변경 금지. 실험적 인쇄(`printPdf`)에는 적용하지 않는다.
- 숨김은 `display: none !important`.
- 권한 `storage`만 추가. 매니페스트 버전 1.3.29, CHANGELOG/README 한국어 항목.
- 사이트 구분은 `location.hostname`(탭 URL의 hostname).
- 표식: `data-fullsnap-user-hidden`, `data-fullsnap-user-original-style`, `data-fullsnap-user-original-style-missing`.

## Review Focus

1. 저장된 선택자가 더 이상 맞지 않거나 문법이 깨졌을 때 → 캡처는 오류 없이 그대로 진행(숨김 0개). Task 2 테스트.
2. 저장값 없는 사이트 → 숨김 스크립트가 아예 주입되지 않음. Task 2 테스트.
3. 선택 중 링크·버튼 클릭 → 이동이나 페이지 핸들러 실행 없음. Task 1 테스트.
4. `html`/`body`나 안내 막대 자체 클릭 → 무시. Task 1 테스트.
5. 숨겼다가 복원 → style 속성이 원래대로(원래 style 없던 요소는 속성 자체가 없어짐). Task 2 테스트.

---

### Task 1: 선택 도구 (`picker.js`)

**Files:**
- Create: `extension/picker.js`
- Modify: `extension/tests/extract-function.js` (파일 인자 추가)
- Test: `extension/tests/picker.test.js`

**Interfaces:**
- Produces:
  - `extractFunction(name, file = "popup.js")` — 기존 호출은 그대로 동작.
  - `fullsnapBuildSelector(element: Element): string` — `document.querySelectorAll(result)`가 정확히 `[element]`.
  - `fullsnapStartPicker(): void` — 중복 실행 시 막대 1개 유지(`window.__fullsnapPickerActive`).
  - 저장: `chrome.storage.local` 키 `hidden:${location.hostname}`, 값 중복 없는 선택자 배열.
  - 파일 마지막 줄은 `fullsnapStartPicker();`.

- [ ] **Step 1: 실패하는 테스트 작성** — 페이지에 `window.chrome = { storage: { local: { get, set } } }` 메모리 스텁을 넣고, `fullsnapBuildSelector`·`fullsnapStartPicker`와 필요한 보조 함수를 `extractFunction(..., "picker.js")`로 주입.
  - `builds a selector that resolves to exactly the clicked element`: 고정 문서(안정 id, `id="r-8f3a91"` 같은 해시 id, 같은 클래스 형제 3개, 클래스 없는 중첩 div)의 모든 `body *` 요소에 대해 `querySelectorAll(sel)`가 그 요소 하나.
  - `prefers a stable id and skips hashed ids`: `#cookie-banner` → `"#cookie-banner"`; 해시 id 요소의 선택자에 `r-8f3a91` 미포함.
  - `hides the clicked element and remembers it for the site`: 시작 후 배너 클릭 → `display` `none`, 저장값 `hidden:<host>`에 선택자 1개; 같은 요소 다시 클릭해도 중복 없음.
  - `does not follow links or run page handlers while picking`: `<a href="#moved">` 클릭 → `location.hash` 그대로, 페이지 `onclick` 카운터 0.
  - `ignores html, body and its own bar`: 막대 클릭·`body` 클릭 → 숨김 0개.
  - `undo restores the last element and forgets it`: 클릭 2번 → 되돌리기 → 마지막 요소 보임, 저장값 1개, 원래 style 복원.
  - `Escape ends picking`: Esc 후 클릭해도 숨겨지지 않고 페이지 클릭 핸들러가 다시 동작.
  - `starting twice keeps a single bar`.

- [ ] **Step 2: 실행해 실패 확인** — `npx vitest run extension/tests/picker.test.js` → FAIL(picker.js 없음).

- [ ] **Step 3: 구현**
  - 선택자 규칙: id가 `^[A-Za-z][\w-]*$`이고 숫자 3자리 연속이 없고 길이 ≤ 40이며 문서에서 유일하면 `#id`. 아니면 위로 올라가며 `tag` + 숫자 없는·길이 ≤ 30 클래스, 같은 부모 안에서 겹치면 `:nth-of-type(n)`; 안정 id 조상을 만나면 거기서 멈춤(`#id > …`), 없으면 `body`까지. 결과가 유일하지 않으면 `body`부터 전부 `:nth-of-type` 경로로 대체. CSS 식별자는 `CSS.escape`.
  - 막대: shadow root 안 고정 상단 막대("지울 부분을 클릭하세요" · 되돌리기 · 완료), z-index 2147483647. 강조는 `pointer-events:none` 오버레이 div를 요소 사각형에 맞춤(페이지 요소 자체는 안 건드림).
  - `window`에 capture 단계로 `pointerdown`·`mousedown`·`mouseup`·`click`에서 `preventDefault` + `stopImmediatePropagation`, 막대 내부 이벤트는 통과. `click`에서 대상 숨김(표식 3종 + `display:none !important`), 저장. Esc 또는 완료 → 리스너·오버레이 제거, 막대 문구 "아이콘을 다시 눌러 저장하세요", 4초 뒤 막대 제거.

- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `npx vitest run` 전체 PASS.

- [ ] **Step 5: 커밋** — `feat: pick page elements to hide before capture`

### Task 2: 캡처할 때 저장된 요소 숨기기

**Files:**
- Modify: `extension/popup.js` (`capturePageCanvases` 시작부, `restoreCaptureTarget`)
- Test: `extension/tests/user-hidden.test.js`

**Interfaces:**
- Consumes: Task 1의 표식 3종, 저장 키 형식.
- Produces:
  - `hiddenElementsKey(hostname: string): string` → `` `hidden:${hostname}` ``.
  - `async loadHiddenSelectors(hostname: string): Promise<string[]>` — 저장값 없거나 배열이 아니면 `[]`.
  - `applyUserHiddenElements(selectors: string[]): number` — 페이지 주입용. 깨진 선택자는 건너뜀(try/catch), 이미 표식 있는 요소는 원래 style 덮어쓰지 않음. 숨긴 개수 반환.
  - `async applySavedHiddenElements(tab): Promise<number>` — `loadHiddenSelectors(new URL(tab.url).hostname)`이 비면 **주입 없이** 0, 아니면 `runInTab(tab.id, applyUserHiddenElements, [selectors], 0)`.
  - `restoreUserHiddenElements(): number` — 페이지 주입용. 표식 요소를 원래 style로 복원(원래 style 없던 요소는 `style` 속성 제거), 표식 3종 제거, 복원 개수 반환.
  - `restoreCaptureTarget()`이 같은 처리를 본문에 반복(주입 함수끼리는 서로 호출 불가) — `data-fullsnap-user-hidden` 요소도 원래 style로 복원(원래 style 없던 요소는 `style` 속성 제거)하고 표식 3종 제거.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `hides saved elements and restores their exact style`: `style="color: red"` 요소와 style 없는 요소 → apply 반환 2, 둘 다 `display:none` → `restoreCaptureTarget()` 후 첫째 `getAttribute("style") === "color: red"`, 둘째 `hasAttribute("style") === false`, 표식 0개.
  - `skips broken or stale selectors without failing`: `["#gone", "div[", "#cookie"]` → 반환 1, 예외 없음.
  - `does not inject anything when the site has nothing saved`: `new Function`로 `applySavedHiddenElements`·`loadHiddenSelectors`·`hiddenElementsKey`를 꺼내 `chrome.storage.local.get` → `{}`, `runInTab` 스파이 → 반환 0, `runInTab` 호출 0회.
  - `injects into the top frame with the saved selectors`: 저장값 `["#cookie"]` → `runInTab(7, applyUserHiddenElements, [["#cookie"]], 0)`.
  - `keeps the original style when applied twice`: 두 번 적용 후 복원 → 원래 style.

- [ ] **Step 2: 실패 확인** — `npx vitest run extension/tests/user-hidden.test.js` → FAIL.

- [ ] **Step 3: 구현** — 위 함수 추가. `capturePageCanvases`에서 `showProgress("스크롤 영역 분석 중", 3)` 직후, `resolveCaptureContext` 전에 `await applySavedHiddenElements(tab)`. 실패는 삼켜서 캡처 계속(`.catch(() => 0)`).

- [ ] **Step 4: 통과 확인** — 해당 파일 PASS, `npx vitest run` 전체 PASS(기존 39개 포함).

- [ ] **Step 5: 커밋** — `feat: hide remembered elements while capturing`

### Task 3: 팝업 버튼·요약 줄·권한·문서

**Files:**
- Modify: `extension/popup.html`, `extension/popup.css`, `extension/popup.js`, `extension/manifest.json`, `CHANGELOG.md`, `extension/README.md`
- Test: `extension/tests/hide-popup.test.js`

**Interfaces:**
- Consumes: `hiddenElementsKey`, `loadHiddenSelectors`, `restoreUserHiddenElements`(Task 2).
- Produces:
  - HTML: 액션 버튼들 바로 아래 `<button id="hideElementsButton" class="secondary" type="button">캡처 전 요소 지우기</button>`, 그 아래 `<p id="hiddenSummary" class="hidden-summary" hidden><span id="hiddenCount"></span> · <button id="resetHiddenButton" type="button">초기화</button></p>`.
  - `async startElementPicker(): Promise<void>` — `executeScript({ target: { tabId }, files: ["picker.js"] })` 후 `window.close()`; 실패 시 `showMessage("이 페이지에서는 요소를 지울 수 없습니다.")`.
  - `async renderHiddenSummary(hostname: string): Promise<void>` — 개수 0이면 `hidden`, 아니면 `"이 사이트에서 N개 숨김"`.
  - `async resetHiddenElements(tab): Promise<void>` — `chrome.storage.local.remove(key)`, Task 2의 `restoreUserHiddenElements`를 `runInTab(tab.id, restoreUserHiddenElements, [], 0)`로 주입(`restoreCaptureTarget`은 스크롤을 건드리므로 쓰지 않음), 이후 요약 줄 숨김.
  - `setBusy`가 `hideElementsButton`도 비활성화.
  - `initialize()`에서 hostname 표시 후 `renderHiddenSummary(hostname)` 호출.

- [ ] **Step 1: 실패하는 테스트 작성** (open-folder.test.js처럼 `new Function`으로 함수 추출, chrome 모킹)
  - `shows how many elements are hidden on this site`: 저장값 3개 → 요약 줄 보임, 문구 `"이 사이트에서 3개 숨김"`.
  - `stays out of sight when nothing is saved`: `{}` → `hidden === true`.
  - `reset forgets the site and unhides the page`: `storage.local.remove("hidden:example.com")` 호출, `runInTab(…, restoreUserHiddenElements, [], 0)` 호출, 요약 줄 숨김.
  - `starts the picker in the page and closes the popup`: `executeScript`가 `files: ["picker.js"]`로 호출되고 `window.close` 호출. 실패 시 `close` 미호출·안내 메시지.

- [ ] **Step 2: 실패 확인** — `npx vitest run extension/tests/hide-popup.test.js` → FAIL.

- [ ] **Step 3: 구현** — 위 마크업·함수·이벤트 연결. CSS: `.hidden-summary`는 작은 회색 글씨 한 줄, 초기화는 밑줄 텍스트 버튼. 매니페스트 `permissions`에 `"storage"`, 버전 `1.3.29`. CHANGELOG 1.3.29 항목, README에 사용법 한 단락.

- [ ] **Step 4: 통과 확인** — `npx vitest run` 전체 PASS, `npm run lint` 통과.

- [ ] **Step 5: 수동 확인** — 압축해제 확장으로 로드한 Chrome for Testing에서 로컬 테스트 페이지(쿠키 배너·채팅 iframe 포함): 지우기 → 팝업 다시 열기 → "2개 숨김" → PNG 저장 결과에 배너 없음 → 캡처 후 페이지 원상복구 → 초기화 후 다시 캡처하면 배너 있음. 저장값 없는 페이지의 PNG가 기능 추가 전과 픽셀 단위로 같은지 비교.

- [ ] **Step 6: 커밋** — `feat: add the hide-elements button and per-site summary to the popup`
