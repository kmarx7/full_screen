export type CaptureFormat = "png" | "pdf";
export type CaptureQuality = 2 | 3;
export type ViewportName = "desktop" | "tablet" | "mobile";

export type CaptureRequest = { url: string; format: CaptureFormat; quality: CaptureQuality; viewport: ViewportName };
export type CaptureResult = { id: string; path: string; mimeType: string; filename: string; format: CaptureFormat; width: number; height: number };
