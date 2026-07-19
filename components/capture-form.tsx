"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Check, Download, FileImage, FileText, LoaderCircle, Monitor, RotateCcw, Smartphone, Tablet } from "lucide-react";
import type { CaptureFormat, CaptureQuality, ViewportName } from "@/lib/capture/types";
import { VIEWPORTS } from "@/lib/capture/constants";

type Result = { id: string; format: CaptureFormat; width: number; height: number; downloadUrl: string; previewUrl?: string };

const steps = ["페이지 접속", "콘텐츠 로딩", "전체 페이지 캡처", "파일 생성"];

export function CaptureForm() {
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState<CaptureFormat>("png");
  const [viewport, setViewport] = useState<ViewportName>("desktop");
  const [quality, setQuality] = useState<CaptureQuality>(2);
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const selected = VIEWPORTS[viewport];
  const outputWidth = useMemo(() => selected.width * quality, [selected.width, quality]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setStatus("loading"); setError(""); setResult(null);
    try {
      const response = await fetch("/api/capture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, format, viewport, quality }) });
      const payload = await response.json() as { success: boolean; data?: Result; error?: { message: string } };
      if (!response.ok || !payload.success || !payload.data) throw new Error(payload.error?.message ?? "캡처를 완료하지 못했습니다.");
      setResult(payload.data); setStatus("done");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "알 수 없는 오류가 발생했습니다."); setStatus("error");
    }
  }

  return (
    <div className="capture-card">
      {status === "done" && result ? (
        <div className="result-panel">
          <div className="success-badge"><Check size={20} /></div>
          <div><p className="result-kicker">캡처 완료</p><h2>선명하게 저장됐어요.</h2><p>{result.width.toLocaleString()} × {result.height.toLocaleString()}px · {result.format.toUpperCase()}</p></div>
          {/* The original capture must remain unoptimized so its lossless pixels are not recompressed. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {result.previewUrl && <div className="preview"><img src={result.previewUrl} alt="캡처 결과 미리보기" /></div>}
          <div className="result-actions"><a className="primary-button" href={result.downloadUrl}><Download size={18} /> 파일 다운로드</a><button className="ghost-button" onClick={() => setStatus("idle")}><RotateCcw size={17} /> 다시 캡처</button></div>
        </div>
      ) : (
        <form onSubmit={submit}>
          <label className="field-label" htmlFor="capture-url">캡처할 웹페이지</label>
          <div className="url-row">
            <span className="protocol">https://</span>
            <input id="capture-url" type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="example.com/page" required disabled={status === "loading"} autoCapitalize="none" spellCheck={false} />
            <button type="submit" className="capture-button" disabled={status === "loading"}>{status === "loading" ? <LoaderCircle className="spin" size={20} /> : <>캡처하기 <ArrowRight size={19} /></>}</button>
          </div>

          <div className="options-grid">
            <fieldset><legend>파일 형식</legend><div className="segmented"><Option active={format === "png"} onClick={() => setFormat("png")} icon={<FileImage size={17} />} label="PNG" /><Option active={format === "pdf"} onClick={() => setFormat("pdf")} icon={<FileText size={17} />} label="PDF" /></div></fieldset>
            <fieldset><legend>화면 크기</legend><div className="segmented three"><Option active={viewport === "desktop"} onClick={() => setViewport("desktop")} icon={<Monitor size={17} />} label="PC" /><Option active={viewport === "tablet"} onClick={() => setViewport("tablet")} icon={<Tablet size={17} />} label="태블릿" /><Option active={viewport === "mobile"} onClick={() => setViewport("mobile")} icon={<Smartphone size={17} />} label="모바일" /></div></fieldset>
            <fieldset><legend>화질</legend><div className="segmented"><Option active={quality === 2} onClick={() => setQuality(2)} label="고화질 2×" /><Option active={quality === 3} onClick={() => setQuality(3)} label="최고 3×" /></div></fieldset>
          </div>
          <div className="output-note"><span>예상 출력</span><strong>{outputWidth.toLocaleString()}px 너비 · {format === "png" ? "무손실 PNG" : "벡터 PDF"}</strong></div>
          {status === "loading" && <div className="progress" aria-live="polite"><div className="progress-bar"><span /></div><p>최고 화질로 페이지를 캡처하고 있습니다…</p><div className="steps">{steps.map((step, index) => <span key={step} className={index === 0 ? "active" : ""}>{index + 1}. {step}</span>)}</div></div>}
          {status === "error" && <div className="error-box" role="alert">{error}</div>}
        </form>
      )}
    </div>
  );
}

function Option({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon?: React.ReactNode; label: string }) {
  return <button type="button" className={active ? "option active" : "option"} onClick={onClick} aria-pressed={active}>{icon}{label}</button>;
}
