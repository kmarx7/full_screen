import { describe, expect, it, vi } from "vitest";
import { extractFunction } from "./extract-function.js";

async function openWith(items) {
  const downloads = { search: vi.fn(async () => items), show: vi.fn(), showDefaultFolder: vi.fn() };
  const showMessage = vi.fn();
  const open = new Function("chrome", "showMessage",
    `async ${extractFunction("findLatestCapture")}\nasync ${extractFunction("openCaptureFolder")}\nreturn openCaptureFolder;`,
  )({ downloads, runtime: { id: "fullsnap" } }, showMessage);
  await open();
  return { downloads, showMessage };
}

describe("open capture folder", () => {
  it("shows the newest FullSnap file that still exists, even in a reopened popup", async () => {
    const { downloads } = await openWith([
      { id: 9, exists: true },
      { id: 8, exists: true, byExtensionId: "other" },
      { id: 7, exists: false, byExtensionId: "fullsnap" },
      { id: 6, exists: true, byExtensionId: "fullsnap" },
      { id: 5, exists: true, byExtensionId: "fullsnap" },
    ]);
    expect(downloads.search).toHaveBeenCalledWith(expect.objectContaining({ orderBy: ["-startTime"] }));
    expect(downloads.show).toHaveBeenCalledWith(6);
    expect(downloads.showDefaultFolder).not.toHaveBeenCalled();
  });

  it("explains itself instead of silently opening the wrong folder", async () => {
    const { downloads, showMessage } = await openWith([{ id: 9, exists: true }]);
    expect(downloads.show).not.toHaveBeenCalled();
    expect(downloads.showDefaultFolder).not.toHaveBeenCalled();
    expect(showMessage).toHaveBeenCalledWith(expect.stringContaining("FullSnap"));
  });
});
