// /bytes 진법 변환 기준 자료: 값과 진법, 우리 결과 → cases.json (make.sh 가 Python·Java 로 같은지 본다)
// node_modules/.bin/jiti gen.mjs > cases.json
import * as R from "../../../src/lib/radix.ts";

export const VALUES = ["0", "1", "-1", "255", "-128", "65535", "2147483647", "-2147483648", "4294967295", "9223372036854775807", "-9223372036854775808", "18446744073709551615", "123456789012345678901234567890", "-98765432109876543210"];
export const BASES = [2, 3, 7, 8, 10, 16, 32, 36];
export const BITS = [8, 16, 32, 64];

export function cases() {
  return VALUES.map((d) => {
    const v = R.parseRadix(d).value;
    return {
      dec: d,
      to: Object.fromEntries(BASES.map((b) => [b, R.toRadix(v, b)])),
      back: BASES.every((b) => R.parseRadix(R.toRadix(v, b), b).value === v),
      twos: Object.fromEntries(BITS.map((n) => { const t = R.twosComplement(v, n); return [n, { unsigned: String(t.unsigned), signed: String(t.signed), fits: t.fits }]; })),
    };
  });
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(cases(), null, 1) + "\n");
