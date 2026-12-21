// 빌드한 사이트를 Chromium 에서 열어 큰 입력을 넣고 결과가 나올 때까지의 시간과 페이지 오류를 잰다 → results.json
// (diff: 2만 줄 뒤집기·4줄마다 바뀜, json: 1000·1001겹 중첩과 16MB, csv: 20만 행)
// node run.mjs <빌드 폴더> <출력 json>
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const [root, outFile] = process.argv.slice(2);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
	let p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
	if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
	if (!fs.existsSync(p) && fs.existsSync(p + '.html')) p += '.html';
	if (!fs.existsSync(p)) return res.writeHead(404).end();
	res.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream' }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const out = { browser: browser.version() };

async function run(name, url, act, done, timeout = 60000) {
	const page = await browser.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 120)));
	await page.goto(base + url);
	await page.waitForLoadState('networkidle');
	const t = Date.now();
	let result;
	try {
		await act(page);
		result = await done(page, timeout);
	} catch (e) {
		result = 'timeout: ' + String(e.message).split('\n')[0].slice(0, 80);
	}
	const ms = Date.now() - t;
	out[name] = { result, seconds: ms < 10000 ? '<10' : '>=10', errors };
	console.log(name, ms, JSON.stringify(out[name]));
	await page.close();
}
// page.fill 은 큰 글을 한 글자씩 넣는 편집 명령이라 빈 textarea 에도 3000줄에 7초쯤 걸린다 (앱과 무관): 값을 바로 넣고 input 이벤트
const put = (page, sel, v) => page.evaluate(([s, v]) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, [sel, v]);
const N = 20000;
const base20k = Array.from({ length: N }, (_, i) => `line ${i} text`);
const stat = async (page, timeout) => {
	await page.waitForFunction(() => document.querySelectorAll('.diff-stat').length && !document.querySelector('.diff-stat')?.textContent?.includes('동일'), null, { timeout });
	const r = (await page.locator('.diff-stat').allTextContents()).join(' ');
	// 앞 3000줄만 그리고 더 보기 (누르면 9000줄 더)
	const trs = () => page.evaluate(() => document.querySelectorAll('.diff-view tr').length);
	const first = await trs();
	await page.getByRole('button', { name: /줄 더 보기/ }).click({ timeout });
	await page.waitForFunction((n) => document.querySelectorAll('.diff-view tr').length > n, first, { timeout });
	return `${r}, 처음 그린 줄 ${first}, 더 보기 뒤 ${await trs()}, ${(await page.locator('.diff-view').innerText()).match(/아직 그리지 않은 줄 [\d,]+개/)?.[0] ?? ''}`;
};
await run('diff-reversed', '/diff', async (p) => { await put(p, '#left', base20k.join('\n') + '\n'); await put(p, '#right', [...base20k].reverse().join('\n') + '\n'); }, stat);
await run('diff-every4', '/diff', async (p) => { await put(p, '#left', base20k.join('\n') + '\n'); await put(p, '#right', base20k.map((l, i) => (i % 4 ? l : l + ' x')).join('\n') + '\n'); }, stat);
const deep = (n) => '['.repeat(n) + ']'.repeat(n);
const jsonDone = async (page, timeout) => {
	await page.waitForFunction(() => document.querySelector('#json-error') || document.querySelector('[role=tree], .json-tree, details, button'), null, { timeout });
	await page.waitForTimeout(1500);
	const err = await page.locator('#json-error').count() ? (await page.locator('#json-error').innerText()).split('\n')[0] : null;
	return err ?? 'ok';
};
await run('json-depth-1000', '/json', async (p) => { await put(p, '#json-input', deep(1000)); }, async (page, timeout) => { const r = await jsonDone(page, timeout); await page.getByRole('button', { name: '모두 펼치기' }).click().catch(() => {}); await page.waitForTimeout(1000); return r; });
await run('json-depth-1001', '/json', async (p) => { await put(p, '#json-input', deep(1001)); }, jsonDone);
await run('json-16mb', '/json', async (p) => { await put(p, '#json-input', JSON.stringify(Array.from({ length: 200000 }, (_, i) => ({ id: i, name: `이름${i}`, tags: ['a', 'b'], nested: { x: i, y: [1, 2, 3] } })))); }, async (page, timeout) => { await page.waitForTimeout(3000); return await jsonDone(page, timeout); });
await run('csv-200k', '/csv', async (p) => {
	const rows = ['id,price,name,code,phone'];
	for (let i = 0; i < 200000; i++) rows.push(`${String(i).padStart(9, '0')},${i}.${i % 100},이름${i},${String(i % 1000).padStart(6, '0')},${1012345678 + i}`);
	await p.locator('input[type=file]').first().setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
}, async (page, timeout) => { await page.getByText(/200000행 ×/).waitFor({ timeout }); return (await page.getByText(/200000행 ×/).innerText()).trim(); });
fs.writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
await browser.close();
server.close();
