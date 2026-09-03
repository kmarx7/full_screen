chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "fullsnap:capture-visible-tab") return false;

  chrome.tabs.captureVisibleTab(message.windowId, message.options)
    .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
    .catch((error) => sendResponse({
      ok: false,
      error: error instanceof Error ? error.message : "Chrome 화면 캡처에 실패했습니다.",
    }));

  return true;
});
