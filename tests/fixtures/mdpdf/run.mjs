// 빌드한 사이트의 /md-to-pdf 를 Chromium 에서 연다: md 와 그림을 함께 올리고, mermaid 예제를 모두 그린 뒤
// 「HTML 저장」 파일을 받아 PDF 로 인쇄해 그림·다이어그램이 들어갔는지 본다 → results.json
// node run.mjs <빌드 폴더> <출력 json>
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const [root, outFile] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
	let p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
	if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
	if (!fs.existsSync(p) && fs.existsSync(p + '.html')) p += '.html';
	if (!fs.existsSync(p)) return res.writeHead(404).end();
	res.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream' }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

// 12×8 빨강 PNG (zlib 으로 직접), 작은 SVG
function png(w, h, rgb) {
	const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
	const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
	const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
	const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
	const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.from([0, ...Array.from({ length: w }, () => rgb).flat()])));
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = png(12, 8, [220, 30, 30]);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#2a7"/></svg>';
const EXAMPLES = JSON.parse(fs.readFileSync(new URL('./examples.json', import.meta.url), 'utf8'));
const md = [
	'# 문서',
	'',
	'![빨강](img/red.png)',
	'',
	'![[shape.svg]]',
	'',
	'![없는 그림](img/none.png)',
	'',
	...EXAMPLES.flatMap((e) => ['## ' + e.name, '', '```mermaid', e.code, '```', '']),
	'\\pagebreak',
	'',
	'```',
	'\\pagebreak',
	'```',
	''
].join('\n');

