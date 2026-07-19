import { CaptureForm } from "@/components/capture-form";
import { Check, ScanLine, ShieldCheck, Sparkles } from "lucide-react";

export default function Home() {
  return (
    <main>
      <nav className="nav shell" aria-label="주요 메뉴">
        <a className="brand" href="#top" aria-label="FullSnap 홈">
          <span className="brand-mark"><ScanLine size={20} /></span>
          FullSnap
        </a>
        <span className="nav-note"><span /> 무료 MVP</span>
      </nav>

      <section className="hero shell" id="top">
        <div className="eyebrow"><Sparkles size={14} /> 픽셀 하나까지 선명하게</div>
        <h1>긴 웹페이지도<br /><em>한 장에 온전히.</em></h1>
        <p className="hero-copy">URL만 붙여 넣으세요. 스크롤 끝까지 읽고, 원본에 가까운 초고화질 PNG와 PDF로 만들어 드립니다.</p>
        <CaptureForm />
        <div className="trust-row" aria-label="서비스 특징">
          <span><Check size={15} /> 무손실 PNG</span>
          <span><Check size={15} /> 최대 3× 해상도</span>
          <span><Check size={15} /> 회원가입 없음</span>
        </div>
      </section>

      <section className="features shell" aria-label="주요 기능">
        <article><span className="feature-icon"><ScanLine size={21} /></span><div><h2>스크롤 끝까지</h2><p>지연 로딩 콘텐츠를 불러온 뒤 페이지 전체를 빠짐없이 담습니다.</p></div></article>
        <article><span className="feature-icon violet"><Sparkles size={21} /></span><div><h2>최대 3배 초고화질</h2><p>텍스트와 이미지를 또렷하게 보존해 검수와 포트폴리오에도 충분합니다.</p></div></article>
        <article><span className="feature-icon green"><ShieldCheck size={21} /></span><div><h2>안전한 URL 처리</h2><p>내부 네트워크와 위험한 주소를 차단하고 결과는 자동 만료됩니다.</p></div></article>
      </section>

      <footer className="shell footer"><span>© 2026 FullSnap</span><span>로그인이 필요한 페이지와 일부 보안 페이지는 캡처되지 않을 수 있습니다.</span></footer>
    </main>
  );
}
