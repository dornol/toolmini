// /otp 기준 자료: 비밀키·시각·알고리즘·자리수 조합과 우리가 낸 코드 → cases.json (make.sh 가 oathtool·pyotp 로 같은지 본다)
// node_modules/.bin/jiti gen.mjs > cases.json
import * as O from "../../../src/lib/otp.ts";

// RFC 6238 부록 B 의 비밀키(ASCII "12345678901234567890" 을 해시 길이만큼 늘린 것)와 임의로 정한 Base32 키
export const SECRETS = {
  rfc1: O.base32Encode(new TextEncoder().encode("12345678901234567890")),
  rfc256: O.base32Encode(new TextEncoder().encode("12345678901234567890123456789012")),
  rfc512: O.base32Encode(new TextEncoder().encode("1234567890123456789012345678901234567890123456789012345678901234")),
  short: "JBSWY3DPEHPK3PXP",
  odd: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
};
export const TIMES = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000, 1798000000];
export const COMBOS = [
  ["rfc1", "SHA1", 8, 30],
  ["rfc256", "SHA256", 8, 30],
  ["rfc512", "SHA512", 8, 30],
  ["short", "SHA1", 6, 30],
  ["odd", "SHA1", 6, 60],
  ["short", "SHA256", 7, 30],
];
export const COUNTERS = [0, 1, 2, 9, 100, 2 ** 32 + 5];

export async function cases() {
  const totp = [];
  for (const [k, algo, digits, period] of COMBOS)
    for (const t of TIMES) totp.push({ secret: SECRETS[k], algo, digits, period, t, code: await O.totp(O.base32Decode(SECRETS[k]), t * 1000, digits, algo, period) });
  const hotp = [];
  for (const k of ["rfc1", "short"]) for (const c of COUNTERS) hotp.push({ secret: SECRETS[k], counter: c, code: await O.hotp(O.base32Decode(SECRETS[k]), c, 6, "SHA1") });
  const uris = [
    { type: "totp", secret: O.base32Decode(SECRETS.short), algo: "SHA1", digits: 6, period: 30, counter: 0, issuer: "Example Co", account: "kim@example.com" },
    { type: "totp", secret: O.base32Decode(SECRETS.odd), algo: "SHA256", digits: 8, period: 60, counter: 0, issuer: "사내 VPN", account: "dev user" },
    { type: "hotp", secret: O.base32Decode(SECRETS.short), algo: "SHA1", digits: 6, period: 30, counter: 7, account: "only-account" },
  ].map((p) => O.buildUri(p));
  return { totp, hotp, uris };
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(await cases(), null, 1) + "\n");
