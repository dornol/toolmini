import { it, beforeAll, afterAll } from 'vitest';
// caddy.ts 테스트: 만든 Caddyfile 을 실제 Caddy(2.11·2.8, 가중치는 2.6 과 비교)로 validate·fmt 하고, 띄워서 curl 로 동작 확인.
// 백엔드는 jmalloc/echo-server(받은 요청을 그대로 돌려줌)·traefik/whoami(?wait= 로 늦게 응답), Let's Encrypt 는 Pebble(ACME 시험 서버)로 실제 인증
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import * as C from '../../src/lib/caddy.ts';
const D = new URL('../.caddy-work/', import.meta.url).pathname;
const P = 'toolmini-cdtest-';
const NET = `${P}net`;
const CADDY = `${P}caddy`;
const PEBBLE = 'ghcr.io/letsencrypt/pebble:latest';
const sh = (args, opt = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opt });
beforeAll(() => {
	for (const d of ['certs', 'html/assets', 'static']) fs.mkdirSync(D + d, { recursive: true });
	execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', D + 'certs/privkey.pem', '-out', D + 'certs/fullchain.pem', '-days', '30', '-subj', '/CN=test.example.com', '-addext', 'subjectAltName=DNS:test.example.com,DNS:example.com'], { stdio: 'ignore' });
	fs.chmodSync(D + 'certs/privkey.pem', 0o644);
	fs.writeFileSync(D + 'html/index.html', '<!doctype html><title>SPA</title><div id=app>SPA INDEX</div>');
	fs.writeFileSync(D + 'html/assets/app.abc123.js', 'console.log(1)');
	fs.writeFileSync(D + 'static/logo.txt', 'STATIC FILE');
	spawnSync('docker', ['network', 'create', NET]);
	for (const b of ['backend', 'backend2', 'backend3']) {
		spawnSync('docker', ['rm', '-f', P + b]);
		sh(['run', '-d', '--name', P + b, '--network', NET, '--network-alias', b, '-e', 'PORT=8080', 'jmalloc/echo-server']);
	}
	spawnSync('docker', ['rm', '-f', P + 'slow']);
	sh(['run', '-d', '--name', P + 'slow', '--network', NET, '--network-alias', 'slow', 'traefik/whoami', '--port', '8080']);
}, 300000);
afterAll(() => {
	const ids = sh(['ps', '-aq', '--filter', `name=${P}`]).split('\n').filter(Boolean);
	if (ids.length) spawnSync('docker', ['rm', '-f', ...ids]);
	spawnSync('docker', ['network', 'rm', NET]);
	fs.rmSync(D, { recursive: true, force: true });
});

