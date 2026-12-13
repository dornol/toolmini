# toolmini

서버 없이 브라우저에서만 동작하는 개발자 도구 모음. SvelteKit(adapter-static)으로 정적 빌드해 GitHub Pages에 배포합니다.

## 도구

홈 화면의 **아무거나 붙여 넣기** 칸에 로그·명령·JSON·토큰·인증서·SQL·cron 식 등을 붙여 넣으면 맞는 도구를 근거와 함께 추천하고(`src/lib/detect.ts`), 고른 도구를 내용이 채워진 채로 엽니다(`src/lib/handoff.ts`, sessionStorage 로만 넘기고 받는 즉시 지움). curl -v·스레드 덤프·Dockerfile·compose 처럼 도구 안의 탭이 따로 있으면 그 탭으로 엽니다.

본문 폭은 기본 1152px 이고, 표·이미지·나란히 비교처럼 넓을수록 보기 좋은 도구(JSON·Diff·이미지 편집·CSV·PDF·API 요청·Docker·Access log)는 화면 폭을 다 씁니다. 사이드바 아래 **넓게 보기**를 켜면 모든 도구를 넓게 봅니다(데스크톱만, 이 브라우저의 localStorage 에 저장). 왼쪽 메뉴는 다른 도구로 옮기거나 모바일에서 메뉴를 열면 지금 도구가 보이게 스크롤합니다.

