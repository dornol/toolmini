// 브라우저에서 바로 돌릴 수 있게 src/lib 의 TS 파일(import 없는 것)을 일반 <script> 로 바꾼다: window[name] 에 내보낸 것을 붙인다.
// Node 내장 module.stripTypeScriptTypes 로 타입만 지운다 (TypeScript 7 은 transpileModule 을 내놓지 않는다).
// 쓰는 곳: tests/fixtures/imageconv·imageops/make.sh (Playwright 안에서 사진 변환 결과를 Pillow 와 비교)
// 사용: node tests/fixtures/ts-to-script.mjs <src.ts> <out.js> <window 이름>
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

export function tsToScript(src, name) {
	if (/^\s*import\s/m.test(src)) throw new Error('import 가 있는 파일은 바꾸지 않습니다');
	const names = [];
	const body = stripTypeScriptTypes(src, { mode: 'strip' }).replace(/^export\s+((?:async\s+)?function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm, (_, kw, n) => {
		names.push(n);
		return `${kw} ${n}`;
	});
	if (/^export\s/m.test(body)) throw new Error(`바꾸지 못한 export: ${/^export\s.*$/m.exec(body)[0]}`);
	return `(() => {\n${body}\nwindow.${name} = { ${names.join(', ')} };\n})();\n`;
}

if (process.argv[1] && import.meta.url === new URL(`file://${fs.realpathSync(process.argv[1])}`).href) {
	const [, , inp, out, name] = process.argv;
	fs.writeFileSync(out, tsToScript(fs.readFileSync(inp, 'utf8'), name));
}
