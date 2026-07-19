import type { ViewportName } from "./types";

export const VIEWPORTS: Record<ViewportName, { width: number; height: number; label: string }> = {
  desktop: { width: 1440, height: 900, label: "PC" },
  tablet: { width: 768, height: 1024, label: "태블릿" },
  mobile: { width: 390, height: 844, label: "모바일" },
};

export const MAX_URL_LENGTH = 2048;
