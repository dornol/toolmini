# HWP 시험 파일

| 파일 | 출처 · 라이선스 |
| --- | --- |
| `hwplib/*.hwp` | [neolord0/hwplib](https://github.com/neolord0/hwplib) `sample_hwp/` (커밋 `db5269ff723e88626403e3f2b7335ef77213b4f9`) · Apache-2.0 (`hwplib/LICENSE`) |
| `hwpxlib/*.hwpx` | [neolord0/hwpxlib](https://github.com/neolord0/hwpxlib) `testFile/` (커밋 `5c41a49b6af635cc2e9fa36f3b85f737e69ffb2b`) · Apache-2.0 (`hwpxlib/LICENSE`) |
| `report.hwpx` | 이 저장소에서 만든 가짜 보고서. `make-report.mjs` 로 만들었다 (HTML → HWPX 는 [hwp-convert](https://www.npmjs.com/package/hwp-convert) 1.13, MIT; 프로젝트 의존성이 아니므로 다시 만들 때만 따로 설치) |

파일은 고치지 않고 원본 그대로 두었다.

같은 두 저장소의 나머지 시험 파일(표·각주미주·수식·그림·머리글꼬리글·글상자·누름틀·덧말·숨은설명·배포용 문서 등)은
다른 회사 로고(Daum·Google)나 사진, 실제 기관의 공고문이 들어 있어 저장소에 넣지 않는다.
`tests/docker/hwp-samples.test.mjs` 가 위 커밋에 고정된 주소에서 `tests/.cache` 로 받아 SHA-256 을 확인한 뒤 쓴다 (`npm run test:docker`).
