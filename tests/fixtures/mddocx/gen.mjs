// cases/*.md → <출력 폴더>/<이름>.docx (make.sh 가 jiti 로 돌린다: md-docx.ts 를 그대로 불러온다)
import fs from "node:fs";
import path from "node:path";
import { markdownToDocx } from "../../../src/lib/md-docx.ts";
import { STUB, OPTIONS } from "./stub.mjs";

const out = process.argv[2];
const dir = new URL("./cases/", import.meta.url).pathname;
for (const f of fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".md"))
  .sort()) {
  const name = f.replace(/\.md$/, "");
  const r = await markdownToDocx(fs.readFileSync(dir + f, "utf8"), {
    title: name,
    ...STUB,
    ...OPTIONS[name],
  });
  fs.writeFileSync(path.join(out, name + ".docx"), r.data);
  fs.writeFileSync(
    path.join(out, name + ".notes.txt"),
    r.notes.join("\n") + "\n",
  );
}
