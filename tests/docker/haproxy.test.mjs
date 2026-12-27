import { it, beforeAll, afterAll } from 'vitest';
// haproxy.ts 테스트: 만든 haproxy.cfg 를 실제 HAProxy 로 haproxy -c (공식 이미지 3.4·3.2·2.8, Debian 12(2.6)·Rocky 9(2.8) 패키지), 띄워서 curl 로 동작 확인.
// 백엔드는 jmalloc/echo-server(받은 요청을 그대로 돌려줌)·traefik/whoami(?wait= 로 늦게 응답)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import * as H from '../../src/lib/haproxy.ts';
const D = new URL('../.haproxy-work/', import.meta.url).pathname;
const P = 'toolmini-hptest-';
const NET = `${P}net`;
const HP = `${P}haproxy`;
const sh = (args, opt = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opt });
beforeAll(() => {
	fs.mkdirSync(D + 'certs', { recursive: true });
	execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', D + 'key.pem', '-out', D + 'cert.pem', '-days', '30', '-subj', '/CN=test.example.com', '-addext', 'subjectAltName=DNS:test.example.com,DNS:example.com'], { stdio: 'ignore' });
	// 안내대로 인증서와 개인키를 한 PEM 으로
	fs.writeFileSync(D + 'certs/test.example.com.pem', fs.readFileSync(D + 'cert.pem', 'utf8') + fs.readFileSync(D + 'key.pem', 'utf8'));
	fs.chmodSync(D + 'certs/test.example.com.pem', 0o644);
	spawnSync('docker', ['network', 'create', NET]);
	for (const b of ['backend', 'backend2', 'backend3', 'frontend']) {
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

const base = { ...H.DEFAULTS, layout: 'docker', domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'], tls: 'files', frontUrl: 'frontend:8080' };
const write = (o) => {
	fs.writeFileSync(D + 'haproxy.cfg', H.build(o));
	return D + 'haproxy.cfg';
};
const mounts = (o) => ['-v', `${write(o)}:${H.LAYOUTS[o.layout].cfg}:ro`, '-v', `${D}certs:${H.LAYOUTS[o.layout].certs.replace(/\/$/, '')}:ro`];
const t = (name, fn) => it(name, fn, 600000);
// 패키지는 설치할 때 haproxy.cfg 를 쓰므로(읽기 전용으로 얹으면 설치가 멈춰 haproxy 사용자도 없음) /tmp 에 얹고 설치 뒤 제자리로 복사
const check = (o, image = 'haproxy:lts', install = '') => {
	const L = H.LAYOUTS[o.layout];
	const r = install
		? spawnSync('docker', ['run', '--rm', '--network', NET, '-v', `${write(o)}:/tmp/haproxy.cfg:ro`, '-v', `${D}certs:/tmp/certs:ro`, '--entrypoint', 'sh', image, '-c', `{ ${install}; } >/dev/null 2>&1 && mkdir -p ${L.certs} && cp /tmp/certs/* ${L.certs} && cp /tmp/haproxy.cfg ${L.cfg} && haproxy -v | head -1 && haproxy -c -f ${L.cfg}`], { encoding: 'utf8' })
		: spawnSync('docker', ['run', '--rm', '--network', NET, ...mounts(o), image, 'haproxy', '-c', '-f', L.cfg], { encoding: 'utf8' });
	return { ok: r.status === 0, out: r.stdout + r.stderr };
};
const logs = () => {
	const r = spawnSync('docker', ['logs', HP], { encoding: 'utf8' });
	return r.stdout + r.stderr;
};
const start = (o) => {
	spawnSync('docker', ['rm', '-f', HP]);
	sh(['run', '-d', '--name', HP, '--network', NET, '--network-alias', 'test.example.com', ...mounts(o), 'haproxy:lts']);
	execFileSync('sleep', ['1.5']);
	assert.ok(sh(['inspect', '-f', '{{.State.Running}}', HP]).trim() === 'true', logs());
};
const curl = (...a) => spawnSync('docker', ['run', '--rm', '--network', NET, 'curlimages/curl', '-s', ...a], { encoding: 'utf8' }).stdout;
const served = (...a) => curl(...a).match(/Request served by (\S+)/)?.[1];
const host = (n) => sh(['inspect', '-f', '{{.Config.Hostname}}', P + n]).trim();
const ws = ['--http1.1', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Connection: Upgrade', '-H', 'Upgrade: websocket', '-H', 'Sec-WebSocket-Version: 13', '-H', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '--max-time', '2'];

const combos = {
	full: { ...base, hsts: true, maxBodyMB: 2, rateLimit: 50 },
	le: { ...base, tls: 'letsencrypt' },
	leNoRedirect: { ...base, tls: 'letsencrypt', redirectHttp: false, accessLog: false },
	plain: { ...base, tls: 'none', gzip: false, securityHeaders: false, accessLog: false, maxBodyMB: 0, domains: ['_'] },
	spa: { ...base, mode: 'spa', apiPrefix: 'api' },
	multi: { ...base, tls: 'none', upstreams: ['backend:8080 weight=3', 'backend2:8080 max_fails=3 fail_timeout=10s', 'backend3:8080 backup'], balance: 'least_conn' },
	sticky: { ...base, upstreams: ['backend:8080', 'backend2:8080'], balance: 'ip_hash', healthPath: '', name: '내 앱 v2!' },
	noh2: { ...base, http2: false, redirectHttp: false }
};

t('HAProxy 3.4·3.2·2.8 이미지: 여러 조합 모두 haproxy -c 통과, 경고 없음', () => {
	for (const img of ['haproxy:lts', 'haproxy:3.2', 'haproxy:2.8'])
		for (const [k, o] of Object.entries(combos)) {
			const r = check(o, img);
			assert.ok(r.ok, `${img} ${k}: ${r.out}\n${H.build(o)}`);
			assert.doesNotMatch(r.out, /WARNING|ALERT/, `${img} ${k}: ${r.out}`);
		}
});

t('Debian 12(2.6)·Rocky 9(2.8) 패키지: 패키지 배치(/etc/haproxy, chroot, stats socket)로 haproxy -c 통과', () => {
	for (const [img, install, ver] of [
		['debian:12', 'apt-get update && apt-get install -y haproxy', /HAProxy version 2\.6\./],
		['rockylinux:9', 'dnf install -y haproxy', /HAProxy version 2\.8\./]
	])
		for (const k of ['full', 'le', 'spa', 'multi', 'sticky', 'plain']) {
			const r = check({ ...combos[k], layout: 'package' }, img, install);
			assert.ok(r.ok, `${img} ${k}: ${r.out}`);
			assert.match(r.out, ver, img);
			assert.doesNotMatch(r.out, /WARNING|ALERT/, `${img} ${k}: ${r.out}`);
		}
});

t('실제 요청: https 이동(301)·HTTP/2·X-Forwarded(밖에서 온 것은 지움)·보안 헤더·HSTS·업로드 413·WebSocket·gzip·TLS 1.1 거부', () => {
	start({ ...combos.full, rateLimit: 0 });
	assert.match(curl('-o', '/dev/null', '-w', '%{http_code} %{redirect_url}', 'http://test.example.com/path?x=1'), /^301 https:\/\/test\.example\.com\/path\?x=1$/);
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version} %{http_code}', 'https://test.example.com/'), '2 200');
	const body = curl('-k', '-H', 'X-Forwarded-For: 6.6.6.6', '-H', 'X-Forwarded-Proto: http', 'https://test.example.com/hello');
	for (const h of [/^GET \/hello HTTP\/1\.1$/m, /^Host: test\.example\.com$/m, /^X-Forwarded-Proto: https$/m, /^X-Forwarded-Port: 443$/m, /^X-Forwarded-Host: test\.example\.com$/m, /^X-Forwarded-For: [\d.]+$/m, /^X-Real-Ip: [\d.]+$/m]) assert.match(body, h, body);
	assert.doesNotMatch(body, /6\.6\.6\.6|Proto: http$/m, '밖에서 보낸 X-Forwarded-* 는 남지 않음');
	const head = curl('-k', '-D', '-', '-o', '/dev/null', 'https://test.example.com/');
	for (const h of [/strict-transport-security: max-age=31536000; includeSubDomains/i, /x-content-type-options: nosniff/i, /x-frame-options: SAMEORIGIN/i, /referrer-policy: strict-origin-when-cross-origin/i]) assert.match(head, h);
	const up = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'head -c 1000000 /dev/zero > /tmp/a; head -c 3000000 /dev/zero > /tmp/b; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/a https://test.example.com/up; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/b https://test.example.com/up; curl -sk --http1.1 -o /dev/null -w "%{http_code}" -H "Transfer-Encoding: chunked" --data-binary @/tmp/b https://test.example.com/up']);
	assert.equal(up, '200 413 200', 'Content-Length 로만 막고 chunked 는 지나감 (안내에 적은 대로)');
	assert.equal(curl('-k', ...ws, 'https://test.example.com/ws/chat'), '101');
	assert.match(curl('-k', '-D', '-', '-o', '/dev/null', '-H', 'Accept-Encoding: gzip', '-H', `X-Pad: ${'a'.repeat(2000)}`, 'https://test.example.com/'), /^content-encoding: gzip/im);
	assert.equal(curl('-k', '--tls-max', '1.1', '-o', '/dev/null', '-w', '%{http_code}', 'https://test.example.com/').trim() || '000', '000');
	assert.match(logs(), /web~ app_backend\/s1 .* 200 .*"GET https:\/\/test\.example\.com\/hello HTTP\/2\.0"/, 'option httplog 로 표준 출력에');
});

t('실제 요청: 초당 제한 429, 응답이 늦으면 504, HTTP/2 끔·이동 끔', () => {
	start({ ...combos.full, rateLimit: 5 });
	const codes = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'for i in $(seq 1 40); do curl -sk -o /dev/null -w "%{http_code}\\n" https://test.example.com/; done']).trim().split('\n');
	assert.ok(codes.includes('200') && codes.includes('429'), [...new Set(codes)].join(','));
	start({ ...base, tls: 'none', upstreams: ['slow:8080'], readTimeoutS: 1 });
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/?wait=100ms'), '200');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/?wait=3s'), '504');
	start(combos.noh2);
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version}', 'https://test.example.com/'), '1.1');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/'), '200', '이동을 끄면 http 로도 받음');
});

