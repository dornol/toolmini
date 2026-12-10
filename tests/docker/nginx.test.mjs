import { it, beforeAll, afterAll } from 'vitest';
// nginx.ts 테스트: 만든 설정을 실제 nginx(1.31·1.24) 로 nginx -t, 띄워서 curl 로 동작 확인 (echo 서버 = jmalloc/echo-server)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import * as N from '../../src/lib/nginx.ts';
const D = new URL('../.nginx-work/', import.meta.url).pathname;
const P = 'toolmini-test-';
const NET = `${P}net`;
const NGX = `${P}nginx`;
// 시험용 인증서·SPA 파일·네트워크·echo 백엔드(backend·backend2·backend3)를 만들고 끝나면 지운다
beforeAll(() => {
	for (const d of ['conf', 'certs', 'le/live/example.com', 'html/assets']) fs.mkdirSync(D + d, { recursive: true });
	execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', D + 'certs/privkey.pem', '-out', D + 'certs/fullchain.pem', '-days', '30', '-subj', '/CN=test.example.com', '-addext', 'subjectAltName=DNS:test.example.com,DNS:example.com,DNS:www.example.com'], { stdio: 'ignore' });
	for (const f of ['privkey.pem', 'fullchain.pem']) fs.copyFileSync(D + 'certs/' + f, D + 'le/live/example.com/' + f);
	fs.writeFileSync(D + 'html/index.html', '<!doctype html><title>SPA</title><div id=app>SPA INDEX</div>');
	fs.writeFileSync(D + 'html/assets/app.abc123.js', 'console.log(1)');
	spawnSync('docker', ['network', 'create', NET]);
	for (const b of ['backend', 'backend2', 'backend3']) {
		spawnSync('docker', ['rm', '-f', P + b]);
		sh(['run', '-d', '--name', P + b, '--network', NET, '--network-alias', b, '-e', 'PORT=8080', 'jmalloc/echo-server']);
	}
}, 300000);
afterAll(() => {
	spawnSync('docker', ['rm', '-f', NGX, `${P}backend`, `${P}backend2`, `${P}backend3`]);
	spawnSync('docker', ['network', 'rm', NET]);
	fs.rmSync(D, { recursive: true, force: true });
});
const sh = (args, opt = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opt });
const base = { ...N.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'] };
const conf = (name, o) => {
	fs.mkdirSync(D + 'conf', { recursive: true });
	fs.writeFileSync(`${D}conf/${name}.conf`, N.build(o));
	return `${D}conf/${name}.conf`;
};
const mounts = (file) => ['-v', `${file}:/etc/nginx/conf.d/default.conf:ro`, '-v', `${D}certs:/etc/nginx/certs:ro`, '-v', `${D}le:/etc/letsencrypt:ro`, '-v', `${D}html:/usr/share/nginx/html:ro`];
const nginxT = (file, image = 'nginx:alpine') => {
	const r = spawnSync('docker', ['run', '--rm', '--network', NET, ...mounts(file), image, 'nginx', '-t'], { encoding: 'utf8' });
	return { ok: r.status === 0, out: r.stdout + r.stderr };
};
const start = (file) => {
	try { sh(['rm', '-f', NGX]); } catch {}
	sh(['run', '-d', '--name', NGX, '--network', NET, '--network-alias', 'test.example.com', ...mounts(file), 'nginx:alpine']);
	execFileSync('sleep', ['1']);
};
// WebSocket 은 101 뒤 연결이 열린 채라 --max-time 으로 끝나며 종료 코드가 0 이 아니다: 출력만 쓴다
const curl = (...a) => spawnSync('docker', ['run', '--rm', '--network', NET, 'curlimages/curl', '-s', ...a], { encoding: 'utf8' }).stdout;
const ws = ['--http1.1', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Connection: Upgrade', '-H', 'Upgrade: websocket', '-H', 'Sec-WebSocket-Version: 13', '-H', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '--max-time', '2'];
const t = (name, fn) => it(name, fn, 300000);

t('nginx 1.31: 여러 조합 모두 nginx -t 통과 (경고 없음)', () => {
	const combos = {
		full: { ...base, tls: 'files', websocket: true, maxBodyMB: 2, hsts: true },
		le: { ...base, tls: 'letsencrypt', domains: ['example.com', 'www.example.com'], redirectHttp: false },
		plain: { ...base, tls: 'none', websocket: true, websocketPath: '', gzip: false, securityHeaders: false, accessLog: false },
		spa: { ...base, tls: 'files', mode: 'spa', hsts: true, websocket: true, websocketPath: '' },
		multi: { ...base, tls: 'none', upstreams: ['backend:8080 weight=3', 'backend2:8080', 'backend3:8080 backup'], balance: 'least_conn', staticPath: 'static', staticDir: '/var/www/static' },
		iphash: { ...base, tls: 'none', upstreams: ['backend:8080', 'backend2:8080'], balance: 'ip_hash', rateLimit: 10, name: '내 앱 v2!' },
		noh2: { ...base, tls: 'files', http2: false, domains: ['_'] }
	};
	for (const [k, o] of Object.entries(combos)) {
		const r = nginxT(conf(k, o));
		assert.ok(r.ok, `${k}: ${r.out}`);
		assert.doesNotMatch(r.out, /\[warn\]/, k);
	}
});

t('HTTP/2 문법: 1.24 는 listen ... http2 만, 1.31 은 http2 on (옛 문법은 경고)', () => {
	const modern = conf('h2new', { ...base, tls: 'files' }), old = conf('h2old', { ...base, tls: 'files', modernHttp2: false });
	assert.match(fs.readFileSync(modern, 'utf8'), /^\s+http2 on;$/m);
	assert.match(fs.readFileSync(old, 'utf8'), /listen 443 ssl http2;/);
	assert.ok(nginxT(old, 'nginx:1.24-alpine').ok);
	assert.ok(!nginxT(modern, 'nginx:1.24-alpine').ok, '1.24 는 http2 on 을 모름');
	assert.match(nginxT(old).out, /deprecated/);
});

t('실제 요청: HTTPS 이동·HTTP/2·X-Forwarded·보안 헤더·업로드 제한·WebSocket 경로·TLS 1.2 미만 거부', () => {
	start(conf('run-full', { ...base, tls: 'files', websocket: true, websocketPath: '/ws/', maxBodyMB: 2, hsts: true }));
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code} %{redirect_url}', 'http://test.example.com/path?x=1'), '301 https://test.example.com/path?x=1');
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version} %{http_code}', 'https://test.example.com/'), '2 200');
	const echo = curl('-k', 'https://test.example.com/hello');
	for (const h of [/^Host: test\.example\.com$/m, /^X-Forwarded-Proto: https$/m, /^X-Forwarded-Port: 443$/m, /^X-Forwarded-Host: test\.example\.com$/m, /^X-Forwarded-For: [\d.]+$/m, /^X-Real-Ip: [\d.]+$/m]) assert.match(echo, h);
	const head = curl('-k', '-D', '-', '-o', '/dev/null', 'https://test.example.com/');
	for (const h of [/strict-transport-security: max-age=31536000/i, /x-content-type-options: nosniff/i, /x-frame-options: SAMEORIGIN/i, /^server: nginx\r?$/im]) assert.match(head, h);
	const up = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'head -c 1000000 /dev/zero > /tmp/a; head -c 3000000 /dev/zero > /tmp/b; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/a https://test.example.com/up; curl -sk -o /dev/null -w "%{http_code}" --data-binary @/tmp/b https://test.example.com/up']);
	assert.equal(up, '200 413');
	assert.equal(curl('-k', ...ws, 'https://test.example.com/ws/chat'), '101');
	assert.equal(curl('-k', ...ws, 'https://test.example.com/other'), '200', '/ws/ 밖은 업그레이드 안 함');
	assert.equal(curl('-k', '--tls-max', '1.1', '-o', '/dev/null', '-w', '%{http_code}', 'https://test.example.com/').trim() || '000', '000');
});

