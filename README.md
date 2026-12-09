# toolmini

서버 없이 브라우저에서만 동작하는 개발자 도구 모음. SvelteKit(adapter-static)으로 정적 빌드해 GitHub Pages에 배포합니다.

## 도구

| 경로 | 설명 | 라이브러리 |
|------|------|-----------|
| `/bcrypt` | bcrypt 해시 생성 / 매치 검증 | bcryptjs |
| `/hash` | MD5, SHA-1/2/3, Keccak, BLAKE2/3, RIPEMD, SM3, Whirlpool, CRC32, xxHash64 + HMAC, 파일 해시, 해시 비교 | hash-wasm |
| `/jwt` | JWT 디코딩, 만료 확인, HS256/384/512 서명 검증 | WebCrypto |
| `/base64` | 텍스트/파일 Base64, URL-safe | - |
| `/uuid` | UUID v4 / v7 | - |
| `/md-to-pdf` | Markdown 미리보기 → 인쇄로 PDF 저장, HTML 저장 | marked, highlight.js, DOMPurify |
| `/image-convert` | 이미지 포맷 변환 + 리사이즈 | Canvas |

## 개발

```sh
npm install
npm run dev       # http://localhost:5173
npm run check     # 타입 체크
npm run build     # build/ 에 정적 파일 생성
npm run preview
```

## 배포 (GitHub Pages)

1. GitHub 저장소에 push
2. 저장소 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 변경
3. `main` 브랜치에 push 하면 `.github/workflows/deploy.yml` 이 빌드 후 배포

`https://<user>.github.io/<repo>/` 하위 경로에 맞춰 `BASE_PATH=/<repo>` 로 빌드합니다.
커스텀 도메인이나 `<user>.github.io` 저장소라면 워크플로의 `BASE_PATH` 를 `''` 로 바꾸세요.

## 도구 추가하기

1. `src/routes/<slug>/+page.svelte` 작성
2. `src/lib/tools.ts` 의 `tools` 배열에 등록 (사이드바·홈 카드에 자동 반영)
