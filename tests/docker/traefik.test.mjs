import { it, beforeAll, afterAll } from 'vitest';
// traefik.ts 테스트: 만든 traefik.yml·동적 설정·compose 라벨로 실제 Traefik(3.8·3.6·3.0)을 띄워
// API 로 라우터·서비스·미들웨어가 모두 켜졌는지 보고(모르는 필드는 오류 없이 404 가 되므로), curl 로 동작 확인.
// 백엔드는 jmalloc/echo-server(받은 요청을 그대로 돌려줌)·traefik/whoami(?wait= 로 늦게 응답), Let's Encrypt 는 Pebble(ACME 시험 서버)로 실제 HTTP-01 인증
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import * as T from '../../src/lib/traefik.ts';
const D = new URL('../.traefik-work/', import.meta.url).pathname;
const P = 'toolmini-trtest-';
const NET = `${P}net`;
const TR = `${P}traefik`;
const PEBBLE = 'ghcr.io/letsencrypt/pebble:latest';
const sh = (args, opt = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opt });
const echo = (name, alias, labels = []) => {
	spawnSync('docker', ['rm', '-f', P + name]);
	// 라벨 방식 시험의 Traefik 은 toolmini-test 라벨이 있는 컨테이너만 본다 (이 기계의 다른 Traefik 라벨 컨테이너를 섞지 않게)
	const own = labels.length ? ['--label', 'toolmini-test=traefik'] : [];
	sh(['run', '-d', '--name', P + name, '--network', NET, '--network-alias', alias, '-e', 'PORT=8080', ...own, ...labels.flatMap((l) => ['--label', l]), 'jmalloc/echo-server']);
};
beforeAll(() => {
	fs.mkdirSync(D + 'certs', { recursive: true });
	execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', D + 'certs/privkey.pem', '-out', D + 'certs/fullchain.pem', '-days', '30', '-subj', '/CN=test.example.com', '-addext', 'subjectAltName=DNS:test.example.com,DNS:example.com'], { stdio: 'ignore' });
	spawnSync('docker', ['network', 'create', NET]);
	for (const b of ['backend', 'backend2', 'backend3', 'frontend']) echo(b, b);
	spawnSync('docker', ['rm', '-f', P + 'slow']);
	sh(['run', '-d', '--name', P + 'slow', '--network', NET, '--network-alias', 'slow', 'traefik/whoami', '--port', '8080']);
}, 300000);
afterAll(() => {
	const ids = sh(['ps', '-aq', '--filter', `name=${P}`]).split('\n').filter(Boolean);
	if (ids.length) spawnSync('docker', ['rm', '-f', ...ids]);
	spawnSync('docker', ['network', 'rm', NET]);
	fs.rmSync(D, { recursive: true, force: true });
});

