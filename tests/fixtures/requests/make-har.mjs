// reqbook.ts 의 HAR 가져오기 시험 자료: 로컬 시험 서버의 페이지를 Chromium 으로 열어 fetch 요청들을 HAR 로 녹화한다.
// 사용: node tests/fixtures/requests/make-har.mjs   (playwright-core 와 Playwright 의 Chromium 이 필요: npx playwright install chromium)
// 호스트·토큰은 시험용 (127.0.0.1, test-token).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?? 'playwright-core');
const here = path.dirname(fileURLToPath(import.meta.url));

const PAGE = `<!doctype html><html><head><title>Order Admin</title><link rel="stylesheet" href="/app.css"></head><body><img src="/logo.png">
<script>
(async () => {
  const H = { Accept: 'application/json' };
  await fetch('/api/items?page=1&q=%ED%82%A4%EB%B3%B4%EB%93%9C', { headers: H });
  await fetch('/api/items?page=1&q=%ED%82%A4%EB%B3%B4%EB%93%9C', { headers: H });
  await fetch('/api/items', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Authorization: 'Bearer test-token' }, body: JSON.stringify({ name: '키보드', qty: 2 }) });
  await fetch('/api/login', { method: 'POST', body: new URLSearchParams({ username: 'demo', password: 'p@ss word' }) });
  const fd = new FormData(); fd.append('note', '월간 보고서'); fd.append('file', new Blob(['hello'], { type: 'text/plain' }), 'report.txt');
  await fetch('/api/files', { method: 'POST', body: fd });
  await fetch('/api/items/7', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"qty":3}' });
  await fetch('/api/items/7', { method: 'DELETE' });
  document.title = 'Order Admin';
  window.done = true;
})();
</script></body></html>`;
const srv = http.createServer((req, res) => {
	let body = '';
	req.on('data', (c) => (body += c));
	req.on('end', () => {
		if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(PAGE); }
		if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end('body{margin:0}'); }
		if (req.url === '/logo.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(Buffer.from('89504e470d0a1a0a', 'hex')); }
		res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'SESSION=s1; Path=/' });
		res.end(JSON.stringify({ ok: true, method: req.method, url: req.url }));
	});
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const cache = path.join(process.env.HOME, 'Library/Caches/ms-playwright');
const dir = fs.existsSync(cache) ? fs.readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort().pop() : undefined;
const exe = dir ? [path.join(cache, dir, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'), path.join(cache, dir, 'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium')].find((p) => fs.existsSync(p)) : undefined;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
const out = path.join(here, 'chromium.har');
const ctx = await browser.newContext({ recordHar: { path: out } });
const page = await ctx.newPage();
await page.goto(`http://127.0.0.1:${port}/`);
await page.waitForFunction(() => window.done === true);
await ctx.close();
await browser.close();
srv.close();
// 포트·날짜 등은 다시 만들면 바뀐다
const har = JSON.parse(fs.readFileSync(out, 'utf8'));
fs.writeFileSync(out, JSON.stringify(har, null, 2).replaceAll(`127.0.0.1:${port}`, '127.0.0.1:8080'));
console.log('wrote', out, har.log.entries.length, 'entries');
