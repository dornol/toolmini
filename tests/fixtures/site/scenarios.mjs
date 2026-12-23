// 세 브라우저의 결과 비교 (run.mjs 의 outputs): "예시" 버튼이 없는 도구에 넣어 볼 입력
// 단계: { label, send?: 홈의 "아무거나 붙여 넣기"처럼 넘길 글, target?, click?: 버튼·탭 이름|선택자 (먼저), fill?: {선택자: 값}, after?: 채운 뒤 누를 버튼 }
// 브라우저마다 갈릴 만한 곳을 고른다: 날짜·시간대(Intl), 정규식, 글자 인코딩(TextDecoder), Unicode(정규화·자소), WebCrypto, 숫자 서식
// 글은 시험용으로 만든 것, 파일은 다른 시험의 고정 자료(tests/fixtures, 컨테이너 안에서는 FIXTURES)
import fs from "node:fs";
import crypto from "node:crypto";

const FIX = process.env.FIXTURES ?? new URL("../", import.meta.url).pathname;
const fix = (f) => fs.readFileSync(FIX + f, "utf8");
// openssl enc -aes-256-cbc -pbkdf2 -a 와 같은 꼴 ("Salted__" + salt 8바이트 + 암호문): 비밀번호·salt 는 시험용
const aes = { password: "secret", iter: 10000 };
const aesCt = (() => {
  const salt = Buffer.from("0102030405060708", "hex");
  const k = crypto.pbkdf2Sync(aes.password, salt, aes.iter, 48, "sha256");
  const c = crypto.createCipheriv(
    "aes-256-cbc",
    k.subarray(0, 32),
    k.subarray(32),
  );
  const ct = Buffer.concat([
    c.update("브라우저마다 같게 풀리는지 🔐", "utf8"),
    c.final(),
  ]);
  return Buffer.concat([Buffer.from("Salted__"), salt, ct]).toString("base64");
})();

// HS256, 비밀키 "secret" (시험용)
const JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTQyIiwibmFtZSI6Iu2Zjeq4uOuPmSIsImlhdCI6MTc3MzU0MzQ0NSwiZXhwIjoxNzczNTQ3MDQ1fQ.placeholder";