const base = { ...T.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'], tls: 'files' };
// 만든 파일을 그대로 쓰되, 시험용으로 Docker 망 이름과 (라우터 상태를 보려고) API 만 바꾼다
const write = (o, extra = (s) => s) => {
	const b = T.build(o);
	fs.rmSync(D + 'dynamic', { recursive: true, force: true });
	fs.mkdirSync(D + 'dynamic');
	const st = parse(b.static);
	if (st.providers.docker) Object.assign(st.providers.docker, { network: NET, constraints: 'Label(`toolmini-test`, `traefik`)' });
	st.api = { insecure: true };
	st.entryPoints.traefik = { address: ':8081' };
	st.log = { level: 'INFO' };
	fs.writeFileSync(D + 'traefik.yml', JSON.stringify(extra(st)));
	fs.writeFileSync(D + 'dynamic/' + T.fileName(o.name), b.dynamic);
	return b;
};
const start = (o, image = 'traefik:v3.8', { extra, env = [] } = {}) => {
	const b = write(o, extra);
	spawnSync('docker', ['rm', '-f', TR]);
	const docker = o.provider === 'docker' ? ['-v', '/var/run/docker.sock:/var/run/docker.sock:ro'] : [];
	sh(['run', '-d', '--name', TR, '--network', NET, '--network-alias', 'test.example.com', '-v', `${D}traefik.yml:/etc/traefik/traefik.yml:ro`, '-v', `${D}dynamic:/etc/traefik/dynamic:ro`, '-v', `${D}certs:/certs:ro`, ...docker, ...env.flatMap((e) => ['-e', e]), image]);
	execFileSync('sleep', ['3']);
	return b;
};
const logs = () => spawnSync('docker', ['logs', TR], { encoding: 'utf8' }).stdout + spawnSync('docker', ['logs', TR], { encoding: 'utf8' }).stderr;
const running = () => sh(['inspect', '-f', '{{.State.Running}}', TR]).trim() === 'true';
const curl = (...a) => spawnSync('docker', ['run', '--rm', '--network', NET, 'curlimages/curl', '-s', ...a], { encoding: 'utf8' }).stdout;
const api = (path) => JSON.parse(curl(`http://test.example.com:8081/api/${path}`) || 'null');
// 만든 라우터·서비스·미들웨어가 모두 enabled 이고 오류가 없어야 한다 (@internal 은 Traefik 자체)
const healthy = (what) => {
	const out = {};
	for (const kind of ['http/routers', 'http/services', 'http/middlewares']) {
		const list = (api(kind) ?? []).filter((x) => !x.name.endsWith('@internal'));
		for (const x of list) assert.ok(x.status === 'enabled' && !x.error, `${what} ${kind} ${x.name}: ${JSON.stringify(x)}`);
		out[kind] = list.map((x) => x.name).sort();
	}
	return out;
};
const ws = ['--http1.1', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Connection: Upgrade', '-H', 'Upgrade: websocket', '-H', 'Sec-WebSocket-Version: 13', '-H', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '--max-time', '2'];
const t = (name, fn) => it(name, fn, 300000);

const file = { ...base, provider: 'file' };
const combos = {
	full: { ...file, hsts: true, maxBodyMB: 2, rateLimit: 50 },
	plain: { ...file, tls: 'none', gzip: false, securityHeaders: false, accessLog: false, maxBodyMB: 0 },
	// 시험의 프론트엔드도 echo 서버라 8080
	spa: { ...file, mode: 'spa', domains: ['example.com', '*.example.com'], frontUrl: 'frontend:8080' },
	multi: { ...file, tls: 'none', upstreams: ['backend:8080 weight=3', 'backend2:8080 max_fails=3', 'backend3:8080 backup'], balance: 'least_conn' },
	sticky: { ...file, upstreams: ['backend:8080', 'backend2:8080'], balance: 'ip_hash', domains: ['_'] },
	noh2: { ...file, http2: false, redirectHttp: false },
	labels: { ...base, provider: 'docker', hsts: true, rateLimit: 10 },
	labelsSpa: { ...base, provider: 'docker', tls: 'none', mode: 'spa', balance: 'ip_hash', frontUrl: 'frontend:8080' }
};
// 라벨 방식은 compose.yml 의 라벨을 붙인 echo 컨테이너가 백엔드
const labelled = (o) => {
	const c = parse(T.build(o).compose);
	echo('lab1', 'lab1', c.services[T.fileName(o.name).replace(/\.yml$/, '')].labels);
	echo('lab2', 'lab2', c.services[T.fileName(o.name).replace(/\.yml$/, '')].labels);
	if (c.services.frontend) echo('labfront', 'labfront', c.services.frontend.labels);
	else spawnSync('docker', ['rm', '-f', P + 'labfront']);
	return c;
};

t('Traefik 3.8: 여러 조합의 라우터·서비스·미들웨어가 모두 켜지고 오류 로그가 없다', () => {
	for (const [k, o] of Object.entries(combos)) {
		if (o.provider === 'docker') labelled(o);
		start(o);
		assert.ok(running(), `${k}: ${logs()}`);
		const h = healthy(k);
		const want = o.mode === 'spa' ? 2 : 1;
		assert.equal(h['http/routers'].length, want, `${k}: ${JSON.stringify(h)}`);
		assert.doesNotMatch(logs(), /level=error|"level":"error"| ERR /, `${k}: ${logs()}`);
		assert.doesNotMatch(logs(), /aliasHeadersStrategy is not configured/, k);
	}
});

t('버전: 「3.7 이상」 설정은 3.6 에서 뜨지 않고, 「3.0~3.6」 설정은 3.0·3.6 에서 라우터가 켜진다 (least_conn 은 넣지 않음)', () => {
	start(combos.full, 'traefik:v3.6');
	assert.ok(!running(), '3.6 은 global.aliasHeadersStrategy 를 모름');
	assert.match(logs(), /field not found, node: aliasHeadersStrategy/);
	for (const img of ['traefik:v3.6', 'traefik:v3.0'])
		for (const k of ['full', 'multi', 'sticky', 'spa']) {
			const o = { ...combos[k], modern: false };
			assert.doesNotMatch(T.build(o).dynamic, /strategy:/, k);
			start(o, img);
			assert.ok(running(), `${img} ${k}: ${logs()}`);
			healthy(`${img} ${k}`);
			assert.match(curl('-k', '-o', '/dev/null', '-w', '%{http_code}', k === 'multi' ? 'http://test.example.com/' : 'https://test.example.com/api/x'), /^200$/, `${img} ${k}`);
		}
});

t('실제 요청: HTTPS 이동·HTTP/2·X-Forwarded·보안 헤더·업로드 413·초당 제한 429·WebSocket·gzip·TLS 1.2 미만 거부', () => {
	start({ ...combos.full, rateLimit: 0 });
	const r = curl('-o', '/dev/null', '-w', '%{http_code} %{redirect_url}', 'http://test.example.com/path?x=1');
	assert.match(r, /^30[18] https:\/\/test\.example\.com\/path\?x=1$/);
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version} %{http_code}', 'https://test.example.com/'), '2 200');
	const body = curl('-k', '-H', 'X_Forwarded_For: 6.6.6.6', 'https://test.example.com/hello');
	for (const h of [/^GET \/hello HTTP\/1\.1$/m, /^Host: test\.example\.com$/m, /^X-Forwarded-Proto: https$/m, /^X-Forwarded-Port: 443$/m, /^X-Forwarded-Host: test\.example\.com$/m, /^X-Forwarded-For: [\d.]+$/m, /^X-Real-Ip: [\d.]+$/m]) assert.match(body, h);
	assert.doesNotMatch(body, /6\.6\.6\.6/, 'aliasHeadersStrategy: delete 로 밑줄 헤더를 지움');
	const head = curl('-k', '-D', '-', '-o', '/dev/null', 'https://test.example.com/');
	for (const h of [/strict-transport-security: max-age=31536000; includeSubDomains/i, /x-content-type-options: nosniff/i, /x-frame-options: SAMEORIGIN/i, /referrer-policy: strict-origin-when-cross-origin/i]) assert.match(head, h);
	const up = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'head -c 1000000 /dev/zero > /tmp/a; head -c 3000000 /dev/zero > /tmp/b; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/a https://test.example.com/up; curl -sk -o /dev/null -w "%{http_code}" --data-binary @/tmp/b https://test.example.com/up']);
	assert.equal(up, '200 413');
	assert.equal(curl('-k', ...ws, 'https://test.example.com/ws/chat'), '101');
	// 압축은 1024 바이트 이상 응답만: 큰 헤더를 보내 echo 응답을 키운다
	assert.match(curl('-k', '-D', '-', '-o', '/dev/null', '-H', 'Accept-Encoding: gzip', '-H', `X-Pad: ${'a'.repeat(2000)}`, 'https://test.example.com/'), /^content-encoding: gzip/im);
	assert.equal(curl('-k', '--tls-max', '1.1', '-o', '/dev/null', '-w', '%{http_code}', 'https://test.example.com/').trim() || '000', '000');
	start({ ...combos.full, rateLimit: 5 });
	const codes = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'for i in $(seq 1 150); do curl -sk -o /dev/null -w "%{http_code}\\n" https://test.example.com/; done']).trim().split('\n');
	assert.ok(codes.includes('200') && codes.includes('429'), [...new Set(codes)].join(','));
	start(combos.noh2);
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version}', 'https://test.example.com/'), '1.1', 'alpnProtocols: [http/1.1]');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/'), '404', '이동을 끄면 80 에는 라우터가 없음');
});

