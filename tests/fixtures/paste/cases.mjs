// 홈 「아무거나 붙여 넣기」 → 추천 → 도구 화면까지 실제 브라우저로 볼 입력 (browser.mjs 가 쓰고 check.mjs 가 판정)
// UA 는 tests/fixtures/useragent/uas.txt 에 있는 공개 UA 와 같은 꼴, 나머지는 시험용으로 만든 값
export const UAS = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36;KAKAOTALK 2410960",
  "curl/8.5.0",
];

/** 추천 목록에 보이는 도구 이름 (src/lib/tools.ts) */
export const NAMES = { accesslog: "Access log 분석", bytes: "바이트 변환", http: "HTTP 상태 코드 · 헤더", otp: "OTP (TOTP · HOTP)", text: "문자열 · 한글 도구" };

/** id, 붙여 넣을 글, 누를 추천(도구 slug), 그 도구에서 읽을 것 */
export const CASES = [
  { id: "ua-many", text: UAS.join("\n"), pick: "accesslog" },
  { id: "ua-one-header", text: "User-Agent: " + UAS[1], pick: "accesslog" },
  { id: "ua-crlf-blank", text: "\r\n" + UAS[0] + "\r\n\r\n" + UAS[2] + "\r\n", pick: "accesslog" },
  { id: "ua-tool", text: "okhttp/4.12.0", pick: "accesslog" },
  { id: "radix-bin", text: "0b1011_0010", pick: "bytes" },
  { id: "radix-hex-neg", text: "-0x8000_0000", pick: "bytes" },
  { id: "radix-oct", text: "0o755", pick: "bytes" },
  { id: "mime-header", text: "Content-Type: application/json;charset=UTF-8", pick: "http" },
  { id: "mime-xlsx", text: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pick: "http" },
  { id: "otp-secret", text: "JBSWY3DPEHPK3PXP", pick: "otp" },
  { id: "otp-spaced", text: "jbsw y3dp ehpk 3pxp", pick: "otp" },
  { id: "list-dups", text: "apple\nbanana\ncherry\napple\nbanana", pick: "text" },
  // 알아보지 못하는 글: 텍스트 도구 하나만 (누르지 않는다)
  { id: "plain", text: "hello world" },
  // 다른 형식이 분명하면 목록 탭은 나오지 않는다 (겹치는 줄이 있는 curl -v 꼴)
  { id: "curl-not-list", text: "* Trying 203.0.113.5:443...\n* Connected to example.com (203.0.113.5) port 443\n> GET / HTTP/1.1\n> Host: example.com\n> Accept: */*\n>\n< HTTP/1.1 200 OK\n< Content-Type: text/html\n<\n* Connection #0 to host example.com left intact\n>\n<" },
];
