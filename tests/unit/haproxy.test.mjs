import { it } from 'vitest';
// haproxy.ts 단위 시험 (실제 HAProxy 로 haproxy -c·요청을 보내는 시험은 tests/docker/haproxy.test.mjs)
import assert from 'node:assert/strict';
import * as H from '../../src/lib/haproxy.ts';
const base = { ...H.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'] };
const t = (name, fn) => it(name, fn);
const lines = (s) => s.split('\n').map((l) => l.trim());
/** 「frontend web」 같은 구역의 줄들 */
const section = (conf, head) => {
	const L = conf.split('\n');
	const i = L.indexOf(head);
	assert.ok(i >= 0, head);
	const out = [];
	for (const l of L.slice(i + 1)) {
		if (l && !l.startsWith(' ')) break;
		if (l.trim() && !l.trim().startsWith('#')) out.push(l.trim());
	}
	return out;
};

t('검증: nginx 와 같은 규칙에 SPA 프론트엔드 주소·헬스체크 경로, 잘못되면 HaproxyError', () => {
	assert.deepEqual(H.validate(base), []);
	assert.match(H.validate({ ...base, mode: 'spa', frontUrl: 'nope' }).join(), /host:port/);
	assert.match(H.validate({ ...base, healthPath: 'x' }).join(), /\/ 로 시작/);
	assert.throws(() => H.build({ ...base, upstreams: [] }), H.HaproxyError);
});

t('server 한 줄: weight(1~256)·backup·max_fails → fall, 나머지는 뺌, unix 소켓은 unix@', () => {
	assert.deepEqual(H.server('a:1 weight=3 max_fails=2 fail_timeout=10s'), { addr: 'a:1', params: ['weight 3', 'fall 2'], dropped: ['fail_timeout=10s'] });
	assert.deepEqual(H.server('b:2 backup weight=999').params, ['backup', 'weight 256']);
	assert.equal(H.server('unix:/run/app.sock').addr, 'unix@/run/app.sock');
});

t('배치: 패키지는 /dev/log·chroot·stats socket·daemon, Docker 는 stdout 로그, 인증서 폴더도 따라감', () => {
	const pk = section(H.build(base), 'global');
	for (const l of ['log /dev/log local0', 'chroot /var/lib/haproxy', 'stats socket /run/haproxy/admin.sock mode 660 level admin', 'user haproxy', 'group haproxy', 'daemon', 'ssl-default-bind-options ssl-min-ver TLSv1.2 no-tls-tickets']) assert.ok(pk.includes(l), l);
	const dk = H.build({ ...base, layout: 'docker' });
	assert.deepEqual(section(dk, 'global'), ['log stdout format raw local0', 'ssl-default-bind-options ssl-min-ver TLSv1.2 no-tls-tickets']);
	assert.ok(lines(dk).includes('bind :443 ssl crt /usr/local/etc/haproxy/certs/ alpn h2,http/1.1'));
	assert.match(dk, /^# 넣을 곳: \/usr\/local\/etc\/haproxy\/haproxy\.cfg/m);
	assert.equal(H.pemPath({ ...base, domains: ['_', '*.a.com', 'shop.a.com'] }), '/etc/haproxy/certs/shop.a.com.pem');
	assert.ok(!section(H.build({ ...base, tls: 'none' }), 'global').some((l) => l.startsWith('ssl-')));
});

t('defaults: 타임아웃(server 는 응답 대기, tunnel 1h), 여럿이면 redispatch, 로그를 끄면 오류만', () => {
	const d = section(H.build({ ...base, readTimeoutS: 90 }), 'defaults');
	for (const l of ['mode http', 'log global', 'option httplog', 'option dontlognull', 'timeout connect 5s', 'timeout client 30s', 'timeout http-request 10s', 'timeout server 90s', 'timeout tunnel 1h']) assert.ok(d.includes(l), l);
	assert.ok(!d.includes('option redispatch'));
	assert.ok(section(H.build({ ...base, upstreams: ['a:1', 'b:2'] }), 'defaults').includes('option redispatch'));
	const off = section(H.build({ ...base, accessLog: false }), 'defaults');
	assert.ok(off.includes('option dontlog-normal') && !off.includes('option httplog'));
});

t('frontend: X-Forwarded 다시 넣기, 이동(인증 경로 빼고), 429·413, 응답 헤더, 압축, http-request 가 use_backend 보다 먼저', () => {
	const f = section(H.build({ ...base, hsts: true, rateLimit: 10, maxBodyMB: 2 }), 'frontend web');
	for (const l of [
		'bind :80',
		'option forwardfor',
		'http-request del-header X-Forwarded-For',
		'http-request set-header X-Forwarded-Proto https if { ssl_fc }',
		'http-request set-header X-Forwarded-Proto http if !{ ssl_fc }',
		'http-request set-header X-Forwarded-Host %[req.hdr(host)]',
		'http-request set-header X-Forwarded-Port %[dst_port]',
		'http-request set-header X-Real-IP %[src]',
		'acl acme path_beg /.well-known/acme-challenge/',
		'http-request redirect scheme https code 301 if !{ ssl_fc } !acme',
		'stick-table type ip size 100k expire 10s store http_req_rate(1s)',
		'http-request track-sc0 src',
		'http-request deny deny_status 429 if { sc_http_req_rate(0) gt 10 }',
		'http-request deny deny_status 413 if { req.hdr_val(content-length) gt 2097152 }',
		'http-response set-header Strict-Transport-Security "max-age=31536000; includeSubDomains" if { ssl_fc }',
		'http-response set-header X-Content-Type-Options nosniff',
		'compression algo gzip',
		'use_backend acme_challenge if acme',
		'default_backend app_backend'
	])
		assert.ok(f.includes(l), l);
	const lastReq = f.findLastIndex((l) => l.startsWith('http-request'));
	assert.ok(lastReq < f.findIndex((l) => l.startsWith('use_backend')), 'http-request 를 use_backend 뒤에 두면 HAProxy 가 경고');
	const files = section(H.build({ ...base, tls: 'files', http2: false }), 'frontend web');
	assert.ok(files.includes('http-request redirect scheme https code 301 if !{ ssl_fc }'));
	assert.ok(files.includes('bind :443 ssl crt /etc/haproxy/certs/ alpn http/1.1'));
	assert.ok(!files.some((l) => l.includes('acme')));
	const plain = section(H.build({ ...base, tls: 'none', maxBodyMB: 0, securityHeaders: false, gzip: false }), 'frontend web');
	assert.ok(plain.includes('http-request set-header X-Forwarded-Proto http'));
	assert.ok(!plain.some((l) => /bind :443|redirect|deny_status 413|http-response|compression/.test(l)), plain.join('\n'));
	assert.ok(!section(H.build({ ...base, redirectHttp: false }), 'frontend web').some((l) => l.includes('redirect')));
});

t('backend: 하나면 server 만, 여럿이면 balance·check·httpchk, ip_hash 는 쿠키(https 면 secure), 뺀 매개변수는 적음', () => {
	assert.deepEqual(section(H.build(base), 'backend app_backend'), ['server s1 backend:8080']);
	const m = section(H.build({ ...base, upstreams: ['a:1 weight=3', 'b:2 max_fails=3 fail_timeout=10s', 'c:3 backup'], balance: 'least_conn' }), 'backend app_backend');
	assert.deepEqual(m, ['balance leastconn', 'option httpchk GET /actuator/health', 'server s1 a:1 check weight 3', 'server s2 b:2 check fall 3', 'server s3 c:3 check backup']);
	assert.match(H.build({ ...base, upstreams: ['a:1', 'b:2 fail_timeout=10s'] }), /# HAProxy 에 없는 nginx 매개변수라 뺐음: fail_timeout=10s/);
	const st = section(H.build({ ...base, upstreams: ['a:1', 'b:2'], balance: 'ip_hash', healthPath: '', name: 'shop' }), 'backend shop_backend');
	assert.deepEqual(st, ['balance roundrobin', 'cookie shop_route insert indirect nocache httponly secure', 'server s1 a:1 check cookie s1', 'server s2 b:2 check cookie s2']);
	assert.ok(lines(H.build({ ...base, tls: 'none', upstreams: ['a:1', 'b:2'], balance: 'ip_hash' })).includes('cookie app_route insert indirect nocache httponly'));
	assert.deepEqual(section(H.build({ ...base, tls: 'files' }), 'backend app_backend'), ['server s1 backend:8080']);
	assert.deepEqual(section(H.build(base), 'backend acme_challenge'), ['server certbot 127.0.0.1:8888']);
});

t('SPA: /api 는 Spring, 나머지는 프론트엔드 웹 서버 backend', () => {
	const c = H.build({ ...base, mode: 'spa', apiPrefix: 'v1', frontUrl: 'web:80' });
	const f = section(c, 'frontend web');
	assert.ok(f.includes('acl api path_beg /v1/'));
	assert.ok(f.includes('use_backend app_backend if api'));
	assert.ok(f.includes('default_backend app_front'));
	assert.deepEqual(section(c, 'backend app_front'), ['server front1 web:80']);
});

t('Spring 설정과 주의점', () => {
	assert.match(H.springConfig(base), /forward-headers-strategy: native/);
	assert.match(H.springConfig({ ...base, maxBodyMB: 1 }), /max-request-size: 1MB/, 'chunked 를 막으려면 1MB 여도 Spring 쪽 한도');
	const texts = (o) => H.checks(o).map((c) => c.text).join('\n');
	assert.match(texts(base), /certbot certonly --standalone --http-01-port 8888 -d test\.example\.com -d example\.com --deploy-hook 'cat \$RENEWED_LINEAGE\/fullchain\.pem \$RENEWED_LINEAGE\/privkey\.pem > \/etc\/haproxy\/certs\/test\.example\.com\.pem && systemctl reload haproxy'/);
	assert.match(texts({ ...base, tls: 'files', certPath: '/c.pem', keyPath: '/k.pem' }), /cat \/c\.pem \/k\.pem > \/etc\/haproxy\/certs\/test\.example\.com\.pem && chmod 600/);
	assert.match(texts(base), /chunked 업로드는 지나가므로/);
	assert.match(texts({ ...base, upstreams: ['a:1 fail_timeout=3s', 'b:2'] }), /뺐습니다: fail_timeout=3s/);
	assert.match(texts({ ...base, mode: 'spa' }), /파일을 직접 주지 못해/);
	assert.match(texts({ ...base, layout: 'docker', upstreams: ['127.0.0.1:8080'] }), /host\.docker\.internal/);
	assert.doesNotMatch(texts({ ...base, layout: 'package', upstreams: ['127.0.0.1:8080'] }), /host\.docker\.internal/);
	assert.match(texts({ ...base, tls: 'none' }), /평문/);
});