t('실제 요청: 응답이 늦으면 504 (responseHeaderTimeout)', () => {
	start({ ...file, tls: 'none', upstreams: ['slow:8080'], readTimeoutS: 1 });
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/?wait=100ms'), '200');
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/?wait=3s'), '504');
});

t('실제 요청: SPA (/api 는 백엔드, 나머지는 프론트엔드), 와일드카드 HostRegexp', () => {
	start({ ...combos.spa, tls: 'none' });
	assert.match(curl('-H', 'Host: example.com', 'http://test.example.com/api/orders?x=1'), /^GET \/api\/orders\?x=1 HTTP\/1\.1$/m);
	const api = curl('-H', 'Host: shop.example.com', 'http://test.example.com/api/a').match(/Request served by (\S+)/)?.[1];
	const front = curl('-H', 'Host: shop.example.com', 'http://test.example.com/orders/12').match(/Request served by (\S+)/)?.[1];
	assert.ok(api && front && api !== front, `${api} ${front}`);
	assert.equal(front, sh(['inspect', '-f', '{{.Config.Hostname}}', P + 'frontend']).trim());
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', '-H', 'Host: a.b.example.com', 'http://test.example.com/'), '404', '와일드카드는 한 단계만');
});

t('실제 요청: 여러 백엔드 (weight·p2c), 앞 서버가 모두 죽으면 backup (failover + healthCheck)', () => {
	start(combos.multi);
	const host = (n) => sh(['inspect', '-f', '{{.Config.Hostname}}', P + n]).trim();
	const served = [];
	for (let i = 0; i < 12; i++) served.push(curl('http://test.example.com/').match(/Request served by (\S+)/)?.[1]);
	assert.ok(served.includes(host('backend')) && served.includes(host('backend2')), served.join(','));
	assert.ok(!served.includes(host('backend3')), 'backup 은 평소에 받지 않음');
	sh(['stop', P + 'backend', P + 'backend2']);
	try {
		execFileSync('sleep', ['14']);
		assert.equal(curl('http://test.example.com/').match(/Request served by (\S+)/)?.[1], host('backend3'));
	} finally {
		sh(['start', P + 'backend', P + 'backend2']);
	}
});

