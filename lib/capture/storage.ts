import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Temporary output is portable locally and uses Vercel's only writable directory in production.
const root = path.join(os.tmpdir(), "fullsnap");

export async function saveCapture(buffer: Buffer, extension: "png" | "pdf") {
  await fs.mkdir(root, { recursive: true });
  const id = crypto.randomUUID();
  const filePath = path.join(root, `${id}.${extension}`);
  await fs.writeFile(filePath, buffer, { flag: "wx", mode: 0o600 });
  return { id, filePath };
}

export async function findCapture(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  for (const extension of ["png", "pdf"] as const) {
    const filePath = path.join(root, `${id}.${extension}`);
    try { const stat = await fs.stat(filePath); return { filePath, extension, stat }; } catch { /* not found */ }
  }
  return null;
}