const base = { ...C.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'], tls: 'files', certPath: '/certs/fullchain.pem', keyPath: '/certs/privkey.pem', root: '/srv/html', staticDir: '/srv/static' };
const write = (o, edit = (s) => s) => {
	fs.writeFileSync(D + 'Caddyfile', edit(C.build(o)));
	return D + 'Caddyfile';
};
const mounts = () => ['-v', `${D}Caddyfile:/etc/caddy/Caddyfile:ro`, '-v', `${D}certs:/certs:ro`, '-v', `${D}html:/srv/html:ro`, '-v', `${D}static:/srv/static:ro`];
const validate = (o, image = 'caddy:2') => {
	write(o);
	const r = spawnSync('docker', ['run', '--rm', ...mounts(), image, 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile'], { encoding: 'utf8' });
	const f = spawnSync('docker', ['run', '--rm', ...mounts(), image, 'caddy', 'fmt', '/etc/caddy/Caddyfile'], { encoding: 'utf8' });
	return { ok: r.status === 0, out: r.stdout + r.stderr, fmt: f.stdout };
};
const logs = () => {
	const r = spawnSync('docker', ['logs', CADDY], { encoding: 'utf8' });
	return r.stdout + r.stderr;
};
const start = (o, { image = 'caddy:2', edit } = {}) => {
	write(o, edit);
	spawnSync('docker', ['rm', '-f', CADDY]);
	sh(['run', '-d', '--name', CADDY, '--network', NET, '--network-alias', 'test.example.com', ...mounts(), image]);
	for (let i = 0; i < 20 && !/serving initial configuration/.test(logs()); i++) execFileSync('sleep', ['0.5']);
	execFileSync('sleep', ['0.5']);
	assert.ok(sh(['inspect', '-f', '{{.State.Running}}', CADDY]).trim() === 'true', logs());
};
const curl = (...a) => spawnSync('docker', ['run', '--rm', '--network', NET, 'curlimages/curl', '-s', ...a], { encoding: 'utf8' }).stdout;
const served = (...a) => curl(...a).match(/Request served by (\S+)/)?.[1];
const host = (n) => sh(['inspect', '-f', '{{.Config.Hostname}}', P + n]).trim();
const ws = ['--http1.1', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Connection: Upgrade', '-H', 'Upgrade: websocket', '-H', 'Sec-WebSocket-Version: 13', '-H', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '--max-time', '2'];
const t = (name, fn) => it(name, fn, 300000);

const combos = {
	full: { ...base, hsts: true, maxBodyMB: 2 },
	le: { ...base, tls: 'letsencrypt', domains: ['example.com', 'www.example.com'] },
	leNoRedirect: { ...base, tls: 'letsencrypt', email: '', redirectHttp: false, domains: ['example.com', '*.example.com'] },
	plain: { ...base, tls: 'none', gzip: false, securityHeaders: false, accessLog: false, maxBodyMB: 0, domains: ['_'] },
	spa: { ...base, mode: 'spa', staticPath: 'static', hsts: true },
	multi: { ...base, tls: 'none', upstreams: ['backend:8080 weight=3', 'backend2:8080 max_fails=3 fail_timeout=5s'], healthPath: '' },
	backup: { ...base, tls: 'none', upstreams: ['backend:8080', 'backend3:8080 backup'], balance: 'least_conn', staticPath: '/static/' },
	sticky: { ...base, upstreams: ['backend:8080', 'backend2:8080'], balance: 'ip_hash', name: '내 앱 v2!', healthPath: '/' },
	noh2Any: { ...base, http2: false, domains: ['_'] },
	unix: { ...base, tls: 'none', upstreams: ['unix:/run/app.sock'] }
};

t('Caddy 2.11·2.8: 여러 조합 모두 validate 통과, caddy fmt 를 해도 그대로 (경고 없음)', () => {
	for (const img of ['caddy:2', 'caddy:2.8'])
		for (const [k, o] of Object.entries(combos)) {
			const r = validate(o, img);
			assert.ok(r.ok, `${img} ${k}: ${r.out}\n${C.build(o)}`);
			assert.match(r.out, /Valid configuration/, `${img} ${k}`);
			// 남는 경고는 HTTP 만(:80)일 때 「자동 HTTPS 를 하지 않는다」는 알림과, 시험용 자체 서명 인증서에 OCSP 주소가 없다는 것 (2.8)
			const warns = r.out.split('\n').filter((l) => /not formatted|"level":"warn"/.test(l) && !/listening only on the HTTP port|no OCSP server specified/.test(l));
			assert.deepEqual(warns, [], `${img} ${k}`);
			assert.equal(r.fmt, C.build(o), `${img} ${k}: fmt 가 바꿈`);
		}
	// 가중치(weighted_round_robin)는 2.7 부터라 안내에 적은 대로 2.6 은 모른다
	const old = validate(combos.multi, 'caddy:2.6');
	assert.ok(!old.ok);
	assert.match(old.out, /module not registered: http\.reverse_proxy\.selection_policies\.weighted_round_robin/);
	assert.ok(validate(combos.backup, 'caddy:2.6').ok, '가중치가 없으면 2.6 도 된다');
});

t('실제 요청: https 이동(308)·HTTP/2·X-Forwarded·보안 헤더·Server 숨김·HSTS·업로드 413·WebSocket·압축', () => {
	start(combos.full);
	assert.match(curl('-o', '/dev/null', '-w', '%{http_code} %{redirect_url}', 'http://test.example.com/path?x=1'), /^30[18] https:\/\/test\.example\.com\/path\?x=1$/);
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version} %{http_code}', 'https://test.example.com/'), '2 200');
	const body = curl('-k', '-H', 'X-Forwarded-For: 6.6.6.6', 'https://test.example.com/hello');
	for (const h of [/^GET \/hello HTTP\/1\.1$/m, /^Host: test\.example\.com$/m, /^X-Forwarded-Proto: https$/m, /^X-Forwarded-Host: test\.example\.com$/m, /^X-Forwarded-For: [\d.]+$/m, /^X-Real-Ip: [\d.]+$/m]) assert.match(body, h, body);
	assert.doesNotMatch(body, /6\.6\.6\.6/, '믿지 않는 곳에서 온 X-Forwarded-For 는 버림');
	const head = curl('-k', '-D', '-', '-o', '/dev/null', 'https://test.example.com/');
	for (const h of [/strict-transport-security: max-age=31536000; includeSubDomains/i, /x-content-type-options: nosniff/i, /x-frame-options: SAMEORIGIN/i, /referrer-policy: strict-origin-when-cross-origin/i]) assert.match(head, h);
	assert.doesNotMatch(head, /^server:/im, head);
	const up = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'head -c 1000000 /dev/zero > /tmp/a; head -c 3000000 /dev/zero > /tmp/b; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/a https://test.example.com/up; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/b https://test.example.com/up; curl -sk --http1.1 -o /dev/null -w "%{http_code}" -H "Transfer-Encoding: chunked" --data-binary @/tmp/b https://test.example.com/up']);
	assert.equal(up, '200 413 413', '길이를 알려 주든 chunked 든 413');
	assert.equal(curl('-k', ...ws, 'https://test.example.com/ws/chat'), '101');
	assert.match(curl('-k', '-D', '-', '-o', '/dev/null', '-H', 'Accept-Encoding: gzip', '-H', `X-Pad: ${'a'.repeat(2000)}`, 'https://test.example.com/'), /^content-encoding: gzip/im);
	assert.match(curl('-k', '-D', '-', '-o', '/dev/null', '-H', 'Accept-Encoding: zstd, gzip', '-H', `X-Pad: ${'a'.repeat(2000)}`, 'https://test.example.com/'), /^content-encoding: zstd/im);
	assert.match(sh(['exec', CADDY, 'cat', '/var/log/caddy/app.access.log']), /"uri":"\/hello"/, '접속 로그 폴더를 Caddy 가 만든다');
});

t('실제 요청: 응답이 늦으면 504 (response_header_timeout)', () => {
	start({ ...base, tls: 'none', upstreams: ['slow:8080'], readTimeoutS: 1 });
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/?wait=100ms'), '200');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/?wait=3s'), '504');
});

