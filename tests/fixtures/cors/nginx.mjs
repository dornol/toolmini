// nginxCors() 가 만든 설정(nginx-cors.conf, 단위 테스트가 생성기 출력과 같은지 확인)을 nginx:alpine 에 올리고
// 실제 Chromium 으로 허용 출처·다른 출처·오류 응답을 보내 nginx-chrome.json 에 남긴다.
// 앱 역할 server 는 일부러 Access-Control-Allow-Origin: * 를 붙여 proxy_hide_header 가 중복을 막는지도 본다.
// 사용: PLAYWRIGHT=<playwright-core index.mjs> node tests/fixtures/cors/nginx.mjs
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
const dir = new URL('.', import.meta.url).pathname;
const conf = readFileSync(dir + 'nginx-cors.conf', 'utf8').replace('    # … listen, server_name', '    listen 80;') +
	`
server {
    listen 8080;
    add_header Access-Control-Allow-Origin * always;
    add_header X-Total-Count 42 always;
    location /api/fail { return 500 "app error"; }
    location / { return 200 "app:$request_method"; }
}
`;
writeFileSync('/tmp/cors-nginx-test.conf', conf);
execSync('docker rm -f cors-ngx >/dev/null 2>&1 || true; docker run -d --name cors-ngx -p 4803:80 -v /tmp/cors-nginx-test.conf:/etc/nginx/conf.d/default.conf:ro nginx:alpine >/dev/null && sleep 1');
const pages = [4801, 4804].map((port) => http.createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html>')).listen(port));
const browser = await chromium.launch();
const out = { nginx: execSync('docker exec cors-ngx nginx -v 2>&1').toString().trim(), chromium: browser.version(), cases: [] };
const run = async (name, origin, path, init) => {
	const p = await browser.newPage();
	const msgs = [];
	p.on('console', (m) => m.type() === 'error' && /CORS/.test(m.text()) && msgs.push(m.text()));
	await p.goto(origin + '/');
	const r = await p.evaluate(async ([u, init]) => {
		try {
			const res = await fetch(u, init);
			return { ok: true, status: res.status, body: await res.text(), total: res.headers.get('X-Total-Count') };
		} catch (e) {
			return { ok: false, error: String(e) };
		}
	}, ['http://127.0.0.1:4803' + path, init]);
	await p.waitForTimeout(150);
	out.cases.push({ name, origin, path, ...r, console: msgs });
	await p.close();
};
const init = { method: 'PUT', credentials: 'include', headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' }, body: '{}' };
await run('allowed-origin', 'http://localhost:4801', '/api/items', init);
await run('other-origin', 'http://127.0.0.1:4804', '/api/items', init);
await run('error-response', 'http://localhost:4801', '/api/fail', init);
await run('simple-get', 'http://localhost:4801', '/api/items', { credentials: 'include' });
out.headers = execSync(`docker exec cors-ngx curl -s -i -X OPTIONS -H 'Origin: http://localhost:4801' -H 'Access-Control-Request-Method: PUT' http://127.0.0.1/api/items`).toString().replace(/\r/g, '').replace(/^(Date|Server): .*\n/gm, '');
out.duplicateCheck = execSync(`docker exec cors-ngx curl -s -i -X PUT -H 'Origin: http://localhost:4801' http://127.0.0.1/api/items`).toString().replace(/\r/g, '').split('\n').filter((l) => /^access-control-allow-origin/i.test(l));
await browser.close();
pages.forEach((s) => s.close());
execSync('docker rm -f cors-ngx >/dev/null');
writeFileSync(dir + 'nginx-chrome.json', JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out, null, 1));
