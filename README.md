# FullSnap

웹페이지 전체를 고해상도 PNG 또는 PDF로 저장하는 Next.js MVP입니다. PNG는 2×/3× DPR 무손실 캡처를 지원하고 PDF는 Chromium 인쇄 렌더링으로 생성합니다.

## 실행

```bash
npm install
npx playwright-core install chromium
cp .env.example .env.local
npm run dev
```

브라우저에서 `http://localhost:3000`을 엽니다.

## 로그인 페이지 캡처 확장 프로그램

Meta AI, ChatGPT, Notion처럼 로그인이 필요한 페이지는 [`extension`](./extension) 폴더의 Chrome 확장 프로그램으로 캡처할 수 있습니다. 설치 및 사용법은 [`extension/README.md`](./extension/README.md)를 참고하세요.

## 검증

```bash
npm test
npm run typecheck
npm run build
```

## 환경 변수

- `CAPTURE_TIMEOUT_MS`: 페이지 처리 제한 시간(기본 30000)
- `CAPTURE_MAX_PAGE_HEIGHT`: CSS 픽셀 기준 최대 페이지 높이(기본 30000)
- `CAPTURE_FILE_TTL_MINUTES`: 임시 결과 보관 시간(기본 60분)

## 알려진 제약

- 로그인, CAPTCHA, 강한 봇 차단이 적용된 페이지는 캡처하지 못할 수 있습니다.
- 현재 MVP는 이미지 엔진 한도를 피하기 위해 30,000 CSS px보다 긴 페이지를 거부합니다.
- 로컬에서는 시스템 임시 폴더를, Vercel에서는 private Vercel Blob 저장소를 사용합니다.
- 운영 환경에서는 만료된 Blob을 정기 삭제하는 Cron 작업과 별도 캡처 Worker 도입을 권장합니다.
- 운영 환경에서는 Redis 기반 rate limit과 정기 파일 정리 작업을 추가해야 합니다.