t('실제 요청: SPA (/api 가 먼저, 해시 파일은 오래 캐시, 없는 경로는 index.html), 정적 경로는 앞을 떼고 폴더에서', () => {
	start(combos.spa);
	const g = (p, ...a) => curl('-k', '-D', '-', ...a, `https://test.example.com${p}`);
	assert.match(g('/api/orders?x=1'), /^GET \/api\/orders\?x=1 HTTP\/1\.1$/m);
	assert.match(g('/api/app.js'), /^GET \/api\/app\.js HTTP\/1\.1$/m, '@assets 보다 /api/* 가 먼저');
	const idx = g('/orders/12');
	assert.match(idx, /SPA INDEX/);
	assert.match(idx, /cache-control: no-cache/i);
	const asset = g('/assets/app.abc123.js');
	assert.match(asset, /console\.log/);
	assert.match(asset, /cache-control: public, max-age=2592000, immutable/i);
	assert.match(g('/assets/none.js'), /^HTTP\/2 404/m, '없는 해시 파일은 index.html 이 아니라 404');
	assert.match(g('/static/logo.txt'), /STATIC FILE/);
	assert.match(g('/'), /SPA INDEX/);
	assert.doesNotMatch(g('/'), /^server:/im, 'Caddy 가 직접 준 파일에서도 Server 를 지움');
});

t('실제 요청: 여러 백엔드 weighted_round_robin 3:1, 실패한 서버는 빼고 다시 시도', () => {
	start(combos.multi);
	const n = { [host('backend')]: 0, [host('backend2')]: 0 };
	for (let i = 0; i < 8; i++) n[served('http://test.example.com/')]++;
	assert.deepEqual(Object.values(n), [6, 2], JSON.stringify(n));
	sh(['stop', P + 'backend2']);
	try {
		for (let i = 0; i < 6; i++) assert.equal(served('http://test.example.com/'), host('backend'), '죽은 서버를 고르면 lb_try_duration 동안 다른 서버로');
	} finally {
		sh(['start', P + 'backend2']);
	}
});

