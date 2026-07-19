export class CaptureError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); this.name = "CaptureError"; }
}

export function userMessage(error: unknown) {
  if (error instanceof CaptureError) return error;
  if (error instanceof Error && /Timeout|timeout/i.test(error.message)) return new CaptureError("CAPTURE_TIMEOUT", "페이지 응답 시간이 너무 오래 걸립니다.", 504);
  return new CaptureError("CAPTURE_FAILED", "페이지를 캡처하지 못했습니다. 잠시 후 다시 시도해 주세요.", 500);
}
