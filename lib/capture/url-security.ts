import dns from "node:dns/promises";
import net from "node:net";
import { CaptureError } from "./errors";
import { MAX_URL_LENGTH } from "./constants";

const blockedHosts = new Set(["localhost", "localhost.localdomain", "0.0.0.0"]);

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    return normalized === "::" || normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb") || normalized.startsWith("::ffff:127.") || normalized.startsWith("::ffff:10.") || normalized.startsWith("::ffff:192.168.");
  }
  return true;
}

export function normalizeUrl(input: string): URL {
  const raw = input.trim();
  if (!raw || raw.length > MAX_URL_LENGTH) throw new CaptureError("INVALID_URL", "올바른 웹페이지 주소를 입력해 주세요.");
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(raw);
  let url: URL;
  try { url = new URL(hasScheme ? raw : `https://${raw}`); } catch { throw new CaptureError("INVALID_URL", "올바른 웹페이지 주소를 입력해 주세요."); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new CaptureError("UNSUPPORTED_PROTOCOL", "HTTP 또는 HTTPS 주소만 사용할 수 있습니다.");
  if (url.username || url.password) throw new CaptureError("INVALID_URL", "로그인 정보가 포함된 주소는 사용할 수 없습니다.");
  if (blockedHosts.has(url.hostname.toLowerCase())) throw new CaptureError("PRIVATE_ADDRESS", "내부 네트워크 주소는 캡처할 수 없습니다.");
  return url;
}

export async function assertPublicUrl(url: URL): Promise<void> {
  if (net.isIP(url.hostname) && isPrivateIp(url.hostname)) throw new CaptureError("PRIVATE_ADDRESS", "내부 네트워크 주소는 캡처할 수 없습니다.");
  let addresses: Array<{ address: string; family: number }>;
  try { addresses = await dns.lookup(url.hostname, { all: true, verbatim: true }); } catch { throw new CaptureError("DNS_FAILED", "웹사이트 주소를 찾을 수 없습니다.", 422); }
  if (!addresses.length || addresses.some(({ address }) => isPrivateIp(address))) throw new CaptureError("PRIVATE_ADDRESS", "내부 네트워크 주소는 캡처할 수 없습니다.");
}