t("실제 요청: Let's Encrypt 인증 경로는 이동하지 않고 certbot 자리로 (없으면 503), 나머지는 https 로", () => {
	start(combos.le);
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/.well-known/acme-challenge/abc'), '503');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/'), '301');
});

t('실제 요청: SPA (/api 는 백엔드, 나머지는 프론트엔드 웹 서버), 이름 _ 는 모든 Host', () => {
	start(combos.spa);
	assert.match(curl('-k', 'https://test.example.com/api/orders?x=1'), /^GET \/api\/orders\?x=1 HTTP\/1\.1$/m);
	assert.equal(served('-k', 'https://test.example.com/api/a'), host('backend'));
	assert.equal(served('-k', 'https://test.example.com/orders/12'), host('frontend'));
	start(combos.plain);
	assert.match(curl('-H', 'Host: whatever.test', 'http://test.example.com/x'), /^GET \/x HTTP\/1\.1$/m);
	assert.doesNotMatch(curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/'), /x-frame-options/i);
});

t('실제 요청: 여러 백엔드 weight 3:1 (least_conn 은 같을 때 weight 로), 앞 서버가 모두 죽으면 backup', () => {
	start({ ...combos.multi, balance: 'round_robin' });
	const n = { [host('backend')]: 0, [host('backend2')]: 0 };
	for (let i = 0; i < 8; i++) n[served('http://test.example.com/')]++;
	assert.deepEqual(Object.values(n), [6, 2], JSON.stringify(n));
	start(combos.multi);
	const s = new Set();
	for (let i = 0; i < 8; i++) s.add(served('http://test.example.com/'));
	assert.ok(!s.has(host('backend3')), 'backup 은 평소에 받지 않음');
	sh(['stop', P + 'backend', P + 'backend2']);
	try {
		execFileSync('sleep', ['10']);
		assert.equal(served('http://test.example.com/'), host('backend3'), logs());
	} finally {
		sh(['start', P + 'backend', P + 'backend2']);
	}
});

t('실제 요청: 같은 사용자는 같은 서버 (쿠키, https 라 Secure)', () => {
	start(combos.sticky);
	const first = curl('-k', '-D', '-', 'https://test.example.com/');
	const cookie = first.match(/set-cookie: (v2_route=s\d)[^\r\n]*/i);
	assert.ok(cookie, first);
	assert.match(cookie[0], /HttpOnly/i);
	assert.match(cookie[0], /Secure/i);
	const h = first.match(/Request served by (\S+)/)[1];
	for (let i = 0; i < 6; i++) assert.equal(served('-k', '-H', `Cookie: ${cookie[1]}`, 'https://test.example.com/'), h);
	const other = cookie[1].endsWith('1') ? 'v2_route=s2' : 'v2_route=s1';
	assert.notEqual(served('-k', '-H', `Cookie: ${other}`, 'https://test.example.com/'), h);
});
