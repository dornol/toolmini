import { it, beforeAll, afterAll } from 'vitest';
// envoy.ts 테스트: 만든 envoy.yaml 을 실제 Envoy 1.39·1.36 으로 --mode validate, 띄워서 curl 로 동작 확인.
// 백엔드는 jmalloc/echo-server(받은 요청을 그대로 돌려줌)·traefik/whoami(?wait= 로 늦게 응답)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import * as E from '../../src/lib/envoy.ts';
import * as AL from '../../src/lib/accesslog.ts';
const D = new URL('../.envoy-work/', import.meta.url).pathname;
const P = 'toolmini-evtest-';
const NET = `${P}net`;
const EV = `${P}envoy`;
const IMAGES = ['envoyproxy/envoy:v1.39-latest', 'envoyproxy/envoy:v1.36-latest'];
const LIVE = '/etc/letsencrypt/live/test.example.com/';
const sh = (args, opt = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opt });
beforeAll(() => {
	fs.mkdirSync(D, { recursive: true });
	execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', D + 'privkey.pem', '-out', D + 'fullchain.pem', '-days', '30', '-subj', '/CN=test.example.com', '-addext', 'subjectAltName=DNS:test.example.com,DNS:example.com'], { stdio: 'ignore' });
	// Envoy 이미지는 envoy 사용자(101)로 돈다: 읽을 수 있게
	for (const f of ['privkey.pem', 'fullchain.pem']) fs.chmodSync(D + f, 0o644);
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

const base = { ...E.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'], tls: 'files', certPath: LIVE + 'fullchain.pem', keyPath: LIVE + 'privkey.pem', frontUrl: 'frontend:8080' };
const write = (o) => {
	fs.writeFileSync(D + 'envoy.yaml', E.build(o));
	return D + 'envoy.yaml';
};
const mounts = (o) => ['-v', `${write(o)}:${E.CONFIG_PATH}:ro`, '-v', `${D}fullchain.pem:${LIVE}fullchain.pem:ro`, '-v', `${D}privkey.pem:${LIVE}privkey.pem:ro`];
const t = (name, fn) => it(name, fn, 600000);
const validate = (o, image) => {
	const r = spawnSync('docker', ['run', '--rm', '--network', NET, ...mounts(o), image, '--mode', 'validate', '-c', E.CONFIG_PATH], { encoding: 'utf8' });
	return { ok: r.status === 0, out: r.stdout + r.stderr };
};
const logs = () => {
	const r = spawnSync('docker', ['logs', EV], { encoding: 'utf8' });
	return r.stdout + r.stderr;
};
// 안내한 명령처럼 80·443 을 열려고 ENVOY_UID=0
const start = (o, image = IMAGES[0]) => {
	spawnSync('docker', ['rm', '-f', EV]);
	sh(['run', '-d', '--name', EV, '--network', NET, '--network-alias', 'test.example.com', '-e', 'ENVOY_UID=0', ...mounts(o), image]);
	for (let i = 0; i < 30; i++) {
		if (spawnSync('docker', ['run', '--rm', '--network', NET, 'curlimages/curl', '-s', '-o', '/dev/null', 'http://test.example.com/']).status === 0) break;
		execFileSync('sleep', ['0.5']);
	}
	assert.ok(sh(['inspect', '-f', '{{.State.Running}}', EV]).trim() === 'true', logs());
};
const curl = (...a) => spawnSync('docker', ['run', '--rm', '--network', NET, 'curlimages/curl', '-s', ...a], { encoding: 'utf8' }).stdout;
const served = (...a) => curl(...a).match(/Request served by (\S+)/)?.[1];
const host = (n) => sh(['inspect', '-f', '{{.Config.Hostname}}', P + n]).trim();
const ws = ['--http1.1', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Connection: Upgrade', '-H', 'Upgrade: websocket', '-H', 'Sec-WebSocket-Version: 13', '-H', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '--max-time', '2'];

const combos = {
	full: { ...base, hsts: true, maxBodyMB: 2 },
	le: { ...base, tls: 'letsencrypt' },
	leNoRedirect: { ...base, tls: 'letsencrypt', redirectHttp: false, accessLog: false },
	plain: { ...base, tls: 'none', gzip: false, securityHeaders: false, accessLog: false, maxBodyMB: 0, domains: ['_'] },
	spa: { ...base, mode: 'spa', apiPrefix: 'api' },
	multi: { ...base, tls: 'none', upstreams: ['backend:8080 weight=3', 'backend2:8080 max_fails=3 fail_timeout=10s', 'backend3:8080 backup'], balance: 'least_conn', healthPath: '/' },
	sticky: { ...base, upstreams: ['backend:8080', 'backend2:8080'], balance: 'ip_hash', healthPath: '', name: '내 앱 v2!' },
	noh2: { ...base, http2: false, redirectHttp: false },
	ips: { ...base, tls: 'none', upstreams: ['10.9.8.7:8080', '10.9.8.6:8080 backup'] }
};

t('Envoy 1.39·1.36: 여러 조합 모두 --mode validate 통과, 경고 없음', () => {
	for (const img of IMAGES)
		for (const [k, o] of Object.entries(combos)) {
			const r = validate(o, img);
			assert.ok(r.ok, `${img} ${k}: ${r.out}\n${E.build(o)}`);
			assert.match(r.out, /configuration '\/etc\/envoy\/envoy\.yaml' OK/, `${img} ${k}`);
			assert.doesNotMatch(r.out, /\]\[(warning|error|critical)\]/, `${img} ${k}: ${r.out}`);
		}
});

t('실제 요청: https 이동(301)·HTTP/2·X-Forwarded(밖에서 온 것은 새로)·보안 헤더·HSTS·Server 없음·업로드 413(chunked 도)·WebSocket·gzip·TLS 1.1 거부', () => {
	start(combos.full);
	assert.match(curl('-o', '/dev/null', '-w', '%{http_code} %{redirect_url}', 'http://test.example.com/path?x=1'), /^301 https:\/\/test\.example\.com\/path\?x=1$/);
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version} %{http_code}', 'https://test.example.com/'), '2 200');
	const body = curl('-k', '-H', 'X-Forwarded-For: 6.6.6.6', '-H', 'X-Forwarded-Proto: http', '-H', 'X-Real-IP: 6.6.6.6', 'https://test.example.com/hello');
	for (const h of [/^GET \/hello HTTP\/1\.1$/m, /^Host: test\.example\.com$/im, /^X-Forwarded-Proto: https$/im, /^X-Forwarded-Host: test\.example\.com$/im, /^X-Forwarded-For: [\d.]+$/im, /^X-Real-Ip: [\d.]+$/im]) assert.match(body, h, body);
	assert.doesNotMatch(body, /6\.6\.6\.6|Proto: http$/im, '밖에서 보낸 X-Forwarded-*·X-Real-IP 는 남지 않음');
	assert.doesNotMatch(body, /^X-Envoy-/im, 'x-envoy-* 는 백엔드에 보내지 않음');
	const head = curl('-k', '-D', '-', '-o', '/dev/null', 'https://test.example.com/');
	for (const h of [/strict-transport-security: max-age=31536000; includeSubDomains/i, /x-content-type-options: nosniff/i, /x-frame-options: SAMEORIGIN/i, /referrer-policy: strict-origin-when-cross-origin/i]) assert.match(head, h);
	assert.doesNotMatch(head, /^server:/im, 'server: envoy 를 붙이지 않음');
	const up = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'head -c 1000000 /dev/zero > /tmp/a; head -c 3000000 /dev/zero > /tmp/b; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/a https://test.example.com/up; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/b https://test.example.com/up; curl -sk --http1.1 -o /dev/null -w "%{http_code}" -H "Transfer-Encoding: chunked" --data-binary @/tmp/b https://test.example.com/up']);
	assert.equal(up, '200 413 413', 'buffer 필터는 chunked 도 막는다 (안내에 적은 대로)');
	assert.equal(curl('-k', ...ws, 'https://test.example.com/ws/chat'), '101');
	assert.match(curl('-k', '-D', '-', '-o', '/dev/null', '-H', 'Accept-Encoding: gzip', '-H', `X-Pad: ${'a'.repeat(2000)}`, 'https://test.example.com/'), /^content-encoding: gzip/im);
	assert.equal(curl('-k', '--tls-max', '1.1', '-o', '/dev/null', '-w', '%{http_code}', 'https://test.example.com/').trim() || '000', '000');
	// 접속 로그는 조금 모았다가 쓴다
	let log = '';
	for (let i = 0; i < 20 && !/"GET \/hello HTTP\/2" 200 /.test(log); i++) {
		execFileSync('sleep', ['0.5']);
		log = logs();
	}
	assert.match(log, /"GET \/hello HTTP\/2" 200 /, '접속 로그를 표준 출력에');
	// /accesslog 가 이 로그를 Envoy 형식으로 다 읽는다
	const lines = log.split('\n').filter((l) => l.startsWith('[2'));
	const parsed = AL.parseLog(lines.join('\n'));
	assert.equal(parsed.format, 'envoy');
	assert.deepEqual(parsed.skipped.map((i) => lines[i - 1]), []);
	assert.ok(parsed.recs.some((r) => r.path === '/hello' && r.status === 200 && r.proto === 'HTTP/2'), JSON.stringify(parsed.recs.slice(0, 3)));
});

