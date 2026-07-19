import { describe, expect, it } from "vitest";
import { isPrivateIp, normalizeUrl } from "./url-security";

describe("URL security", () => {
  it("adds https to a hostname", () => expect(normalizeUrl("example.com").href).toBe("https://example.com/"));
  it("rejects unsupported protocols", () => expect(() => normalizeUrl("file:///etc/passwd")).toThrow());
  it("rejects localhost", () => expect(() => normalizeUrl("http://localhost:3000")).toThrow());
  it.each(["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "::1"])("detects private IP %s", (ip) => expect(isPrivateIp(ip)).toBe(true));
  it("allows a public IP", () => expect(isPrivateIp("1.1.1.1")).toBe(false));
});
