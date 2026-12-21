// image-convert.ts 를 Chromium·Firefox·WebKit 에서 돌려 cases.json 의 변환 결과 파일을 /out/files/<브라우저>/ 에 남긴다
// node run.mjs <conv.js> <입력 폴더> <출력 폴더>
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

const [lib, inDir, outDir] = process.argv.slice(2);
const cases = JSON.parse(fs.readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
const TYPES = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.bmp': 'image/bmp', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
	const p = req.url === '/' ? null : path.join(inDir, decodeURIComponent(req.url.slice(1)));
	if (!p) return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8"><script>${fs.readFileSync(lib, 'utf8')}</script>`);
	if (!fs.existsSync(p)) return res.writeHead(404).end();
	res.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream' }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/`;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/avif': 'avif' };
const meta = {};
for (const [name, type] of [['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]) {
	const browser = await type.launch();
	const page = await browser.newPage();
	await page.goto(base);
	const dir = path.join(outDir, 'files', name);
	fs.mkdirSync(dir, { recursive: true });
	meta[name] = { version: browser.version(), supported: await page.evaluate(() => ImageConvert.supportedFormats()), cases: {} };
	for (const c of cases) {
		const r = await page.evaluate(async (c) => {
			const o = { quality: 0.9, resize: 'none', scale: 100, target: 1024, bg: '#ffffff', ...c };
			try {
				const res = await fetch(c.in);
				const blob = new File([await res.blob()], c.in, { type: res.headers.get('content-type') });
				const { img } = await ImageConvert.loadFile(blob);
				const { blob: out, w, h } = await ImageConvert.convertImage(img, o);
				const b = new Uint8Array(await out.arrayBuffer());
				let s = '';
				for (const x of b) s += String.fromCharCode(x);
				// 편집 탭·배경 지우기가 여는 크기 (fileToBitmap)
				const bmp = await ImageConvert.fileToBitmap(blob, c.in);
				return { type: out.type, w, h, natural: [img.naturalWidth, img.naturalHeight], bitmap: [bmp.width, bmp.height], data: btoa(s) };
			} catch (e) {
				return { error: String(e.message ?? e) };
			}
		}, c);
		if (r.data) fs.writeFileSync(path.join(dir, `${c.id}.${EXT[r.type] ?? 'bin'}`), Buffer.from(r.data, 'base64'));
		delete r.data;
		meta[name].cases[c.id] = r;
	}
	await browser.close();
}
server.close();
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
