// es-hangul(Toss)·change-case 로 cases.json 을 처리해 /out/ref-js.json 에 쓴다
import fs from 'node:fs';
const H = await import('/c/node_modules/es-hangul/dist/index.mjs');
const CC = await import('/c/node_modules/change-case/dist/index.js');
const C = JSON.parse(fs.readFileSync('/fx/cases.json', 'utf8'));
const out = { case: {}, qwerty: {}, toQwerty: {}, disassemble: {}, choseong: {}, assemble: {} };
for (const s of C.idents) out.case[s] = { words: CC.split(s), camel: CC.camelCase(s), pascal: CC.pascalCase(s), snake: CC.snakeCase(s), constant: CC.constantCase(s), kebab: CC.kebabCase(s), train: CC.trainCase(s), dot: CC.dotCase(s) };
for (const s of C.qwerty) out.qwerty[s] = H.convertQwertyToHangul(s);
for (const s of C.hangul) {
	out.toQwerty[s] = H.convertHangulToQwerty ? H.convertHangulToQwerty(s) : null;
	out.disassemble[s] = H.disassemble(s);
	out.choseong[s] = H.getChoseong(s);
}
for (const s of C.jamo) out.assemble[s] = H.assemble([...s]);
fs.writeFileSync('/out/ref-js.json', JSON.stringify(out, null, 1) + '\n');
const v = (p) => JSON.parse(fs.readFileSync(`/c/node_modules/${p}/package.json`, 'utf8')).version;
console.log(`es-hangul ${v('es-hangul')}\nchange-case ${v('change-case')}`);
