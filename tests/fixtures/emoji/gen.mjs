// 사례마다 우리 계산(길이·바이트·이스케이프) → <출력>/ours.json, Java·Python 소스에 넣을 리터럴
// node_modules/.bin/jiti gen.mjs <출력 폴더>
import fs from "node:fs";
import { SAMPLES } from "./cases.mjs";

export async function ours() {
  const E = await import("../../../src/lib/emoji.ts");
  return SAMPLES.map((s) => {
    const i = E.charInfo(s);
    const esc = Object.fromEntries(i.escapes.map((e) => [e.label, e.value]));
    return { s, hex: Buffer.from(s).toString("hex"), graphemes: i.graphemes, utf16: i.utf16.length, cps: i.codePoints.length, utf8: i.utf8.length, mb3: i.mysqlUtf8mb3, java: esc["Java·Kotlin (UTF-16)"], python: esc["Python·C# (\\U)"], js: esc["JavaScript·TypeScript"] };
  });
}

if (process.argv[1]?.endsWith("gen.mjs")) {
  const dir = process.argv[2];
  const o = await ours();
  fs.writeFileSync(`${dir}/ours.json`, JSON.stringify(o, null, 1));
  // Java·Python 소스에 넣은 이스케이프 그대로 (단위 시험이 지금 코드의 이스케이프와 맞춘다: 두 언어가 원래 글자로 읽은 것이 이 글)
  fs.writeFileSync(`${dir}/literals.json`, JSON.stringify(o.map((x) => ({ hex: x.hex, java: x.java, python: x.python })), null, 1) + "\n");
  fs.writeFileSync(`${dir}/samples.txt`, o.map((x) => x.hex).join("\n") + "\n");
  const java = `import java.nio.charset.StandardCharsets; import java.nio.file.*; import java.text.BreakIterator; import java.util.*;
public class Ref { public static void main(String[] a) throws Exception {
  List<String> hex = Files.readAllLines(Path.of(a[0])); String[] lit = { ${o.map((x) => `"${x.java}"`).join(", ")} };
  for (int i = 0; i < lit.length; i++) { String s = new String(HexFormat.of().parseHex(hex.get(i)), StandardCharsets.UTF_8);
    BreakIterator b = BreakIterator.getCharacterInstance(); b.setText(s); int g = 0; while (b.next() != BreakIterator.DONE) g++;
    System.out.println(String.join("\\t", hex.get(i), String.valueOf(lit[i].equals(s)), String.valueOf(s.length()), String.valueOf(s.codePointCount(0, s.length())), String.valueOf(s.getBytes(StandardCharsets.UTF_8).length), String.valueOf(g))); } } }\n`;
  fs.writeFileSync(`${dir}/Ref.java`, java);
  const py = `import sys, regex\nlit = [${o.map((x) => `"${x.python}"`).join(", ")}]\nfor h, l in zip(open(sys.argv[1]).read().split(), lit):\n    s = bytes.fromhex(h).decode("utf-8")\n    print("\\t".join(map(str, [h, l == s, len(s), len(s.encode("utf-16-le")) // 2, len(s.encode("utf-8")), len(regex.findall(r"\\X", s))])))\n`;
  fs.writeFileSync(`${dir}/ref.py`, py);
}