const out = {};
// PDF 의 압축된 그리기 명령을 풀어 본다
function inflated(buf) {
	const s = buf.toString('latin1');
	const res = [];
	for (const m of s.matchAll(/stream\r?\n/g)) {
		const start = m.index + m[0].length;
		const end = s.indexOf('endstream', start);
		try {
			res.push(zlib.inflateSync(buf.subarray(start, end)).toString('latin1'));
		} catch {
			/* 그림 등 */
		}
	}
	return res;
}
const browser = await chromium.launch();
out.version = browser.version();
const page = await browser.newPage({ acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${base}/md-to-pdf`);
await page.waitForFunction(() => document.querySelector('iframe')?.contentDocument?.getElementById('s'));
await page.locator('input[type=file]:not([webkitdirectory])').first().setInputFiles([
	{ name: 'doc.md', mimeType: 'text/markdown', buffer: Buffer.from(md) },
	{ name: 'red.png', mimeType: 'image/png', buffer: PNG },
	{ name: 'shape.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) }
]);
// 그림만 이름으로 올리면 경로가 'red.png' 다: 문서의 img/red.png 와 맞는지는 md-images.ts 가 정한다
await page.waitForFunction(() => document.querySelector('.mermaid-status')?.textContent?.includes('다이어그램'), null, { timeout: 120000 });
await page.waitForTimeout(500);
out.status = (await page.locator('.mermaid-status').textContent()).trim();
const frame = page.frameLocator('iframe');
out.diagrams = await frame.locator('.mermaid-diagram').evaluateAll((els) =>
	els.map((el) => {
		const svg = el.querySelector('svg');
		const b = svg?.getBBox?.();
		return { svg: !!svg, error: el.classList.contains('mermaid-error'), wide: b ? b.width > 50 : false, text: (svg?.textContent ?? '').length > 0 };
	})
);
out.images = await frame.locator('img').evaluateAll((els) => els.map((i) => ({ alt: i.alt, loaded: i.complete && i.naturalWidth > 0, w: i.naturalWidth })));
out.missing = await frame.locator('.img-missing').allTextContents();
out.pagebreaks = await frame.locator('.pagebreak').count();
out.codePagebreak = await frame.locator('pre code').evaluateAll((els) => els.some((e) => e.textContent.trim() === '\\pagebreak'));

const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'HTML 저장' }).click()]);
const htmlPath = await dl.path();
const saved = fs.readFileSync(htmlPath, 'utf8');
out.saved = { dataImages: (saved.match(/<img[^>]+src="data:image\//g) ?? []).length, blob: saved.includes('blob:'), svgs: (saved.match(/<svg[\s>]/g) ?? []).length };
// 저장한 HTML 을 따로 열어 PDF 로 (인쇄 대화상자 대신 같은 Chromium 인쇄 엔진)
const p2 = await browser.newPage();
// 받은 파일 이름에는 확장자가 없어 file:// 로 열면 글자로 보인다: 내용을 그대로 넣는다
await p2.setContent(saved, { waitUntil: 'load' });
out.savedTitle = await p2.title();
const pdf = await p2.pdf({ preferCSSPageSize: true });
if (process.env.PDF_OUT) fs.writeFileSync(process.env.PDF_OUT, pdf);
const s = pdf.toString('latin1');
out.pdf = { pages: Math.max(...(s.match(/\/Count (\d+)/g) ?? ['/Count 0']).map((x) => +x.slice(7))), pngImage: /\/Subtype \/Image\s*\/Width 12\s*\/Height 8\b/.test(s) };
// SVG 그림(초록 사각형 #22aa77)은 그림이 아니라 벡터로 들어간다: 채우기 색 .1333 .6667 .4667
out.pdf.svgVector = inflated(pdf).some((x) => /\.1333 \.6667 \.4667 rg/.test(x));
// mermaid 를 올릴 때(13 은 처음부터 새로 짠 판) 다시 볼 것: 다이어그램마다 넣는 테마 지시문, securityLevel 'strict' 가 라벨의 HTML·javascript: 링크·click 콜백을 막는지
const dialogs = [];
page.on('dialog', (d) => (dialogs.push(d.message()), d.dismiss()));
const mmd = [
	'```mermaid', '%%{init: {"theme": "dark"}}%%', 'graph TD', '  A[다크] --> B', '```',
	'```mermaid', 'graph TD', '  C[기본] --> D', '```',
	'```mermaid', 'graph TD', '  E["<img src=x onerror=alert(1)>위험"] --> F', '  click E href "javascript:alert(2)"', '  click F callback', '```'
].join('\n');
await page.evaluate((v) => {
	const t = document.querySelector('textarea.md-source');
	t.value = v;
	t.dispatchEvent(new Event('input', { bubbles: true }));
}, mmd);
await page.waitForFunction(() => document.querySelector('iframe').contentDocument.querySelectorAll('.mermaid-diagram svg').length === 3, null, { timeout: 60000 });
await page.waitForTimeout(500);
// 다이어그램을 누르고 둘러봐도 대화상자가 뜨지 않아야
await frame.locator('.mermaid-diagram svg').nth(2).locator('.node').first().click().catch(() => {});
await page.waitForTimeout(300);
out.mermaidSafety = await frame.locator('body').evaluate((body) => {
	const svgs = [...body.querySelectorAll('.mermaid-diagram svg')];
	const fill = (svg) => getComputedStyle(svg.querySelector('.node rect, .node polygon, .node path')).fill;
	return {
		themeDiffers: fill(svgs[0]) !== fill(svgs[1]),
		// 12 는 라벨 HTML 을 DOMPurify 로 걸러 <img src="x"> 만 남기고(onerror 없음), 13 은 글자로만 그린다: 위험한 것은 실행되는 요소·on* 속성
		scriptElements: svgs[2].querySelectorAll('script, iframe, object, embed').length,
		eventAttrs: [...svgs[2].querySelectorAll('*')].some((e) => [...e.attributes].some((a) => /^on/i.test(a.name))),
		jsLinks: svgs.some((s) => /javascript:/i.test(s.outerHTML)),
		labelText: /위험/.test(svgs[2].textContent)
	};
});
out.mermaidSafety.dialogs = dialogs.length;
out.errors = errors;
await browser.close();
server.close();
fs.writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
