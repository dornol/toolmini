// NanoID 비교 사례: 알파벳·길이 + 같은 바이트 열(시드 고정 xorshift32). make.sh 가 npm nanoid 5 의 customRandom 으로 ref.json 을 만든다
export const CASES = [
  { id: "url21", alphabet: "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict", size: 21 },
  { id: "alnum12", alphabet: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", size: 12 },
  { id: "lower8", alphabet: "0123456789abcdefghijklmnopqrstuvwxyz", size: 8 },
  { id: "nolook10", alphabet: "346789ABCDEFGHJKLMNPQRTUVWXYabcdefghijkmnpqrtwxyz", size: 10 },
  { id: "digits6", alphabet: "0123456789", size: 6 },
  { id: "two", alphabet: "ab", size: 30 },
  { id: "odd33", alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456", size: 40 },
  { id: "full256", alphabet: Array.from({ length: 256 }, (_, i) => String.fromCharCode(0x100 + i)).join(""), size: 16 },
  { id: "hangul", alphabet: "가나다라마바사아자차카타파하", size: 9 },
];
export const SEEDS = [1, 42, 2026, 0xdeadbeef];
export const PER = 20;

/** 바이트 열: xorshift32 (시드마다 같은 열) */
export function stream(seed) {
  let x = seed >>> 0 || 1;
  return (n) => {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
      b[i] = x & 255;
    }
    return b;
  };
}