export const SCENARIOS = {
  // 바깥에 묻지 않는 입력 읽기만 (「검사」는 누르지 않는다)
  "/vuln": [
    {
      label: "입력 읽기 (제품·한글 이름·좌표·npm·PyPI·못 읽는 줄)",
      send: "tomcat 9.0.80\n톰캣 버전: 9.0.80\norg.springframework:spring-web:jar:5.3.20\n@babel/core@7.0.0\nrequests[socks]==2.25.0\nfoo 1.0",
    },
  ],
  "/aes": [
    {
      label: "openssl 암호문 풀기",
      send: aesCt,
      fill: { "#password": aes.password, "#iter": String(aes.iter) },
      after: "main button.btn-primary:not(.join-item):visible",
    },
  ],
  "/ascii": [
    { label: "표 찾기", fill: { "#ascii-q": "DEL" } },
    {
      label: "글 → 코드",
      click: "문자 ↔ 코드",
      fill: { "#conv-text": "Aé한😀\t~" },
    },
    { label: "ASCII 아트 배너 (없는 글자 포함)", click: "ASCII 아트", fill: { "#banner-in": "Boot 3.5!\n한글" } },
    { label: "견본 그림 → 글자", click: ["ASCII 아트", "견본 그림"] },
  ],
  "/base64": [
    { label: "풀기 (한글·이모지)", send: "7ZWc6riAIOKclCDwn5iAIGFiYw==" },
    { label: "풀기 (URL-safe·패딩 없음)", send: "_-_-SGVsbG8" },
    {
      label: "gzip 풀기 (한글)",
      send: "H4sIAAAAAAACE3u9o+f13D1vZm14s6Dh9fKO191LFF5tmPlqU4/C20kNr5eted015c3yBoX0qswChUdzpii8HmTquQC6kvVFwQAAAA==",
      target: "gzip",
    },
    { label: "Basic 헤더 읽기 (UTF-8)", send: "Authorization: Basic dXNlcjrtlZzquIA=", target: "basic" },
  ],
  "/bytes": [
    {
      label: "바이트 (EUC-KR·UTF-8 섞임)",
      send: "c7 d1 b1 db 20 ed 95 9c ea b8 80 0a ff",
    },
    { label: "바이트 (Base64)", send: "AAECA/7/gIE=" },
    { label: "진법 변환 (음수·밑줄)", fill: { "#rx-in": "-0x8000_0000" } },
    { label: "홈에서 넘긴 0b 정수 → 진법 변환", send: "0b1011_0010", target: "radix" },
  ],
  "/color": [
    { label: "oklch", send: "oklch(62% 0.19 255 / 0.8)" },
    { label: "hsl 이름", send: "rebeccapurple" },
    { label: "hex 8자리", send: "#1e90ff80" },
  ],
  "/cron": [
    { label: "Spring 6자리", send: "0 30 9 ? * MON-FRI" },
    { label: "Unix 마지막 날 근처", send: "15 2 28-31 * *" },
    { label: "Quartz L·W·#", send: "0 0 12 LW * ? *" },
  ],
  "/curl": [
    {
      label: "curl → 코드",
      send: `curl -X POST 'https://api.example.com/v1/items?q=한 글&x=1' -H 'Content-Type: application/json' -H 'Authorization: Bearer abc.def' --data-raw '{"name":"테스트","n":1.50}' -u user:pass --compressed`,
    },
    {
      label: "curl -v",
      send: fix(
        "curlv/" +
          fs
            .readdirSync(FIX + "curlv")
            .filter((f) => f.endsWith(".txt"))
            .sort()[0],
      ),
      target: "verbose",
    },
  ],
  "/diff": [
    {
      label: "patch",
      send: "--- a/app.yml\n+++ b/app.yml\n@@ -1,4 +1,4 @@\n server:\n-  port: 8080\n+  port: 9090\n   name: 앱\n-  tz: Asia/Seoul\n+  tz: UTC\n",
    },
  ],
  "/hash": [
    {
      label: "비교 값 넣기",
      send: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    },
  ],
  "/ip": [
    { label: "IPv6 계산", send: "2001:db8:abcd:12::1/56" },
    { label: "IPv4 계산", send: "10.20.30.40/27" },
    {
      label: "합치기",
      send: "10.0.0.0/25\n10.0.0.128/25\n192.168.1.7\n192.168.1.6/31\n2001:db8::/33\n2001:db8:8000::/33",
    },
    { label: "MAC 주소 목록 예시", click: "MAC", after: ["예시 (arp -a 와 스위치 표)", "10개 만들기"] },
    { label: "홈에서 넘긴 MAC", send: "3c:22:fb:12:34:56", target: "mac" },
  ],
  "/jwt": [
    { label: "토큰 풀기", send: JWT },
    { label: "서명", send: "secret", target: "sign" },
  ],
  "/locks": [
    { label: "MySQL 교착", send: fix("locks/mysql-deadlock-rows.txt") },
    { label: "PostgreSQL 교착", send: fix("locks/pg-deadlock.log") },
  ],
  "/nginx": [{ label: "설정 읽기", send: fix("nginx/site.conf") }],
  "/oauth": [{ label: "ID 토큰", send: JWT.replace(".placeholder", ".c2ln") }],
  "/password-hash": [
    {
      label: "bcrypt 확인 (시험용 해시: correct horse)",
      send: "$2b$10$SGoWDew6WA3QeukPKwI13eCsmd2cSdl4i.X3jXT6H/bQo8Huvs8Pi",
      fill: { "#vpw": "correct horse" },
      after: "검증",
    },
    { label: ".htpasswd 만들기", click: ".htpasswd", fill: { "#ht-users": "alice s3cret-pw\nbob" }, after: "파일 만들기" },
    { label: "홈에서 넘긴 .htpasswd", send: "alice:$apr1$abcdefgh$0123456789012345678901", target: "htpasswd" },
  ],
  // 양자내성 키는 순수 JS(noble) 라 같은 난수 씨앗이면 같은 키 (RSA·EC 는 WebCrypto 라 비교하지 않는다)
  "/keypair": [
    { label: "ML-DSA 키 쌍", click: ["양자내성 (PQC)", "키 쌍 생성"] },
  ],
  "/qr": [
    { label: "글", fill: { "#qr-text": "https://example.com/한글?a=1" } },
  ],
  "/regex": [
    {
      label: "lookbehind·유니코드",
      send: "/(?<=₩)\\d{1,3}(?:,\\d{3})*|\\p{Script=Hangul}+/gu",
    },
    {
      label: "이름 붙은 그룹",
      send: "/(?<y>\\d{4})-(?<m>\\d{2})-(?<d>\\d{2})/g",
      fill: { "#text": "2026-03-15, 1999-12-31 와 20260315" },
    },
    // 엔진마다 지원 시기가 다른 문법: 같은 이름의 그룹 두 개(ES2025), v 플래그 집합 빼기, 부분 대소문자 무시 (?i:)
    {
      label: "같은 이름 그룹",
      send: "/(?<y>\\d{4})-\\d\\d|\\d\\d\\/(?<y>\\d{4})/g",
      fill: { "#text": "2026-03 와 03/2026" },
    },
    {
      label: "v 플래그",
      send: "/[\\p{L}--\\p{Script=Latin}]+/gv",
      fill: { "#text": "abc 한글 Ωμέγα déjà" },
    },
    {
      label: "(?i:) 수정자",
      send: "/(?i:ab)C/g",
      fill: { "#text": "abC ABC abc ABc" },
    },
  ],
  "/sql": [
    {
      label: "MyBatis 로그",
      send: "==>  Preparing: SELECT * FROM orders WHERE user_id = ? AND created_at >= ? AND memo LIKE ? AND amount > ?\n==> Parameters: 42(Long), 2026-03-15 00:00:00.0(Timestamp), %한글's%(String), 12.50(BigDecimal)\n",
    },
    { label: "p6spy", send: fix("sql/p6spy-line-comments.log") },
  ],
  "/text": [
    {
      label: "글자 수·대소문자",
      send: "Ǆemo İstanbul ß straße ﬃ 한글 é 👩‍👩‍👧 🇰🇷",
    },
    { label: "Unicode", send: "é 한가 ‍ 𝔘 ﬀ İ", target: "unicode" },
    { label: "이스케이프 탭", click: "이스케이프" },
    { label: "목록 비교 탭", click: "목록 비교 · 정렬" },
  ],
  "/timestamp": [
    { label: "초", send: "1773543845" },
    { label: "밀리초", send: "1773543845678" },
    { label: "ISO 오프셋", send: "2026-03-08T01:59:59-08:00" },
    { label: "RFC 1123", send: "Sun, 08 Mar 2026 10:00:00 GMT" },
    { label: "시간대 없는 날짜", send: "2026-11-01 01:30:00" },
    // 아래는 time.ts 가 직접 읽지 않아 Date.parse 로 넘어가는 모양 (엔진마다 다르게 읽는 곳)
    ...[
      "Mar 15, 2026 10:00 AM",
      "2026/03/15 10:00",
      "15 March 2026 10:00 +0900",
      "Sun Mar 15 2026 10:00:00 GMT+0900 (한국 표준시)",
      "3/15/2026",
      "2026-3-5",
      "15-Mar-2026",
      "2026.03.15 10:00",
      "Sunday, March 15, 2026",
      "2026-03-15 10:00:00 UTC",
      "2026-03-15T10:00",
    ].map((send) => ({ label: `Date.parse: ${send}`, send })),
  ],
  "/url": [
    {
      label: "주소 풀기",
      send: "https://user:p%40ss@例え.jp:8443/a/../b/%E2%82%A9?q=%ED%95%9C+%EA%B8%80&q=2&e=#frag%20x",
    },
    {
      label: "디코드",
      send: "%ED%95%9C%EA%B8%80+a%2Bb%20%F0%9F%98%80%zz",
      target: "codec",
    },
  ],
  "/uuid": [
    { label: "UUIDv7 해석", send: "019cee6d-7b4e-7c4a-9f6b-1c2d3e4f5a6b" },
    { label: "ULID 해석", send: "01KKQ6TYTE7H5A9V2Q0R3S4T5V" },
    { label: "NanoID 숫자 알파벳 길이 8", click: "NanoID", fill: { "#nano-size": "8", "#nano-alpha": "0123456789" }, after: "생성" },
  ],
  "/x509": [
    { label: "체인", send: fix("x509/chain.pem") },
    { label: "Ed25519", send: fix("x509/ed25519.pem") },
    { label: "PSS", send: fix("x509/pss-salt32.pem") },
  ],
  "/yaml": [
    {
      label: "YAML",
      send: "a: &x {b: 1, c: [1, 2.50, 0x1F, 1e3, .inf, ~]}\nd: *x\ne: '2026-03-15'\nf: 2026-03-15T10:00:00+09:00\ng: |\n  여러 줄\n  글\nh: yes\n",
    },
    { label: "TOML", send: 'title = "t"\n[server]\nport = 8080\nhosts = ["a", "b"]\nstarted = 2026-03-15T10:00:00+09:00\n' },
  ],
  "/spring-config": [
    {
      label: "JDBC URL",
      send: "jdbc:mysql://db.example.internal:3306/shop?serverTimezone=Asia/Seoul&characterEncoding=UTF-8&useSSL=false",
    },
    {
      label: "Redis URL",
      send: "rediss://default:pw@cache.example.internal:6380/2",
      target: "redis",
    },
  ],
  "/server-tools": [
    {
      label: "ls -l 권한",
      send: "drwxr-sr-t 2 app app 4096 Mar 15 12:00 shared",
    },
    { label: "chmod", send: "chmod -R u=rwX,g+rX,o-rwx /srv/app" },
  ],
  "/md-to-pdf": [
    {
      label: "Markdown",
      send: "# 제목\n\n| 열 | 값 |\n|:--|--:|\n| a | 1,234.5 |\n\n- [x] 끝\n- [ ] 남음\n\n```js\nconst a = 1;\n```\n\n각주[^1]\n\n[^1]: 설명\n",
    },
  ],
  "/jar": [
    {
      label: "오류 메시지",
      send: 'Exception in thread "main" java.lang.UnsupportedClassVersionError: com/example/App has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0',
    },
  ],
  "/json": [{ label: "JSON Schema 탭", click: "JSON Schema" }],
  "/http": [
    { label: "MIME 형식 찾기", click: "MIME 형식", fill: { "#mime-q": "json" } },
    { label: "홈에서 넘긴 Content-Type → MIME 탭", send: "Content-Type: application/json;charset=UTF-8", target: "mime" },
    { label: "보안 헤더 예시", click: "보안 헤더", after: "예시" },
    { label: "홈에서 넘긴 CSP 값 → 보안 헤더 탭", send: "default-src 'self'; script-src 'self' 'unsafe-inline'", target: "security" },
  ],
  "/accesslog": [
    {
      label: "User-Agent 만 붙여 넣기 (브라우저·봇·도구)",
      send: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1\nMozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)\ncurl/8.5.0",
    },
  ],
  "/fakedata": [{ label: "더미 글 개수", fill: { "#dt-count": "7" } }],
  "/codegen": [
    { label: "Zod", click: "Zod" },
    { label: "Rust serde", click: "Rust serde" },
    { label: "C#", click: "C#" },
  ],
  "/version": [{ label: "npm 범위와 목록", send: "^1.2.0 || 2.x\n1.1.0\n1.2.3\n2.0.0-rc.1\n2.5.0" }],
  "/otp": [{ label: "HOTP URI (시각과 무관)", send: "otpauth://hotp/Example:alice@example.com?secret=JBSWY3DPEHPK3PXP&counter=5&issuer=Example" }],
  "/image-gen": [
    { label: "자리 표시 97×61 JPEG", fill: { "#ph-w": "97", "#ph-h": "61", "#ph-text": "Hi 한글" } },
    { label: "무늬 삼각형 시드", click: "무늬 · 배경", fill: { "#pa-seed": "site", "#pa-w": "300", "#pa-h": "200" } },
    { label: "아바타", click: "아바타", fill: { "#id-in": "bob", "#av-name": "Jane Doe" } },
    { label: "업로드 한도 10KB", click: "업로드 시험 파일", fill: { "#up-limit": "300KB" }, after: "목록 보기" },
  ],
  "/emoji": [
    { label: "초성 찾기와 피부색", fill: { "#emoji-q": "ㅇㅈ" }, after: "✋🏽" },
    { label: "글자 분석", fill: { "#emoji-probe": "👨‍👩‍👧‍👦 한글 e\u0301" } },
    { label: "홈에서 넘긴 MySQL 오류", send: "Incorrect string value: '\\xF0\\x9F\\x98\\x80' for column 'title' at row 1" },
  ],
  "/web": [
    { label: "HTML → Markdown 예시", after: "예시" },
    { label: "SVG 줄이기 예시", click: "SVG 줄이기", after: "예시" },
    { label: "OG 예시", click: "OG · 공유 미리보기", after: "예시" },
    { label: "홈에서 넘긴 HTML 조각", send: "<p><b>굵게</b> 와 <a href=\"https://example.com\">링크</a></p><ul><li>하나</li></ul>", target: "md" },
  ],
};
