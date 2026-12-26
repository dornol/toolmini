import { it, beforeAll, afterAll } from 'vitest';
// apache.ts 테스트: 만든 설정을 실제 Apache httpd 로 configtest, 띄워서 curl 로 동작 확인 (echo 서버 = jmalloc/echo-server)
// 공식 httpd 2.4(최신)·2.4.46(upgrade=websocket 이전), Debian apache2·Rocky httpd 의 배포판 배치까지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import * as A from '../../src/lib/apache.ts';
const D = new URL('../.apache-work/', import.meta.url).pathname;
const P = 'toolmini-aptest-';
const NET = `${P}net`;
const HTTPD = `${P}httpd`;
beforeAll(() => {
	for (const d of ['conf', 'certs', 'html/assets', 'static']) fs.mkdirSync(D + d, { recursive: true });
	execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', D + 'certs/privkey.pem', '-out', D + 'certs/fullchain.pem', '-days', '30', '-subj', '/CN=test.example.com', '-addext', 'subjectAltName=DNS:test.example.com,DNS:example.com,DNS:www.example.com'], { stdio: 'ignore' });
	fs.chmodSync(D + 'certs/privkey.pem', 0o644);
	fs.writeFileSync(D + 'html/index.html', '<!doctype html><title>SPA</title><div id=app>SPA INDEX</div>');
	fs.writeFileSync(D + 'html/assets/app.abc123.js', 'console.log(1)');
	fs.writeFileSync(D + 'static/logo.txt', 'STATIC FILE');
	spawnSync('docker', ['network', 'create', NET]);
	for (const b of ['backend', 'backend2', 'backend3']) {
		spawnSync('docker', ['rm', '-f', P + b]);
		sh(['run', '-d', '--name', P + b, '--network', NET, '--network-alias', b, '-e', 'PORT=8080', 'jmalloc/echo-server']);
	}
}, 300000);
afterAll(() => {
	spawnSync('docker', ['rm', '-f', HTTPD, `${P}backend`, `${P}backend2`, `${P}backend3`]);
	spawnSync('docker', ['network', 'rm', NET]);
	fs.rmSync(D, { recursive: true, force: true });
});
const sh = (args, opt = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opt });
// 인증서는 /certs 와 Let's Encrypt 자리에 같은 것을 둔다
const base = { ...A.DEFAULTS, layout: 'docker', domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'], certPath: '/certs/fullchain.pem', keyPath: '/certs/privkey.pem', root: '/srv/html', staticDir: '/srv/static' };
const conf = (name, o) => {
	fs.writeFileSync(`${D}conf/${name}.conf`, A.build(o));
	return `${D}conf/${name}.conf`;
};
const mounts = (file, target = '/usr/local/apache2/conf/extra/app.conf') => ['-v', `${file}:${target}:ro`, '-v', `${D}certs:/certs:ro`, '-v', `${D}certs:/etc/letsencrypt/live/example.com:ro`, '-v', `${D}certs:/etc/letsencrypt/live/test.example.com:ro`, '-v', `${D}html:/srv/html:ro`, '-v', `${D}static:/srv/static:ro`];
// configtest 를 통과해도 뜨다가 죽는 설정이 있어(lbmethod 모듈 없음 AH02432) 2초 뒤에도 살아 있는지까지 본다
// 공식 이미지: modules() 가 말한 모듈만 켜고, 생성된 머리말이 말한 Listen 443·SSLSessionCache·Include 를 더한다
const prep = (o) => {
	const mods = A.modules(o).map((m) => `s/^#(LoadModule ${m}_module)/\\1/`).join(';');
	const ssl = o.tls !== 'none' ? 'Listen 443\nSSLSessionCache "shmcb:logs/ssl_scache(512000)"\n' : '';
	return `sed -i -E '${mods}' conf/httpd.conf && printf 'ServerName localhost\\n${ssl.replace(/\n/g, '\\n')}Include conf/extra/app.conf\\n' >> conf/httpd.conf`;
};
const configtest = (o, image = 'httpd:2.4') => {
	const r = spawnSync('docker', ['run', '--rm', '--network', NET, ...mounts(conf('t', o)), image, 'sh', '-c', `${prep(o)} && httpd -t && { httpd -DFOREGROUND & sleep 2; kill -0 $! && echo STILL-RUNNING; }`], { encoding: 'utf8' });
	return { ok: r.status === 0, out: r.stdout + r.stderr };
};
const start = (o, image = 'httpd:2.4') => {
	spawnSync('docker', ['rm', '-f', HTTPD]);
	sh(['run', '-d', '--name', HTTPD, '--network', NET, '--network-alias', 'test.example.com', ...mounts(conf('run', o)), image, 'sh', '-c', `${prep(o)} && exec httpd-foreground`]);
	for (let i = 0; i < 20; i++) {
		if (spawnSync('docker', ['exec', HTTPD, 'sh', '-c', 'test -f logs/httpd.pid']).status === 0) break;
		execFileSync('sleep', ['0.5']);
	}
	execFileSync('sleep', ['1']);
};
const curl = (...a) => spawnSync('docker', ['run', '--rm', '--network', NET, 'curlimages/curl', '-s', ...a], { encoding: 'utf8' }).stdout;
const ws = ['--http1.1', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Connection: Upgrade', '-H', 'Upgrade: websocket', '-H', 'Sec-WebSocket-Version: 13', '-H', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '--max-time', '2'];
const t = (name, fn) => it(name, fn, 300000);

const combos = {
	full: { ...base, tls: 'files', websocket: true, maxBodyMB: 2, hsts: true },
	le: { ...base, tls: 'letsencrypt', domains: ['example.com', 'www.example.com'], redirectHttp: false },
	leRedirect: { ...base, tls: 'letsencrypt', domains: ['example.com', '*.example.com', '_'] },
	plain: { ...base, tls: 'none', websocket: true, websocketPath: '', gzip: false, securityHeaders: false, accessLog: false },
	spa: { ...base, tls: 'files', mode: 'spa', hsts: true, websocket: true, websocketPath: '' },
	multi: { ...base, tls: 'none', upstreams: ['backend:8080 weight=3', 'backend2:8080 max_fails=3 fail_timeout=10s', 'backend3:8080 backup'], balance: 'least_conn', staticPath: 'static', websocket: true },
	sticky: { ...base, tls: 'none', upstreams: ['backend:8080', 'backend2:8080'], balance: 'ip_hash', rateLimit: 10, name: '내 앱 v2!', websocket: true, websocketPath: '' },
	noh2: { ...base, tls: 'files', http2: false, domains: ['_'] },
	oldws: { ...base, tls: 'none', modernWs: false, websocket: true },
	oldwsMulti: { ...base, tls: 'none', modernWs: false, websocket: true, websocketPath: '', upstreams: ['backend:8080', 'backend2:8080'], mode: 'spa' }
};

t('httpd 2.4.72·2.4.46: 여러 조합 모두 configtest 통과, 켠 모듈만으로 충분', () => {
	for (const img of ['httpd:2.4', 'httpd:2.4.46'])
		for (const [k, o] of Object.entries(combos)) {
			const r = configtest(o, img);
			assert.ok(r.ok, `${img} ${k}: ${r.out}`);
			assert.match(r.out, /Syntax OK/, `${img} ${k}`);
			assert.match(r.out, /STILL-RUNNING/, `${img} ${k}: ${r.out}`);
			assert.doesNotMatch(r.out, /AH\d+.*(warn|deprecated)/i, `${img} ${k}: ${r.out}`);
		}
});

t('Debian apache2 (a2enmod·a2ensite·${APACHE_LOG_DIR}) 와 Rocky httpd (conf.d, mod_ssl) 에서 configtest 통과', () => {
	for (const k of ['full', 'spa', 'multi', 'sticky', 'leRedirect']) {
		const o = { ...combos[k], layout: 'debian' };
		const text = A.build(o);
		const en = text.match(/^#\s+sudo a2enmod (.+)$/m)[1];
		// 머리말이 말한 자리에 두고 머리말의 a2enmod·a2ensite 를 그대로 돌린다
		const where = text.match(/^# 넣을 곳: (\S+)$/m)[1];
		const site = text.match(/^#\s+sudo a2ensite (\S+)$/m)[1];
		assert.equal(where, `/etc/apache2/sites-available/${site}.conf`, k);
		const r = spawnSync('docker', ['run', '--rm', ...mounts(conf('deb', o), where), 'debian:12', 'sh', '-c', `apt-get update -qq >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq apache2 >/dev/null 2>&1 && a2enmod -q ${en} >/dev/null && a2ensite -q ${site} >/dev/null && apachectl -v && apachectl configtest`], { encoding: 'utf8' });
		assert.ok(r.status === 0, `debian ${k}: ${r.stdout}${r.stderr}`);
		assert.match(r.stderr, /Syntax OK/);
	}
	for (const k of ['full', 'spa', 'multi', 'sticky', 'leRedirect']) {
		const o = { ...combos[k], layout: 'rhel' };
		const r = spawnSync('docker', ['run', '--rm', ...mounts(conf('rh', o), '/etc/httpd/conf.d/app.conf'), 'rockylinux:9', 'sh', '-c', 'dnf install -y -q httpd mod_ssl >/dev/null 2>&1 && cp /certs/fullchain.pem /etc/pki/tls/certs/localhost.crt && cp /certs/privkey.pem /etc/pki/tls/private/localhost.key && httpd -v && httpd -t'], { encoding: 'utf8' });
		assert.ok(r.status === 0, `rocky ${k}: ${r.stdout}${r.stderr}`);
		assert.match(r.stderr, /Syntax OK/);
	}
});

t('실제 요청: HTTPS 이동·HTTP/2·X-Forwarded·보안 헤더·버전 숨김·업로드 제한·WebSocket 경로·TLS 1.2 미만 거부', () => {
	start(combos.full);
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code} %{redirect_url}', 'http://test.example.com/path?x=1'), '301 https://test.example.com/path?x=1');
	assert.equal(curl('-k', '--http2', '-o', '/dev/null', '-w', '%{http_version} %{http_code}', 'https://test.example.com/'), '2 200');
	const echo = curl('-k', 'https://test.example.com/hello');
	for (const h of [/^GET \/hello HTTP\/1\.1$/m, /^Host: test\.example\.com$/m, /^X-Forwarded-Proto: https$/m, /^X-Forwarded-Port: 443$/m, /^X-Forwarded-Host: test\.example\.com$/m, /^X-Forwarded-For: [\d.]+$/m, /^X-Real-Ip: [\d.]+$/m]) assert.match(echo, h);
	const head = curl('-k', '-D', '-', '-o', '/dev/null', 'https://test.example.com/');
	for (const h of [/strict-transport-security: max-age=31536000/i, /x-content-type-options: nosniff/i, /x-frame-options: SAMEORIGIN/i, /^server: Apache\r?$/im]) assert.match(head, h);
	const up = sh(['run', '--rm', '--network', NET, 'curlimages/curl', 'sh', '-c', 'head -c 1000000 /dev/zero > /tmp/a; head -c 3000000 /dev/zero > /tmp/b; curl -sk -o /dev/null -w "%{http_code} " --data-binary @/tmp/a https://test.example.com/up; curl -sk -o /dev/null -w "%{http_code}" --data-binary @/tmp/b https://test.example.com/up']);
	assert.equal(up, '200 413');
	assert.equal(curl('-k', ...ws, 'https://test.example.com/ws/chat'), '101');
	assert.equal(curl('-k', ...ws, 'https://test.example.com/other'), '200', '/ws/ 밖은 업그레이드 안 함');
	assert.equal(curl('-k', '--tls-max', '1.1', '-o', '/dev/null', '-w', '%{http_code}', 'https://test.example.com/').trim() || '000', '000');
	assert.match(curl('-k', '-D', '-', '-o', '/dev/null', '-H', 'Accept-Encoding: gzip', 'https://test.example.com/hello'), /^content-encoding: gzip/im, 'echo 서버의 text/plain 응답을 압축');
});

t('실제 요청: SPA (없는 경로 → index.html, 해시 파일 캐시·없으면 404, index.html no-cache, /api 프록시)', () => {
	start({ ...combos.spa, tls: 'none' });
	assert.match(curl('http://test.example.com/orders/12'), /SPA INDEX/);
	const js = curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/assets/app.abc123.js');
	assert.match(js, /Cache-Control: public, max-age=2592000, immutable/);
	assert.match(js, /X-Frame-Options: SAMEORIGIN/);
	assert.equal(curl('-o', '/dev/null', '-w', '%{http_code}', 'http://test.example.com/assets/missing.js'), '404');
	assert.match(curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/'), /Cache-Control: no-cache/);
	assert.match(curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/orders/12'), /Cache-Control: no-cache/, '대신 준 index.html 도 캐시하지 않음');
	assert.match(curl('http://test.example.com/api/orders?x=1'), /GET \/api\/orders\?x=1/);
	assert.equal(curl(...ws, 'http://test.example.com/api/live'), '101');
});

t('실제 요청: 여러 백엔드 (least_conn·backup·장애 시 다른 서버), 정적 파일은 Apache 가 직접', () => {
	start(combos.multi);
	const served = new Set();
	for (let i = 0; i < 16; i++) served.add(curl('http://test.example.com/').match(/Request served by (\S+)/)?.[1]);
	assert.equal(served.size, 2, '백업(backend3) 을 빼고 두 서버가 나눠 받음: ' + [...served]);
	assert.equal(curl('http://test.example.com/static/logo.txt'), 'STATIC FILE');
	assert.match(curl('-D', '-', '-o', '/dev/null', 'http://test.example.com/static/logo.txt'), /Cache-Control: public, max-age=604800/);
	assert.equal(curl(...ws, 'http://test.example.com/ws/x'), '101');
	sh(['stop', `${P}backend`, `${P}backend2`]);
	try {
		assert.match(curl('http://test.example.com/'), /Request served by/, '둘 다 죽으면 backup 으로');
	} finally {
		sh(['start', `${P}backend`, `${P}backend2`]);
	}
});

t('실제 요청: 같은 사용자는 같은 서버 (ROUTEID 쿠키), 모든 경로 WebSocket', () => {
	start(combos.sticky);
	const first = curl('-D', '-', 'http://test.example.com/');
	const cookie = first.match(/Set-Cookie: (ROUTEID=\.s\d)/i)?.[1];
	assert.ok(cookie, first);
	const host = first.match(/Request served by (\S+)/)[1];
	for (let i = 0; i < 6; i++) assert.equal(curl('-H', `Cookie: ${cookie}`, 'http://test.example.com/').match(/Request served by (\S+)/)[1], host);
	assert.equal(curl(...ws, 'http://test.example.com/anything'), '101');
	assert.ok(A.checks(combos.sticky).some((c) => /mod_evasive/.test(c.text)), '요청 수 제한은 넣지 못함을 알림');
});

t('WebSocket: 2.4.46 은 upgrade=websocket 으로는 101 이 안 되고 「2.4.46 이하」(wstunnel) 설정으로 된다', () => {
	start({ ...combos.oldws, modernWs: true }, 'httpd:2.4.46');
	assert.notEqual(curl(...ws, 'http://test.example.com/ws/chat'), '101');
	start(combos.oldws, 'httpd:2.4.46');
	assert.equal(curl(...ws, 'http://test.example.com/ws/chat'), '101');
	assert.match(curl('http://test.example.com/ws/plain'), /GET \/ws\/plain/, '업그레이드가 아닌 요청은 그대로 http');
	start(combos.oldwsMulti, 'httpd:2.4.46');
	assert.equal(curl(...ws, 'http://test.example.com/api/live'), '101');
	assert.match(curl('http://test.example.com/orders/1'), /SPA INDEX/);
});