t('실제 요청: SPA (없는 경로 → index.html, 해시 파일 캐시 + 보안 헤더 유지, /api 프록시)', () => {
	start(conf('run-spa', { ...base, tls: 'none', mode: 'spa' }));
	assert.match(curl('http://test.example.com/orders/12'), /SPA INDEX/);
	const js = curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/assets/app.abc123.js');
	assert.match(js, /Cache-Control: public, immutable/);
	assert.match(js, /X-Frame-Options: SAMEORIGIN/, 'add_header 상속 문제를 피함');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/assets/missing.js'), '404');
	assert.match(curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/'), /Cache-Control: no-cache/);
	assert.match(curl('http://test.example.com/api/orders?x=1'), /GET \/api\/orders\?x=1/);
});

t('실제 요청: 여러 백엔드·장애 시 다른 서버로, 초당 제한 → 429, 모든 경로 WebSocket', () => {
	start(conf('run-multi', { ...base, tls: 'none', upstreams: ['backend:8080', 'backend2:8080'], rateLimit: 5, websocket: true, websocketPath: '' }));
	const codes = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'for i in $(seq 1 30); do curl -s -o /dev/null -w "%{http_code}\\n" http://test.example.com/; done']).trim().split('\n');
	assert.ok(codes.includes('200') && codes.includes('429'), codes.join(','));
	execFileSync('sleep', ['2']);
	sh(['stop', `${P}backend`]);
	try {
		assert.match(curl('http://test.example.com/'), /Request served by/);
	} finally {
		sh(['start', `${P}backend`]);
	}
	assert.equal(curl(...ws, 'http://test.example.com/anything'), '101');
});