t('실제 요청: 응답이 늦으면 504, HTTP/2 끔·이동 끔, 모르는 Host 는 404 (_ 는 모든 Host)', () => {
	start({ ...base, tls: 'none', upstreams: ['slow:8080'], readTimeoutS: 1 });
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/?wait=100ms'), '200');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/?wait=3s'), '504');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', '-H', 'Host: other.test', 'http://test.example.com/'), '404');
	start(combos.noh2, IMAGES[1]);
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version}', 'https://test.example.com/'), '1.1');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/'), '200', '이동을 끄면 http 로도 받음');
	start(combos.plain);
	assert.match(curl('-H', 'Host: whatever.test:8443', 'http://test.example.com/x'), /^GET \/x HTTP\/1\.1$/m);
	assert.doesNotMatch(curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/'), /x-frame-options/i);
});

t("실제 요청: Let's Encrypt 인증 경로는 이동하지 않고 certbot 자리로 (없으면 503), 나머지는 https 로", () => {
	fs.mkdirSync(D + 'le', { recursive: true });
	start(combos.le);
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/.well-known/acme-challenge/abc'), '503');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/'), '301');
	start(combos.leNoRedirect);
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/'), '200');
});

t('실제 요청: SPA (/api 는 백엔드, 나머지는 프론트엔드 웹 서버)', () => {
	start(combos.spa);
	assert.match(curl('-k', 'https://test.example.com/api/orders?x=1'), /^GET \/api\/orders\?x=1 HTTP\/1\.1$/m);
	assert.equal(served('-k', 'https://test.example.com/api/a'), host('backend'));
	assert.equal(served('-k', 'https://test.example.com/orders/12'), host('frontend'));
});

