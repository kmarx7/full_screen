import { NextResponse } from "next/server";
import { captureSchema } from "@/lib/capture/schema";
import { capturePage } from "@/lib/capture/service";
import { userMessage } from "@/lib/capture/errors";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const parsed = captureSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ success: false, error: { code: "INVALID_REQUEST", message: "캡처 설정을 확인해 주세요." } }, { status: 400 });
    const result = await capturePage(parsed.data);
    return NextResponse.json({ success: true, data: { id: result.id, format: result.format, width: result.width, height: result.height, downloadUrl: `/api/download/${result.id}`, previewUrl: result.format === "png" ? `/api/download/${result.id}?inline=1` : undefined } });
  } catch (error) {
    console.error("Capture failed", error instanceof Error ? { name: error.name, message: error.message } : error);
    const safe = userMessage(error);
    return NextResponse.json({ success: false, error: { code: safe.code, message: safe.message } }, { status: safe.status });
  }
}
