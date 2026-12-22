// /text 의 목록 탭(listops.ts)을 GNU coreutils 와 맞춰 볼 자료 → cases.json (목록은 직접 만든 가상 값)
// node_modules/.bin/jiti gen.mjs > cases.json
import * as L from "../../../src/lib/listops.ts";

export const LISTS = {
  words: ["banana", "Apple", "apple", "cherry", "Banana", "_x", "a-b", "a b", "A", "a", "ä", "한글", "가나", "😀", "！", "Zebra", "zebra", "", " lead"],
  versions: ["file10.txt", "file2.txt", "file1.txt", "v1.2.10", "v1.2.9", "v1.10", "v1.9", "1.0~rc1", "1.0", "1.0.1", "a.tar.gz", "a1.tar.gz", "a.tar", ".hidden", ".", "..", "x-1.0-r2", "x-1.0-r10", "007", "7", "abc", "abc~", "img_0010.png", "img_9.png"],
  numbers: ["10", "9", "-3", "2.5", "  4", "abc", "0", "-0", "1e3", "+5", "3.14159", "100", "07", "", "-10.5"],
  ids: ["U-1001", "U-1002", "U-1003", "U-1002", "u-1004", "U-1005", "U-1001"],
  idsB: ["U-1002", "U-1004", "U-1006", "U-1005", "U-1007", "u-1004"],
};

export function cases() {
  const out = {};
  for (const [k, xs] of Object.entries(LISTS)) {
    out[k] = {
      text: L.sortLines(xs, "text"),
      textF: L.sortLines(xs, "text", { ignoreCase: true }),
      textR: L.sortLines(xs, "text", { reverse: true }),
      natural: L.sortLines(xs, "natural"),
      number: L.sortLines(xs, "number"),
      numberR: L.sortLines(xs, "number", { reverse: true }),
      counts: L.counts(xs).map((c) => [c.count, c.value]),
    };
  }
  const A = LISTS.ids;
  const B = LISTS.idsB;
  out.sets = Object.fromEntries(["both", "onlyA", "onlyB", "union", "xor"].map((op) => [op, L.setOp(A, B, op)]));
  return out;
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(cases(), null, 1) + "\n");
