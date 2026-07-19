import { del, get, put } from "@vercel/blob";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Temporary output is portable locally and uses Vercel's only writable directory in production.
const root = path.join(os.tmpdir(), "fullsnap");

export async function saveCapture(buffer: Buffer, extension: "png" | "pdf") {
  const id = crypto.randomUUID();
  if (process.env.VERCEL && process.env.BLOB_READ_WRITE_TOKEN) {
    const pathname = `captures/${id}.${extension}`;
    await put(pathname, buffer, {
      access: "private",
      addRandomSuffix: false,
      contentType: extension === "png" ? "image/png" : "application/pdf",
      cacheControlMaxAge: 300,
    });
    return { id, filePath: pathname };
  }

  await fs.mkdir(root, { recursive: true });
  const filePath = path.join(root, `${id}.${extension}`);
  await fs.writeFile(filePath, buffer, { flag: "wx", mode: 0o600 });
  return { id, filePath };
}

export async function findCapture(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  for (const extension of ["png", "pdf"] as const) {
    if (process.env.VERCEL && process.env.BLOB_READ_WRITE_TOKEN) {
      try {
        const result = await get(`captures/${id}.${extension}`, { access: "private" });
        if (result?.statusCode === 200) {
          return {
            source: "blob" as const,
            extension,
            stream: result.stream,
            size: result.blob.size,
            uploadedAt: result.blob.uploadedAt,
            pathname: result.blob.pathname,
          };
        }
      } catch { /* not found */ }
      continue;
    }

    const filePath = path.join(root, `${id}.${extension}`);
    try { const stat = await fs.stat(filePath); return { source: "file" as const, filePath, extension, stat }; } catch { /* not found */ }
  }
  return null;
}

export async function deleteCapture(capture: NonNullable<Awaited<ReturnType<typeof findCapture>>>) {
  if (capture.source === "blob") return del(capture.pathname);
  return fs.unlink(capture.filePath);
}
