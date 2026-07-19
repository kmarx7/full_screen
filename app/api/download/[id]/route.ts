import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { findCapture } from "@/lib/capture/storage";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const capture = await findCapture(id);
  if (!capture) return NextResponse.json({ success: false, error: { code: "NOT_FOUND", message: "파일이 없거나 만료되었습니다." } }, { status: 404 });
  const ttl = Number(process.env.CAPTURE_FILE_TTL_MINUTES ?? 60) * 60_000;
  if (Date.now() - capture.stat.mtimeMs > ttl) { await fs.unlink(capture.filePath).catch(() => undefined); return NextResponse.json({ success: false, error: { code: "EXPIRED", message: "파일이 만료되었습니다." } }, { status: 410 }); }
  const data = await fs.readFile(capture.filePath);
  const inline = new URL(request.url).searchParams.get("inline") === "1";
  const mime = capture.extension === "png" ? "image/png" : "application/pdf";
  return new Response(data, { headers: { "Content-Type": mime, "Content-Length": String(data.byteLength), "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="fullsnap-${id.slice(0, 8)}.${capture.extension}"`, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