t('실제 요청: 같은 사용자는 같은 서버 (sticky 쿠키, https 라 Secure), 이름 _ 는 모든 Host', () => {
	start(combos.sticky);
	const first = curl('-k', '-D', '-', '-H', 'Host: anything.test', 'https://test.example.com/');
	const cookie = first.match(/set-cookie: (app_route=[^;]+);[^\r\n]*/i);
	assert.ok(cookie, first);
	assert.match(cookie[0], /HttpOnly/i);
	assert.match(cookie[0], /Secure/i);
	const host = first.match(/Request served by (\S+)/)[1];
	for (let i = 0; i < 6; i++) assert.equal(curl('-k', '-H', `Cookie: ${cookie[1]}`, 'https://test.example.com/').match(/Request served by (\S+)/)[1], host);
});

t('라벨 방식: compose 라벨을 단 컨테이너 둘이 나눠 받고, SPA 는 frontend 컨테이너 라벨로, serversTransport 는 @file', () => {
	labelled(combos.labelsSpa);
	start(combos.labelsSpa);
	const h = healthy('labelsSpa');
	assert.deepEqual(h['http/routers'], ['app-api@docker', 'app-front@docker']);
	const host = (n) => sh(['inspect', '-f', '{{.Config.Hostname}}', P + n]).trim();
	const api = new Set();
	for (let i = 0; i < 6; i++) api.add(curl('http://test.example.com/api/x').match(/Request served by (\S+)/)?.[1]);
	assert.deepEqual([...api].sort(), [host('lab1'), host('lab2')].sort(), '쿠키 없이 보내면 둘이 나눠 받음');
	assert.equal(curl('http://test.example.com/orders/1').match(/Request served by (\S+)/)?.[1], host('labfront'));
	assert.match(curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/api/x'), /set-cookie: app_route=/i);
	labelled(combos.labels);
	start(combos.labels);
	assert.match(curl('-k', '-D', '-', '-o', '/dev/null', 'https://test.example.com/'), /strict-transport-security/i);
});

t("Let's Encrypt: Pebble(ACME 시험 서버)이 80 포트로 HTTP-01 인증을 하고 Traefik 이 받은 인증서로 응답 (https 이동이 있어도)", () => {
	// Pebble 은 인증할 때 test.example.com:80 으로 온다 (기본 5002 를 80 으로)
	const id = sh(['create', PEBBLE]).trim();
	sh(['cp', `${id}:/test/certs/pebble.minica.pem`, D + 'certs/pebble.minica.pem']);
	const cfgPath = D + 'pebble-config.json';
	sh(['cp', `${id}:/test/config/pebble-config.json`, cfgPath]);
	spawnSync('docker', ['rm', id]);
	const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
	cfg.pebble.httpPort = 80;
	fs.writeFileSync(cfgPath, JSON.stringify(cfg));
	spawnSync('docker', ['rm', '-f', P + 'pebble']);
	sh(['run', '-d', '--name', P + 'pebble', '--network', NET, '--network-alias', 'pebble', '-e', 'PEBBLE_VA_NOSLEEP=1', '-v', `${cfgPath}:/test/config/pebble-config.json:ro`, PEBBLE]);
	fs.mkdirSync(D + 'le', { recursive: true });
	const o = { ...file, tls: 'letsencrypt', domains: ['test.example.com'] };
	start(o, 'traefik:v3.8', {
		env: ['LEGO_CA_CERTIFICATES=/certs/pebble.minica.pem'],
		extra: (st) => {
			st.certificatesResolvers.le.acme.caServer = 'https://pebble:14000/dir';
			st.certificatesResolvers.le.acme.storage = '/tmp/acme.json';
			return st;
		}
	});
	let issuer = '';
	for (let i = 0; i < 30 && !/Pebble/.test(issuer); i++) {
		execFileSync('sleep', ['1']);
		issuer = sh(['run', '--rm', '--network', NET, '--entrypoint', 'sh', 'curlimages/curl', '-c', 'curl -skv -o /dev/null https://test.example.com/ 2>&1 | grep -i "issuer:" || true']);
	}
	assert.match(issuer, /Pebble Intermediate/, logs());
	assert.match(curl('-k', 'https://test.example.com/hi'), /^GET \/hi/m);
});
