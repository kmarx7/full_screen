import { z } from "zod";

export const captureSchema = z.object({
  url: z.string().min(1).max(2048),
  format: z.enum(["png", "pdf"]),
  viewport: z.enum(["desktop", "tablet", "mobile"]),
  quality: z.union([z.literal(2), z.literal(3)]),
});