t('실제 요청: backup 은 first 정책 (평소엔 앞 서버만, 죽으면 예비), 정적 경로', () => {
	start(combos.backup);
	for (let i = 0; i < 6; i++) assert.equal(served('http://test.example.com/'), host('backend'));
	assert.match(curl('http://test.example.com/static/logo.txt'), /STATIC FILE/);
	sh(['stop', P + 'backend']);
	try {
		assert.equal(served('http://test.example.com/'), host('backend3'));
	} finally {
		sh(['start', P + 'backend']);
	}
});

t('실제 요청: 같은 사용자는 같은 서버 (cookie 정책, https 라 Secure), 헬스체크 / 통과', () => {
	start(combos.sticky);
	const first = curl('-k', '-D', '-', 'https://test.example.com/');
	const cookie = first.match(/set-cookie: (v2_route=[^;]+);[^\r\n]*/i);
	assert.ok(cookie, first);
	assert.match(cookie[0], /HttpOnly/i);
	assert.match(cookie[0], /Secure/i);
	const h = first.match(/Request served by (\S+)/)[1];
	for (let i = 0; i < 6; i++) assert.equal(served('-k', '-H', `Cookie: ${cookie[1]}`, 'https://test.example.com/'), h);
	assert.doesNotMatch(logs(), /unhealthy|"level":"error"/, logs());
});

t('실제 요청: HTTP/2 끔·이름 _ (모든 Host, http 는 직접 만든 이동), HTTP 만인 _ 는 :80', () => {
	start(combos.noh2Any);
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version} %{http_code}', '-H', 'Host: anything.test', 'https://test.example.com/'), '1.1 200');
	assert.match(curl('-o', '/dev/null', '-w', '%{http_code} %{redirect_url}', '-H', 'Host: other.test', 'http://test.example.com/a?b=1'), /^301 https:\/\/other\.test\/a\?b=1$/);
	start(combos.plain);
	assert.match(curl('-H', 'Host: whatever.test', 'http://test.example.com/x'), /^GET \/x HTTP\/1\.1$/m);
	const head = curl('-D', '-', '-o', '/dev/null', '-H', 'Accept-Encoding: gzip', '-H', `X-Pad: ${'a'.repeat(2000)}`, 'http://test.example.com/');
	assert.doesNotMatch(head, /content-encoding/i);
	assert.doesNotMatch(head, /x-frame-options/i);
});

t("Let's Encrypt: Pebble(ACME 시험 서버)이 인증하고 Caddy 가 받은 인증서로 응답, http 는 https 로 이동", () => {
	const id = sh(['create', PEBBLE]).trim();
	sh(['cp', `${id}:/test/certs/pebble.minica.pem`, D + 'certs/pebble.minica.pem']);
	const cfgPath = D + 'pebble-config.json';
	sh(['cp', `${id}:/test/config/pebble-config.json`, cfgPath]);
	spawnSync('docker', ['rm', id]);
	const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
	// Pebble 은 test.example.com 의 80(HTTP-01)·443(TLS-ALPN-01)으로 인증하러 온다
	Object.assign(cfg.pebble, { httpPort: 80, tlsPort: 443 });
	fs.writeFileSync(cfgPath, JSON.stringify(cfg));
	spawnSync('docker', ['rm', '-f', P + 'pebble']);
	sh(['run', '-d', '--name', P + 'pebble', '--network', NET, '--network-alias', 'pebble', '-e', 'PEBBLE_VA_NOSLEEP=1', '-v', `${cfgPath}:/test/config/pebble-config.json:ro`, PEBBLE]);
	const o = { ...base, tls: 'letsencrypt', domains: ['test.example.com'] };
	// 만든 설정 그대로, 인증 기관만 Pebble 로
	start(o, { edit: (s) => s.replace('\temail ', '\tacme_ca https://pebble:14000/dir\n\tacme_ca_root /certs/pebble.minica.pem\n\temail ') });
	let issuer = '';
	for (let i = 0; i < 40 && !/Pebble/.test(issuer); i++) {
		execFileSync('sleep', ['1']);
		issuer = sh(['run', '--rm', '--network', NET, '--entrypoint', 'sh', 'curlimages/curl', '-c', 'curl -skv -o /dev/null https://test.example.com/ 2>&1 | grep -i "issuer:" || true']);
	}
	assert.match(issuer, /Pebble Intermediate/, logs());
	assert.match(curl('-k', 'https://test.example.com/hi'), /^GET \/hi/m);
	assert.match(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/'), /^30[18]$/);
});
