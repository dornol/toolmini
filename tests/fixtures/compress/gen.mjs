// /base64 의 gzip 칸: 우리가 만든 압축(node 의 CompressionStream) → cases.json (make.sh 가 Python 으로 풀어 본다)
// node_modules/.bin/jiti gen.mjs > cases.json
import { createHash } from "node:crypto";
import * as Z from "../../../src/lib/compress.ts";

export const TEXTS = {
  korean: "주문 A-100 · 빠른 배송 😀\n".repeat(200),
  empty: "",
  one: "x",
  json: JSON.stringify({ items: Array.from({ length: 300 }, (_, i) => ({ id: i, name: `상품${i}`, tags: ["a", "b"] })) }),
};

export async function cases() {
  const ours = {};
  for (const [k, t] of Object.entries(TEXTS))
    for (const f of ["gzip", "zlib", "raw"]) {
      const data = new TextEncoder().encode(t);
      const c = await Z.deflate(data, f);
      ours[`${k}-${f}`] = { format: f, b64: Buffer.from(c).toString("base64"), sha256: createHash("sha256").update(data).digest("hex"), length: data.length };
    }
  return { ours };
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(await cases(), null, 1) + "\n");