| 경로 | 설명 | 라이브러리 |
|------|------|-----------|
| `/password-hash` | bcrypt · Argon2id/i/d · scrypt · PBKDF2(Django) · crypt `$1$` `$5$` `$6$` `$apr1$` · `{SHA}` 생성 / 형식 자동 감지 검증 | bcryptjs, hash-wasm |
| `/password` | 비밀번호 생성기 (길이·문자 종류, 엔트로피 표시, 대량 생성) | - |
| `/keypair` | 비대칭키 생성기. RSA · ECDSA · Ed25519 · X25519 → PEM / OpenSSH / JWK (WebCrypto). **양자내성 (PQC)** 탭: ML-KEM · ML-DSA · SLH-DSA (NIST PQC) → PEM / Raw / JWK, 서명·캡슐화 테스트 (예전 `/pq-keypair` 는 이 탭으로 이동) | WebCrypto, @noble/post-quantum |
| `/hash` | MD5, SHA-1/2/3, Keccak, BLAKE2/3, RIPEMD, SM3, Whirlpool, CRC32, xxHash64 + HMAC, 파일 해시, 해시 비교 | hash-wasm |
| `/aes` | AES-GCM/CBC/CTR/ECB, ChaCha20-Poly1305 · `openssl enc` 호환 비밀번호 암호화 (PBKDF2 / EVP_BytesToKey) | @noble/ciphers, @noble/hashes |
| `/jasypt` | Jasypt(StandardPBEStringEncryptor) 호환 암호화·복호화: jasypt-spring-boot 6.x(AES-256, 반복 210,000)·3.x~5.x(AES-256, 반복 1,000)·2.x 이하(PBEWithMD5AndDES) 기본값 외 15개 알고리즘, IV·반복·base64/hex, ENC(...) 풀기·DEC(...) 암호화 설정 파일 일괄 변환, 알고리즘·반복 수 추정, Spring 설정·CLI 명령 | @noble/hashes, @noble/ciphers |
| `/x509` | X.509 인증서·체인·CSR·PKCS#7 해석, 만료·SAN·지문·공개 키 핀, 서명 검증(RSA·PSS·ECDSA·EdDSA·ML-DSA)·체인 순서·도메인 확인 | @noble/curves, @noble/post-quantum |
| `/keystore` | Java 키스토어: JKS·JCEKS·PKCS12(최신 AES·옛 3DES/RC2·PBMAC1, OpenSSL BER 포함) 열기, 항목·인증서 사슬·만료일·지문, 키 비밀번호가 다른 항목 풀기, JCEKS 비밀 키·importpass 값 보기, 별칭 변경·삭제·합치기, PEM 개인키(PKCS#8·PKCS#1·SEC1·암호화)·인증서 추가, 자체 서명 인증서(RSA·EC, SAN) → PKCS12·PKCS12 옛 형식·JKS·비밀번호 없는 truststore 로 저장, Spring Boot 설정 예시 | @noble/hashes, @noble/ciphers, @noble/curves |
| `/jwt` | JWT 디코딩·만료 확인, HS·RS·PS·ES·EdDSA 서명 검증(PEM·JWK·JWKS)과 토큰 서명·생성 | WebCrypto, @noble/curves |
| `/oauth` | OAuth · OIDC 도우미: PKCE code_verifier·code_challenge(S256·plain) 만들기와 검사, 인가 요청 URL 만들기(state·nonce·PKCE), 인가 요청·콜백 URL 읽기(파라미터 뜻, 보낸 state·issuer 와 비교, `login_required`·`invalid_grant` 같은 오류 코드 풀이, 프래그먼트 응답), 토큰 요청 curl(공개 클라이언트·client_secret_basic·post), discovery 문서 점검(필수 항목, PKCE·response_type·서명 알고리즘), id_token 검사(JWKS 서명, typ·iss·aud·azp·exp·iat·nbf·auth_time·max_age·nonce·at_hash·c_hash) | WebCrypto |
| `/base64` | 텍스트/파일 Base64, URL-safe | - |
| `/url` | 퍼센트 인코딩(UTF-8·EUC-KR·CP949, encodeURIComponent·RFC 3986·Java URLEncoder 방식), URL 분해·쿼리 파라미터 편집 | - |
| `/uuid` | UUID v4 / v7, ULID(단조 증가) 생성 · ID에서 생성 시각 추출 | - |
| `/timestamp` | Unix 초·ms·µs·ns ↔ 날짜, KST 등 시간대 변환 (DST 처리) | Intl |
| `/cron` | crontab·Spring·Quartz cron 한국어 해석, 시간대별 다음 실행 시각, 방언 변환, 코드 스니펫 | - |
| `/ascii` | ASCII 표(제어 문자 이름·이스케이프·Ctrl 키, Latin-1·Windows-1252 차이와 깨진 글자), 문자 ↔ 10진·16진·`\u`·`&#x;`·`%XX` 변환과 되돌리기, 키보드 key·code·keyCode·IME 조합 확인 | - |
| `/bytes` | 문자열·정수·실수·타임스탬프 ↔ 바이트, 엔디안, hex/Base64/Java `byte[]`, 역해석, hex dump | - |
| `/protobuf` | Protobuf 디코더: .proto 없이 16진수·Base64 바이트를 필드 트리로 (varint → uint·int·sint·bool, i32/i64 → fixed·sfixed·float·double, len → 문자열·중첩 메시지·packed·바이트, proto2 그룹), protoc --decode_raw 와 같은 출력(무작위 400개 비교 일치), gRPC·gRPC-Web 프레임 벗기기, 필드 바이트 위치 | - |
| `/json` | JSON 포매터: 접는 트리·검색·경로 복사, 정렬/압축/키 정렬, 큰 숫자·중복 키 보존, 주석·후행 쉼표 허용, 이스케이프된 JSON 풀기. **jq · JSONPath** 탭(같은 입력): 진짜 jq(1.8.2, WebAssembly — 처음 쓸 때 0.9MB 내려받음)로 식 실행(-r·-c·-s·-S·-n·-R), 자주 쓰는 식, jq 명령줄 복사·링크 공유. JSONPath 는 RFC 9535 직접 구현(공식 적합성 시험 753/753), 값과 정규화 경로, 오류 위치 표시 (예전 `/jq` 는 이 탭으로, `#jq=` 링크도 그대로 열림) | jq-wasm |
| `/hwp` | 한글·워드 문서: HWP 5.0 · HWPX(· HWP 3.0) 보기와 내용 꺼내기, 워드(.docx)는 라이브러리 없이 zip·XML 을 직접 읽어 같은 꺼내기 탭(간단 보기·텍스트·Markdown·표 CSV·그림·문서 정보; 제목 수준·목록 번호·굵게/기울임/첨자·링크·세로/가로 병합 표·머리글/바닥글·각주·글상자 글, 원본 보기는 한글 문서만). **원본 보기**: rhwp(Rust → WebAssembly, MIT)로 쪽을 SVG 로 그려 원본에 가깝게(표 테두리·배경색·글꼴 크기·머리말·덧말), 화면 가까운 쪽만 그림, 폭 맞춤/실제 크기, 인쇄 · PDF로 저장. 엔진이 커서(약 29MB, gzip 11MB) 이 탭에서 버튼을 눌렀을 때만 받고 워커에서 돌린다. 배포용(복사·인쇄 제한) 문서는 원본 보기로 볼 수만 있다(선택·복사·인쇄 막음). 수식은 한컴 수식 글꼴(HyhwpEQ)이 없으면 네모로 보인다. **꺼내기**: unhwp(약 2MB)로 간단 보기(병합 셀 포함), 텍스트·Markdown 복사·받기, 표마다 CSV(엑셀용 BOM)·엑셀 붙여넣기용 TSV·Markdown 표, 병합된 칸 값 채우기, 한 칸짜리 틀 표 거르기, 그림 받기, 문서 정보. 꺼내기의 한계(unhwp 0.25): 배포용 문서 본문, 덧말이 붙은 글, HWPX 수식·꼬리말 | @iyulab/unhwp, @rhwp/core |
| `/regex` | 정규식 테스터 (Web Worker + 타임아웃으로 무한 백트래킹 방지), 그룹·치환·split, Java/Python 코드 | - |
| `/diff` | 텍스트 diff (나란히/통합, 단어·글자 강조, unified patch) · JSON 구조 비교 | diff |
| `/text` | camelCase·snake_case 변환, DB 컬럼 길이·바이트(UTF-8·CP949), 보이지 않는 문자·NFD 찾기, 똑같아 보이는 다른 문자(homoglyph: 라틴에 섞인 키릴·그리스 글자, 통째로 키릴인 영단어, 전각·수학 글자, `xn--` 퓨니코드 도메인) 찾아 라틴으로 바꾸기, 한영 오타·자모·초성 | - |
| `/mojibake` | 깨진 한글 복구: UTF-8·CP949(EUC-KR)·ISO-8859-1·Windows-1252 잘못 읽기 6가지와 두 번 깨진 경우를 되돌려 후보를 한국어다움(KS X 1001 완성형 비율)으로 정렬, 원인 설명, 되돌릴 수 없는 ?·� 진단, 정상 글이 어떻게 깨지는지 미리보기 | - |
| `/yaml` | Spring YAML ↔ properties ↔ JSON ↔ 환경변수·K8s env, YAML 1.1 함정(0123→83, off→false) 표시 | yaml |
| `/codegen` | JSON → Kotlin data class·Java record·TypeScript interface·Go struct (중첩 객체는 클래스로, 배열 원소 합치기, null·빠진 필드 → nullable, 날짜·UUID·큰 수 타입, Jackson·kotlinx.serialization 어노테이션). **DDL → JPA Entity** 탭: MySQL·PostgreSQL·Oracle·SQL Server `CREATE TABLE` 을 Kotlin·Java(Lombok) Entity 로(IDENTITY·UUID 생성, 복합 키 `@IdClass`, FK → `@ManyToOne(LAZY)`, 유니크 제약, 길이·정밀도, jakarta·javax) | - |
| `/sql` | MyBatis·Hibernate·JdbcTemplate·p6spy(`elapsed=…ms sql=…`) 로그의 `?` 에 파라미터 채우기(방언별 리터럴), SQL 정렬·압축, 한 줄 로그에서 `--` 주석이 뒤 SQL을 삼키지 않게 줄바꿈 복원 | sql-formatter |
| `/explain` | 실행 계획 보기: PostgreSQL EXPLAIN (텍스트·JSON, ANALYZE·BUFFERS, psql 표 출력 그대로), MySQL EXPLAIN ANALYZE·FORMAT=TREE·JSON(v1·v2)·표·\\G, MariaDB FORMAT=JSON·ANALYZE·표(rowid filter 포함), IDE 에서 머리줄 없이 복사한 표 행 → 트리, 단계별 자기 시간·비율, 행 수 추정 오차, 전체 스캔·디스크 정렬·해시 배치·filesort·임시 테이블·join buffer·상관 서브쿼리·통계 오래됨 힌트 | - |
| `/fakedata` | 테스트 데이터: 한글 이름·주소·휴대폰(010-0xxx)·사업자등록번호(체크섬)·이메일(example.com)·날짜·금액 등 40여 종 → 미리보기·JSON·JSON Lines·CSV(엑셀용 BOM)·SQL INSERT(MySQL·PostgreSQL·Oracle·SQL Server). CREATE TABLE 에서 컬럼 이름·타입·길이·ENUM·키를 읽어 값 종류 추론(Oracle 바이트 길이·NUMBER 정밀도 반영), NULL 비율·고유, 시드 고정, 최대 10만 행. 주민등록번호는 만들지 않음 | - |
| `/qr` | QR(텍스트·Wi-Fi·연락처·메일·전화·SMS, 로고) · 바코드 12종(EAN·Code128·DataMatrix·PDF417 등) 생성 / 이미지에서 읽기 | qrcode, bwip-js, zxing-wasm |
| `/md-to-pdf` | Markdown 미리보기 → 인쇄로 PDF 저장, HTML 저장, mermaid 다이어그램. **Mermaid 편집기** 탭(`?tab=mermaid`): 고치는 대로 그려 보기(문법 오류 줄 표시, 마지막 그림 유지), 예시 9종(순서도·시퀀스·ERD·클래스·상태·간트·파이·마인드맵·git), 테마, SVG·PNG(2배, HTML 글상자 없이 다시 그려 저장) 저장, Markdown 블록 복사·문서에 넣기 | marked, highlight.js, DOMPurify, mermaid |
| `/csv` | CSV·엑셀: `.xlsx`(zip·XML 직접 읽기, 시트·숨김 시트·날짜 서식·1904 날짜·수식 계산값)와 CSV(UTF-8·BOM·UTF-16·CP949 자동, 구분자 자동)를 표로 보기·정렬·찾기. 엑셀이 망가뜨린 값 짚기: 앞자리 0 빠진 전화·우편번호, 지수 표기·15자리 넘는 숫자, 날짜로 바뀐 값, 계산값 없는 수식, 깨진 한글, 칸 수 다른 줄, 겹치는 머리글. 바꾸기: JSON(앞자리 0·긴 번호는 글자로, 열 단위 타입), SQL INSERT(MySQL·PostgreSQL·Oracle·SQL Server, 열 타입 추정 CREATE TABLE, 묶음 크기), Markdown 표, CSV(BOM·="00123" 보존), 엑셀 붙여넣기용 TSV. `.xls` 옛 형식은 안내만 | — |
| `/mask` | 민감정보 가리기: 이메일·전화·주민/외국인등록번호(생년월일 자리 확인)·카드번호(카드사 앞자리·Luhn)·IPv4/IPv6·MAC·JWT·API 키(AWS·GitHub·Slack·Google·OpenAI·Anthropic·Stripe 등)·Authorization/쿠키 값·password/secret/token 값·URL 속 비밀번호·개인키 블록·홈 폴더 사용자·도메인(기본 꺼짐)·직접 넣은 말. 같은 값은 같은 가짜 값(문서용 IP 대역·example.com)이나 이름표로, 바꾼 값 목록(원래 값은 화면에서만). 고른 종류만 기억하고 직접 넣은 말은 저장하지 않음 | — |
| `/pdf` | PDF 합치기·나누기·쪽 편집: 여러 PDF·그림(JPG·PNG 는 그대로, WebP·GIF 등은 PNG 로 바꿔)을 넣고 쪽 미리보기(pdf.js 워커)에서 끌어 순서 바꾸기(고른 쪽 함께), 돌리기·지우기·복제·순서 뒤집기, Shift 범위 고르기. 한 PDF 로 받기, 고른 쪽만 받기, 범위(`1-3, 5, 8-끝`)·몇 쪽씩 나눠 받기. 열기 암호 걸린 PDF(AES·RC4)는 암호로 풀어서 다루고, 받을 파일에 새 열기 암호(AES-256). 그림 쪽은 A4·Letter 에 맞추거나(가로 그림은 가로 용지) 그림 크기 그대로. 쪽을 통째로 옮기므로 글자 선택·검색은 유지, 책갈피는 옮기지 않음 | @cantoo/pdf-lib, pdfjs-dist |
| `/image-edit` | 모자이크·블러·가리기·강조, 사각형·타원·화살표·선·펜·형광펜·텍스트·번호, 돋보기(끈 영역을 옆에 2~6배로 보여 주는 렌즈, 렌즈·원본 영역 따로 옮기기, 렌즈 속은 가리기·모자이크를 먼저 적용한 그림이라 나중에 가려도 원본이 드러나지 않음). 그린 뒤 선택·이동·크기 조절·스타일 변경, 비율 자르기·회전·반전·크기 바꾸기, 확대/이동, 밝기 보정, 되돌리기, 단축키(`?`). **민감정보 자동 가리기**: `/ocr` 과 같은 PaddleOCR 모델(처음 한 번 약 17MB, 함께 저장)로 글자를 읽고 `/mask` 와 같은 규칙으로 이메일·전화·주민번호·카드번호·IP·토큰·API 키·비밀번호 값·직접 넣은 말을 찾아 그 글자 부분만 가리기·모자이크·블러 객체로 덮음(이름은 남기고 값만, 찾은 목록에서 선택). **자동 저장**: 원본과 편집 내용을 이 브라우저 IndexedDB 에만 저장해 새로 고치거나 닫아도 "이어서 편집" (끄면 저장본도 지움). **여러 장 변환** 탭: 여러 이미지를 PNG·JPG·WebP·AVIF 로 바꾸고 크기 맞추기, 하나를 골라 편집 탭에서 열기 (예전 `/image-convert` 는 이 탭으로 이동). **배경 제거** 탭: AI 배경 제거 (버튼을 눌러야 모델 다운로드, IndexedDB 저장·SHA-256 검증, Web Worker) · 투명 PNG, 결과를 편집 탭에서 열기·편집 중인 이미지를 배경 제거로 보내기 (예전 `/bg-remove` 는 이 탭으로 이동) | Canvas, onnxruntime-web (ORMBG, MODNet) |
| `/ocr` | 글자 인식: PaddleOCR PP-OCRv5 mobile(글자 영역 찾기 + 한국어·영어 인식, 합쳐 약 17MB, Apache-2.0)을 onnxruntime-web 으로 브라우저에서 실행. 붙여넣기(⌘V)·끌어놓기, 찾은 영역 표시, 줄별 확신도, 코드·로그 들여쓰기 유지, 띄어쓰기 보정. 모델은 처음 한 번 Hugging Face(커밋 고정·SHA-256 확인)에서 받아 IndexedDB 에 저장. 시험 이미지 16장 평균 문자 오류율: 스크린샷 2.5%, 사진 흉내 3.2% (Tesseract.js 는 0.9%·21%) | onnxruntime-web |
| `/color` | HEX·RGB·HSL·OKLCH·Lab 변환, WCAG 대비 검사와 기준을 넘는 색 제안, 명도 단계 팔레트 | - |
| `/dns` | DNS-over-HTTPS 조회 (레코드·PTR·DNSSEC·Cloudflare/Google 비교·자동 대체), SPF·DMARC·DKIM 점검 | - |
| `/curl` | curl ↔ fetch·Java HttpClient·Spring RestClient·Python requests, 크롬 Copy as cURL/fetch·HTTP 원문 읽기. **curl -v 출력 분석** 탭(`#verbose`): 요청마다(리다이렉트 한 번이 하나) 연결(새 연결·재사용·프록시 터널)·TLS·상태·Location·쿠키·Authorization 을 이어 그린 흐름과 원본 줄. 진단은 확인한 사실과 추정 원인·확인 명령을 나눠 적음: 리다이렉트 고리, -b·-c 가 없어 쿠키를 저장하지 않아 생기는 로그인 고리, 다른 호스트로 넘어가며 빠진 Authorization(→ 401), 301/302 의 POST→GET, HTTPS→HTTP, -L 없이 멈춘 3xx, HTTP 4xx·5xx(응답 서버·WWW-Authenticate·Retry-After), 프록시(환경 변수·CONNECT 거부), 시간 초과(연결 중/응답 대기/전송 중 구분)·빈 응답·HTTP/2 스트림 오류, TLS 오류는 TLS 분석기 진단. 호스트·IP·토큰·쿠키 값 가리기 | - |
| `/requests` | API 요청 모음 (Postman 처럼, 보내기 없음): 요청을 폼(메서드·주소·쿼리·헤더 표, 본문 raw·x-www-form-urlencoded·form-data·파일, 인증 Bearer·Basic·API 키, -L·-k·제한 시간)으로 편집하고 모음·폴더로 정리(추가·복제·위아래·지우기·찾기). `{{변수}}` 는 환경(로컬·운영 등) > 모음 변수 순으로 바꿔 끼우고, 인증은 폴더·모음에서 물려받음. curl·fetch·Java HttpClient·Spring RestClient·Python requests 코드로 뽑고(변수 그대로 두기·비밀 값 가리기), `curl -v` 명령 복사 → curl -v 분석으로 이어짐. 가져오기: Postman Collection v2.0·v2.1·Postman 환경·Insomnia v4·HAR(정적 파일·브라우저 전용 헤더 빼고, 본문 원문만 있는 form·multipart 도 풀어서)·curl 명령·**OpenAPI 3.0·3.1·Swagger 2.0**(JSON·YAML, 파일·붙여 넣기·주소에서 받기(CORS 허용 시)): 태그는 폴더, 서버 주소는 `{{baseUrl}}`(서버가 여럿이면 서버마다 환경), 경로 변수는 모음 변수, 필수 쿼리·헤더만 켬, 본문은 예시 또는 스키마($ref·allOf·oneOf·readOnly 반영)로 채움, 보안 스킴은 Bearer·Basic·API 키(OAuth2 는 Bearer `{{accessToken}}`)로. 내보내기: 전체 백업(이 도구 형식), Postman Collection v2.1·환경 (비밀 값은 기본으로 비움). localStorage 에만 저장 | - |
| `/openapi-diff` | OpenAPI 비교: Swagger 2.0·OpenAPI 3.0·3.1(JSON·YAML) 두 버전에서 기존 클라이언트를 깨뜨리는 변경을 요청·응답 방향에 맞춰 판정(없어진 엔드포인트·파라미터·응답 필드, 새 필수 값, 타입·format·nullable·enum·제약 변경, 성공 상태 코드·미디어 타입·인증 변경), 주의·정보로 나누고 Markdown 으로 복사. 판정은 oasdiff 와 대조 | yaml |
| `/http` | HTTP 상태 코드(Spring 6·7 `HttpStatus` 상수, 그 코드가 되는 예외, nginx·Cloudflare·ALB 코드), 헤더 레퍼런스(`HttpHeaders` 상수), CORS 점검(사전 요청 여부·실패 원인·고치는 법·Spring 설정·재현 curl) | - |
| `/ip` | IPv4·IPv6 CIDR 범위·넷마스크, 서브넷 나누기, 허용 목록 포함 확인, 대역 병합 | - |
| `/ssh` | SSH 연결·키·config 분석. **연결 로그** 탭: `ssh -v`·`-vv`·`-vvv` 출력(OpenSSH 리눅스·macOS·Windows) → 이름 풀기·TCP 연결·버전 교환·키 교환·호스트 키 확인·인증·세션 단계별 통과/실패/로그 끝남(응답 대기 중 복사)/도달 못함 흐름도, 단계마다 근거 원본 줄 펼치기. 진단은 로그에서 확인한 사실과 추정 원인·확인 명령을 나눠 적음: DNS·거부·시간 초과, 배너 전 끊김(fail2ban·PerSourcePenalties), 알고리즘 불일치(양쪽 제안 비교), 호스트 키 바뀜·모름, 공개 키 거부·키 파일 권한·RSA SHA-1·시도 횟수 초과, 점프 호스트(-J·ProxyCommand)의 두 ssh 출력을 호스트별로 나눠 보기(-J 가 -i 를 넘기지 않음, 포워딩 꺼짐). 여러 번 실행한 출력 나누기, 호스트·IP·계정·지문 가리기와 가린 로그 복사. PuTTY 출력은 지원하지 않음. **키** 탭: 개인키 형식(OpenSSH·PEM PKCS#1·SEC1·PKCS#8·암호 걸린 PKCS#8·PuTTY .ppk v2·v3) 판별, 암호(cipher·KDF·rounds), 공개키·지문(SHA256·MD5, `ssh-keygen -l` 과 같음)·`.pub` 줄 만들기, 함께 넣은 .pub 과 짝 맞추기, `invalid format` 원인(CRLF·끝 줄바꿈·들여쓰기·한 줄로 붙음·END 없음), SSH2(RFC4716) 공개키 → OpenSSH 줄, authorized_keys 옵션(from·command·restrict·expiry-time)·약한 키·중복, known_hosts(해시 줄 포함) 호스트·포트로 찾기(`ssh-keygen -F` 와 같음). **config** 탭: `~/.ssh/config` 에서 호스트마다 실제 적용되는 값(`ssh -G` 와 같은 규칙: 처음 값이 이김·IdentityFile 등은 쌓임·Host `!` 제외·Match host/user/all, `%h %r %p` 풀기)·나중 줄이라 무시된 줄, 점검(구체 Host 위의 `Host *`, 모르는 옵션, StrictHostKeyChecking no, 모든 호스트 ForwardAgent, IdentityFile 이 .pub, IdentitiesOnly 없이 키 여러 개) | - |
| `/tls` | TLS 핸드셰이크 분석: `openssl s_client`(1.1.1·3.x, `-brief`)·`curl -v`(OpenSSL·macOS) 출력 → TCP 연결·버전·암호 협상·서버 인증서·체인 신뢰·유효기간·호스트 이름·클라이언트 인증서·응용 계층 단계별 통과/실패/주의/확인 안 함 흐름도와 근거 원본 줄, 인증서 체인 그림(신뢰 루트·보내지 않은 중간 인증서 표시). 진단은 확인한 사실과 추정 원인·확인 명령을 나눠 적음: DNS·거부·평문 포트(wrong version number)·버전·암호 불일치, 만료·자체 서명·사설 루트·중간 인증서 누락(서버가 보낸 체인으로 구분)·약한 키, 이름 불일치, mTLS(요청·미전송·nginx 400). `-showcerts` PEM 은 직접 해석해 s_client 가 확인하지 않은 호스트 이름을 SAN 으로 비교, 기간은 로그 시각 기준. 호스트·IP·인증서 이름·PEM 가리기 | - |
| `/docker` | docker run ↔ compose 변환, Dockerfile 점검(BuildKit `--check` 규칙 + 모범 사례), Spring Boot Dockerfile·`.dockerignore` 만들기(Gradle·Maven, 층 나눈 jar, CDS), 컨테이너 메모리·CPU에서 JVM 힙·GC 계산과 Paketo 메모리 계산기, compose → Kubernetes 매니페스트. **구조 그림 · 점검** 탭: `docker-compose.yml` 은 호스트 포트 → 서비스(depends_on 순서) → 볼륨·호스트 경로·secret·config, 네트워크별 강조. Kubernetes 매니페스트(`---` 여럿·`kind: List`, Helm 은 `helm template` 결과)는 Ingress → Service →(selector) 워크로드 → ConfigMap·Secret·PVC·ServiceAccount, HPA. 상자를 누르면 이어진 것만 보이고 SVG 로 저장. 끊긴 연결 점검: 없는 네트워크·볼륨·서비스·secret, depends_on 순환, healthcheck 없는 service_healthy, 호스트 포트 충돌, 컨테이너 안 `localhost` 로 다른 서비스 부르기, container_name 중복 / Service selector 에 맞는 파드 없음, targetPort 이름·번호 불일치, Ingress 가 없는 Service·포트를 가리킴, ConfigMap·Secret 의 없는 키, YAML 에 없는 ConfigMap·Secret·PVC·ServiceAccount(실패 증상), Deployment selector·template 라벨 불일치, CPU requests 없는 HPA. run → compose·compose → K8s 탭의 결과를 "그림으로 보기"로 바로 확인 | yaml |
| `/nginx` | nginx 리버스 프록시 설정 만들기: upstream(여러 대·least_conn·ip_hash·keepalive), HTTPS(인증서 파일·Let's Encrypt), HTTP→HTTPS, HTTP/2(1.25.1+ `http2 on`·이전 버전 문법), HSTS, WebSocket(경로 지정), X-Forwarded 헤더, 업로드 크기·타임아웃, 초당 요청 제한(429), gzip·보안 헤더(location 상속 문제 처리), SPA + API, 정적 파일. Spring forward-headers·multipart 설정과 주의점. nginx 1.24·1.31 에서 nginx -t 와 실제 요청으로 검증 | - |
| `/stacktrace` | 스택트레이스: 로그에 섞인 예외 찾기·같은 예외 묶기, 근본 원인부터 보기(`... n more` 채움), 라이브러리 줄 접기·재귀 묶기, 흔한 예외(JPA·Spring·Jackson·커넥션 풀·TLS·OOM 등)의 원인 설명. 스레드 덤프(jstack·jcmd·kill -3·actuator 텍스트/JSON): 데드락(synchronized·ReentrantLock), 락 경합, 같은 스택 묶기, 스레드 풀, HikariCP·Tomcat·외부 응답 대기 힌트, 여러 덤프 비교(멈춘 스레드·CPU) | - |
| `/gclog` | GC 로그 분석: JDK 9+ 통합 로깅(-Xlog:gc, gc*)·JDK 8(PrintGCDetails·-verbose:gc), G1·Parallel·Serial·CMS·ZGC(세대 포함)·Shenandoah. 힙 사용량·멈춤 시간 그래프, 처리량·p50/p95/p99·할당 속도, 종류·원인별 표, Full GC·GC 뒤 남는 메모리 증가(누수)·Evacuation Failure·Humongous·Allocation Stall·Degenerated·승격 실패·System.gc() 힌트, .gz 파일 | - |
| `/spring-startup` | Spring Boot 시작 로그 분석: 실행 → 설정 → 빈 정의 → 웹 서버 준비 → DB → 빈 만들기 → 웹 서버 시작 → 준비 완료 중 어디서 멈췄는지, `APPLICATION FAILED TO START` 보고·예외 원인 사슬. 빈 없음·두 개·순환 참조·포트 충돌·DB 로그인 실패·DB 없음·연결 거부·설정 값 없음·바인딩·검증·Java 버전·YAML·SSL·스키마 검증 등을 사실과 추정 원인으로 나눠 적음. 느린 시작은 main 스레드의 빈 시간, `/actuator/startup` JSON 은 빈별 자기 시간. Boot 2·3·4 형식·JSON 로그·docker/kubectl 접두어, DB 호스트·IP·계정 가리기 | - |
| `/applog` | 애플리케이션 로그 분석: Spring Boot 2·3·4·logback·log4j2 패턴, ECS·Logstash·log4j2 JSON 로그, docker/kubectl 접두어를 읽어 레벨별 개수·시간대 그래프, 예외를 원인 기준으로 묶어 건수·첫·마지막 시각·힌트(스택트레이스 도구로 이어 보기), 숫자·ID 를 바꿔 묶은 메시지 유형, traceId 별 요청 흐름(Micrometer Tracing·Sleuth), 레벨·스레드·로거·trace 로 거르는 로그 보기 | - |
| `/server-tools` | 서버 작은 도구: chmod 권한(8진수 ↔ rwx ↔ `ls -l`, 기호 식 적용은 GNU chmod 와 같은 결과, setuid·setgid·sticky·umask 설명), `.gitignore` 만들기(Java·Gradle·Maven·Spring·IDE·Node 등)와 경로마다 무시 여부·이유 검사(git check-ignore 와 같은 규칙), Spring Boot systemd 서비스 유닛(SuccessExitStatus=143, MemoryMax 와 -Xmx 비교, 보안 옵션), logrotate 설정(copytruncate·create+postrotate) | - |
| `/deps` | 의존성 트리 분석: `gradle dependencies`·`mvn dependency:tree`(-Dverbose) → 버전 충돌(올라감·내려감·메이저 차이), 같은 묶음(Spring·Jackson·Netty·Hibernate 등) 버전 섞임, SLF4J 구현 여럿·commons-logging·Boot 3 의 javax·log4j 1.x 같은 충돌, 알려진 취약 버전. 라이브러리 찾기와 들어온 경로, Gradle constraints·exclude·Maven dependencyManagement 조각, 접고 펴는 트리, 전후 비교 | - |
| `/buildconv` | pom.xml ↔ build.gradle.kts: scope ↔ configuration, parent·BOM ↔ plugins·dependencyManagement·platform, properties ↔ 변수, annotationProcessor(Lombok·MapStruct·configuration-processor), Kotlin 플러그인·allOpen·noArg, jacoco, 저장소, 멀티 모듈 settings.gradle.kts. 옮기지 못한 설정(profile·모르는 플러그인·Version Catalog)은 알려 줌. 실제 Maven·Gradle 로 두 방향 모두 클래스패스가 같은지 확인 | - |
| `/jar` | JAR·WAR·class 검사: 필요한 Java 버전(class major), Spring Boot jar 의 BOOT-INF/lib 목록·버전·classpath.idx·layers.idx, Multi-Release·module-info·Manifest, 같은 라이브러리 두 버전·중복 클래스·SLF4J 구현 여럿·Boot 3 의 javax·서명·알려진 취약 버전. "이 Java 에서 돌리면?" 확인, UnsupportedClassVersionError 풀이 | - |
| `/accesslog` | Access log 분석: nginx·Apache(combined·common)·Tomcat/Spring Boot(AccessLogValve, `%D` 단위 추정·변경)·AWS ALB·JSON 한 줄 로그, 직접 넣은 `log_format`·Tomcat pattern. 시간대별 요청·4xx·5xx·p95 그래프, 상태 코드별 요청, 경로(`/{n}` 으로 묶음)별 p50/p95/p99, 느린 요청(백엔드 시간과 비교), IP·User-Agent·스캐너. 502(연결 실패)·504(프록시 제한 시간)·499·460·413·429 원인 짚기, IP 가리기 | - |
| `/k8s` | 쿠버네티스 파드 장애 분석: `kubectl get pods`·`describe pod`·`get events`·`logs --previous` 출력(이어 붙여도 됨)을 읽어 파드마다 안 뜨는 이유. CrashLoopBackOff(종료 코드 0·1·137·143·128 풀이, 로그의 오류 줄, Spring Boot 시작 실패면 `/spring-startup` 으로), OOMKilled(메모리 limit 과 `-Xmx`·`JAVA_TOOL_OPTIONS` 비교 → MaxRAMPercentage), ImagePullBackOff(레지스트리 이름·태그·인증·rate limit·플랫폼), Pending(CPU·메모리·nodeSelector·taint·PVC), ConfigMap·Secret 없음, 볼륨 마운트, liveness·readiness·startup probe, init 컨테이너, Evicted. IP·노드·레지스트리 주소 가리기 | - |
| `/build` | 빌드 실패 분석: Gradle·Maven 출력에서 실패한 태스크·골, 컴파일 오류(javac·Maven·Kotlin), 실패한 테스트(예외·위치), 의존성·플러그인을 못 받은 이유(없는 버전·DNS·401/403·PKIX·프록시·http 차단), Java 버전 불일치(Gradle 실행 JVM·`release`·toolchain·class file version), 빌드 스크립트 오타, pom 문법 오류. ANSI 색·GitHub Actions 시각 접두어를 지우고 읽음 | - |
| `/heap-histo` | 힙 히스토그램 비교: `jmap -histo`·`jcmd GC.class_histogram`(JDK 8~25) 을 하나 또는 여럿(이어 붙이거나 앞·뒤 칸) 넣어 클래스별 객체 수·크기, 매번 늘어난 앱·라이브러리 클래스, 같은 수만큼 함께 늘어난 묶음(붙잡은 HashMap·큐 노드)으로 누수 후보 짚기, byte[]·쌓인 큐·Hibernate·ClassLoader 점검 | - |
| `/links` | 개발 링크 모음: JDK 배포판(Temurin·Corretto·Zulu 등)·Spring·Tomcat·Traefik·DB·Docker Hub·K8s·언어(Node·Python·TypeScript·Go·Rust)·프론트엔드(React·Svelte·Vite) 공식 링크, [endoflife.date](https://endoflife.date/) 에서 받은 지원 중인 버전·지원 종료일(12시간 캐시), 내 링크 추가·숨김·JSON 백업, ⌘K 검색에 링크 포함 | - |
| `/trending` | 트렌딩: **GitHub** 는 공식 trending API 가 없고 페이지가 CORS 로 막혀 있어, 검색 API 로 1일·7일·30일·1년 안에 새로 만들어진 저장소를 별 순으로(언어별, 하루 평균 별, 같은 기간의 공식 trending 링크). **Hugging Face** 는 Hub API 로 모델·데이터셋·Spaces 의 트렌딩·좋아요·다운로드 순(모델·데이터셋은 주제별, 기간 선택은 Hub 가 제공하지 않음). 두 공개 API 에 고른 조건만 보내고 결과는 localStorage 에 30분 저장(GitHub 검색은 로그인 없이 분당 10번) | - |

## 개발

```sh
npm install
npm run dev       # http://localhost:5173
npm run check     # 타입 체크
npm test          # 단위 시험 (vitest, tests/unit)
npm run build     # build/ 에 정적 파일 생성
npm run preview
```

개발 서버를 localhost 가 아닌 호스트 이름(VPN 등)으로 열려면 `.env.local` 에 `DEV_ALLOWED_HOSTS=.example.vpn,.example.vpn.` 처럼 쉼표로 적습니다 (앞의 `.` 은 하위 도메인 전체, `.env.local` 은 커밋되지 않음).

## 시험

- `npm test` — `tests/unit/*.test.mjs`. 실제 도구가 만든 고정 자료(`tests/fixtures`)와 결과를 맞춘다: keytool·OpenSSL 이 만든 키스토어, jasypt(Java) 암호문, JDK 8~25 GC 로그(앞뒤만 잘라 둠), PostgreSQL·MySQL·MariaDB EXPLAIN 출력, protoc --decode_raw 결과, JSONPath 공식 적합성 시험(BSD-2, `tests/fixtures/jsonpath/LICENSE`) 등. 한글 문서는 hwplib·hwpxlib(Apache-2.0)의 시험 파일과 직접 만든 HWPX(`tests/fixtures/hwp`)로 본다. 일부 시험은 `openssl`·`python3` 을 부른다. CI 에서도 빌드 전에 돈다.
- `npm run test:docker` — `tests/docker`. Docker 로 실제 프로그램에 넣어 본다: 저장한 키스토어를 keytool(Java 8·17·21·25)로 열기, 만든 nginx 설정을 nginx -t 와 curl 로 확인, 암호화한 값을 jasypt 1.9.3(Java 8·21)으로 풀기. pdf.ts 로 합치고 암호 건 PDF 를 qpdf(`--check`·암호 방식)와 poppler(pdfinfo·pdftotext·pdfimages)로 열어 쪽 순서·돌림·크기·글 확인(이미지는 Dockerfile 을 그 자리에서 빌드). hwplib·hwpxlib 의 나머지 시험 파일(다른 회사 로고·사진·실제 공고문이 들어 있어 저장소에 넣지 않음)을 커밋 고정 주소에서 받아(SHA-256 확인) 표·수식·그림·배포용 문서 처리 확인 — 이것만 Docker 없이 인터넷이 필요. 필요한 이미지: `eclipse-temurin:{8,17,21,25}-jre`, `nginx:alpine`, `nginx:1.24-alpine`, `jmalloc/echo-server`, `curlimages/curl`. 몇 분 걸린다.
- 고정 자료를 다시 만드는 스크립트: `tests/fixtures/requests/make-har.mjs`(로컬 시험 페이지의 fetch 요청을 Chromium 으로 HAR 녹화, playwright-core 필요), `tests/fixtures/curlv/make.sh`(Docker 로 nginx·tinyproxy·응답 없는 서버와 curl 7.68·8.5·alpine 을 돌려 curl -v 출력 90개, 이 컴퓨터의 curl 출력도), `tests/fixtures/tls/make.sh`(Docker 로 상황별 nginx 와 openssl 1.1.1·3.0·3.5·curl 을 돌려 s_client·curl -v 출력 97개, 이 컴퓨터의 curl 출력도), `tests/fixtures/ssh/make.sh`(Docker 로 OpenSSH 8.2·9.6·alpine 클라이언트와 상황별 sshd 를 띄워 `ssh -vvv` 출력 64개, 이 컴퓨터의 ssh 출력도), `tests/fixtures/keystore/make.sh`, `tests/fixtures/jasypt/vectors.sh`, `tests/fixtures/protobuf/fuzz.py`, `tests/fixtures/explain/*-schema.sql`, `tests/fixtures/gc/*.java`, `tests/fixtures/hwp/make-report.mjs`, `tests/fixtures/spring/make.sh`(작은 Spring Boot 3.5·4.0 앱을 Gradle 로 빌드해 Docker 에서 상황별로 띄워 시작 로그 25개, `/actuator/startup` JSON, springdoc OpenAPI 문서, Tomcat access log; GRADLE·JDK21 필요), `tests/fixtures/deps/make.sh`(같은 앱의 `gradle dependencies`·insight 와 Docker Maven 의 `dependency:tree`), `tests/fixtures/jar/make.sh`(Java 8~25 class, Multi-Release jar, 줄인 Spring Boot jar), `tests/fixtures/accesslog/make.sh`(Docker nginx 를 echo·응답 없는·없는 백엔드 앞에 두고 combined·시간 포함·JSON 로그)와 `make-alb.py`(ALB 합성 로그), `tests/fixtures/k8s/make.sh`(Docker 의 k3s 에 상황별 파드 17개를 띄워 `get pods`·`describe pod`·`logs --previous`·`get events`), `tests/fixtures/build/make.sh`(같은 앱을 Docker 안의 Gradle 9·Maven 3.9 로 일부러 실패시킨 빌드 출력 18개), `tests/fixtures/histo/make.sh`(`Leak.java` 를 돌리며 JDK 8 jmap·21 jcmd·25 jmap 으로 뜬 히스토그램; JAVA8·JAVA21·JAVA25 필요), `tests/fixtures/sshkey/make.sh`(Docker 의 OpenSSH 10·putty-tools 로 형식별 키·.ppk·RFC4716 공개키와 `ssh-keygen -l`·`-H`·`-F` 결과, authorized_keys·known_hosts, 시험용 config 의 호스트별 `ssh -G` 결과), `tests/fixtures/topology/make.sh`(직접 쓴 compose·매니페스트를 `docker compose config`·실제 실행과 k3s 에 올려 endpoints·`describe ingress`·`describe hpa`·events 로 정답표), `tests/fixtures/csv/make.sh`(Docker 의 openpyxl·LibreOffice 로 가상 주문 표 xlsx 두 가지와 openpyxl 이 읽은 셀 값, LibreOffice 가 내보낸 CSV·CP949 변환, 엑셀처럼 열었다 저장해 망가진 CSV), `tests/fixtures/docx/make.sh`(Docker 의 python-docx 로 가상 회의록 docx, LibreOffice 로 다시 저장한 docx 와 텍스트 정답), `tests/fixtures/pdf/make.sh`(Docker 의 LibreOffice 로 A4·Letter 가상 PDF, qpdf 로 쪽 돌림·AES-256·RC4 암호 건 것, ImageMagick 그림, pdfinfo 정답). OpenAPI 3.0 YAML·Swagger 2.0 문서(`tests/fixtures/openapi`)는 직접 쓴 가상 API. 새 도구 자료: `tests/fixtures/applog/make.sh`(같은 Spring Boot 앱을 `-Ptracing` 으로 빌드해 traffic 프로필로 띄우고 curl 로 요청을 보내 기본·traceId·ECS·Logstash JSON·logback 패턴 로그), `tests/fixtures/oauth/make.sh`(Docker Keycloak 26 에 가상 realm 을 올리고 curl·openssl 로 실제 인가 코드 + PKCE 흐름을 돌려 discovery·JWKS·토큰 응답·콜백 URL), `tests/fixtures/buildconv`(가상 Java·Kotlin Boot 빌드 파일), `tests/fixtures/openapi/diff`(가상 API 두 버전), `tests/fixtures/server/gitignore-cases`(패턴과 git 2.54 `check-ignore` 결과 정답표).

## 배포 (GitHub Pages)

1. GitHub 저장소에 push
2. 저장소 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 변경
3. `main` 브랜치에 push 하면 `.github/workflows/deploy.yml` 이 빌드 후 배포

주소는 **https://tools.dornol.dev** 입니다 (커스텀 도메인, 루트에서 서빙하므로 `BASE_PATH=''`).
- DNS: `tools.dornol.dev` → `CNAME dornol.github.io`
- 저장소 Settings → Pages → Custom domain 에 `tools.dornol.dev`
- `https://<user>.github.io/<repo>/` 하위 경로로 되돌리려면 워크플로의 `BASE_PATH` 를 `'/<repo>'` 로 바꾼다.

## 검색엔진 · AI 검색

모두 `src/lib/tools.ts` 의 도구 목록에서 빌드할 때 만들어집니다 (`src/lib/site.ts`, 도구를 추가하면 따로 챙길 것 없음).
- 페이지마다 제목·설명(`desc`)·canonical·Open Graph·트위터 카드, JSON-LD(홈 `WebSite`, 도구 `WebApplication`). 옮겨 간 예전 주소는 `noindex`.
- `/sitemap.xml`, `/robots.txt`(모든 크롤러 허용 + sitemap 위치), `/llms.txt`(AI 용 사이트 요약, [llmstxt.org](https://llmstxt.org) 제안 형식).
- 공유 미리보기 이미지 `static/og.png`(1200×630)는 `node scripts/make-og.mjs` 로 다시 만듭니다 (playwright-core 필요, 없으면 `PLAYWRIGHT_CORE=<…/playwright-core/index.mjs>`).
- 배포 주소를 바꾸면 `src/lib/site.ts` 의 `SITE_URL` 도 바꿉니다. `paths.relative: false` 라 미리 만든 HTML 의 링크는 절대 경로입니다.

## 도구 추가하기

1. `src/routes/<slug>/+page.svelte` 작성
2. `src/lib/tools.ts` 의 `tools` 배열에 등록 (사이드바·홈 카드에 자동 반영). 표·이미지처럼 넓게 볼 도구면 `wide: true`
3. 로직은 `src/lib/` 에 두고 `tests/unit/<이름>.test.mjs` 에 시험 추가
4. 붙여 넣은 글을 받는 도구면 `src/lib/detect.ts` 에 알아보는 규칙을, 페이지에 `onHandoff('<slug>', (h) => …)` 를 넣고 `tests/unit/detect.test.mjs` 에 고정 자료를 정답으로 추가

## 라이선스

[MIT](LICENSE).

배포본에 들어가는 서드파티 패키지의 라이선스 원문은 빌드 때 `licenses.txt` 로 함께 만들어집니다
(`licenses.ts` 플러그인이 실제로 번들된 모듈과 웹 워커를 기준으로 모음, 사이드바 하단의 「오픈소스 라이선스」 링크).
npm 패키지가 아닌 출처도 같은 파일에 적습니다.

- JVM 메모리 계산기: [Paketo libjvm](https://github.com/paketo-buildpacks/libjvm) 의 계산 방식을 옮김 (Apache-2.0)
- Dockerfile 점검: [BuildKit](https://github.com/moby/buildkit) 검사 규칙의 이름·판정 기준을 따라 구현 (코드는 포함하지 않음)
- 배경 제거 모델: ORMBG, MODNet (Apache-2.0). 사용할 때 Hugging Face 에서 내려받으며 함께 배포하지 않음
