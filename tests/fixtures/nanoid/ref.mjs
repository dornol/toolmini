// make.sh 가 Docker 안에서: npm nanoid 의 customRandom 으로 사례마다 ID
import fs from "node:fs";
import { customRandom, urlAlphabet } from "nanoid";
import { CASES, SEEDS, PER, stream } from "./cases.mjs";

if (CASES[0].alphabet !== urlAlphabet) throw new Error("urlAlphabet 이 바뀜");
const out = {};
for (const c of CASES) for (const s of SEEDS) {
  const g = customRandom(c.alphabet, c.size, stream(s));
  out[`${c.id}/${s}`] = Array.from({ length: PER }, () => g());
}
fs.writeFileSync("/out/ref.json", JSON.stringify(out) + "\n");
fs.writeFileSync("/out/versions.txt", `nanoid ${JSON.parse(fs.readFileSync("node_modules/nanoid/package.json", "utf8")).version}\n`);