t('실제 요청: 여러 백엔드 weight 3:1, 앞 서버가 모두 죽으면 backup (priority 1)', () => {
	// 띄운 직후에는 DNS·첫 헬스체크가 끝나지 않아 몇 요청이 backup 으로 갈 수 있다: 잠깐 기다린다
	start({ ...combos.multi, balance: 'round_robin' });
	execFileSync('sleep', ['4']);
	const out = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'for i in $(seq 1 40); do curl -s http://test.example.com/ | head -1; done']);
	const n = { [host('backend')]: 0, [host('backend2')]: 0 };
	for (const m of out.matchAll(/Request served by (\S+)/g)) n[m[1]]++;
	// 워커 스레드마다 따로 고르므로 정확히 30:10 은 아니고 그 언저리
	const [a, b] = Object.values(n);
	assert.ok(a + b === 40 && a >= 26 && a <= 34, JSON.stringify(n));
	start(combos.multi);
	execFileSync('sleep', ['4']);
	const s = new Set();
	for (let i = 0; i < 8; i++) s.add(served('http://test.example.com/'));
	assert.ok(!s.has(host('backend3')) && s.size === 2, `backup 은 평소에 받지 않음: ${[...s]}`);
	sh(['stop', P + 'backend', P + 'backend2']);
	try {
		// 헬스체크(10초 간격)·DNS 가 두 서버를 빼면 backup 으로
		let got;
		for (let i = 0; i < 40 && got !== host('backend3'); i++) {
			execFileSync('sleep', ['1']);
			got = served('http://test.example.com/');
		}
		assert.equal(got, host('backend3'), logs());
	} finally {
		sh(['start', P + 'backend', P + 'backend2']);
	}
});

t('실제 요청: 같은 사용자는 같은 서버 (Envoy 가 만든 쿠키, https 라 Secure)', () => {
	start(combos.sticky);
	const first = curl('-k', '-D', '-', 'https://test.example.com/');
	const cookie = first.match(/set-cookie: (v2_route=("?)[^;\r\n]+\2)[^\r\n]*/i);
	assert.ok(cookie, first);
	assert.match(cookie[0], /HttpOnly/i);
	assert.match(cookie[0], /Secure/i);
	const h = first.match(/Request served by (\S+)/)[1];
	for (let i = 0; i < 6; i++) assert.equal(served('-k', '-H', `Cookie: ${cookie[1]}`, 'https://test.example.com/'), h);
	// 쿠키 값이 다르면 고르는 서버도 (여러 값 중 하나는) 달라진다
	const others = new Set();
	for (let i = 0; i < 12; i++) others.add(served('-k', '-H', `Cookie: v2_route=x${i}`, 'https://test.example.com/'));
	assert.equal(others.size, 2, [...others].join(','));
});
