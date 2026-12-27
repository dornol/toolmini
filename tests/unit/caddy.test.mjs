import { it } from 'vitest';
// caddy.ts 단위 시험 (실제 Caddy 로 validate·요청을 보내는 시험은 tests/docker/caddy.test.mjs)
import assert from 'node:assert/strict';
import * as C from '../../src/lib/caddy.ts';
const base = { ...C.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'] };
const t = (name, fn) => it(name, fn);
const lines = (s) => s.split('\n').map((l) => l.trim());

t('검증: nginx 와 같은 규칙에 _ 와 Let\'s Encrypt·메일·헬스체크 경로, 잘못되면 CaddyError', () => {
	assert.deepEqual(C.validate(base), []);
	assert.match(C.validate({ ...base, domains: ['example.com', '_'] }).join(), /모든 이름 받기/);
	assert.deepEqual(C.validate({ ...base, domains: ['_'], tls: 'files' }), []);
	assert.match(C.validate({ ...base, email: 'nope' }).join(), /메일 형식/);
	assert.deepEqual(C.validate({ ...base, email: '' }), [], '메일은 비워도 됨');
	assert.match(C.validate({ ...base, healthPath: 'health' }).join(), /\/ 로 시작/);
	assert.throws(() => C.build({ ...base, upstreams: [] }), C.CaddyError);
});

t('백엔드 한 줄: unix 소켓은 unix//, weight·backup·max_fails·fail_timeout 을 읽음', () => {
	assert.deepEqual(C.upstream('a:1 weight=3 max_fails=2 fail_timeout=10s'), { addr: 'a:1', weight: 3, backup: false, maxFails: 2, failTimeout: 10 });
	assert.equal(C.upstream('unix:/run/app.sock').addr, 'unix//run/app.sock');
	assert.equal(C.upstream('b:2 backup').backup, true);
});

t('사이트 주소: 이름 그대로, HTTP 만이면 http://, _ 는 :443·:80 과 직접 만든 http 이동', () => {
	assert.ok(lines(C.build(base)).includes('test.example.com, example.com {'));
	assert.ok(lines(C.build({ ...base, tls: 'none' })).includes('http://test.example.com, http://example.com {'));
	const any = C.build({ ...base, tls: 'files', domains: ['_', 'example.com'] });
	assert.match(any, /^http:\/\/ \{\n\tredir https:\/\/\{host\}\{uri\} permanent\n\}$/m);
	assert.match(any, /^:443 \{$/m);
	assert.doesNotMatch(C.build({ ...base, tls: 'files', domains: ['_'], redirectHttp: false }), /^http:\/\/ \{/m);
	assert.match(C.build({ ...base, tls: 'none', domains: ['_'] }), /^:80 \{$/m);
});

t('전역 옵션: 메일, 이동 끄기(auto_https disable_redirects), HTTP/2 끄기(protocols h1), 없으면 블록도 없음', () => {
	const le = C.build(base);
	assert.match(le, /^\{\n(\t#[^\n]*\n)?\temail admin@example\.com\n\}$/m);
	const off = C.build({ ...base, redirectHttp: false, http2: false, email: '' });
	assert.match(off, /^\tauto_https disable_redirects$/m);
	assert.match(off, /^\tservers \{\n\t\t# [^\n]+\n\t\tprotocols h1\n\t\}$/m);
	assert.doesNotMatch(off, /email/);
	assert.doesNotMatch(C.build({ ...base, tls: 'none' }), /^\{$/m, 'HTTP 만이면 전역 옵션 없음');
	assert.doesNotMatch(C.build({ ...base, tls: 'none', http2: false }), /protocols/);
});

t('사이트 블록: 인증서 파일, 업로드(MiB), 헤더(HSTS 는 HTTPS 일 때만), encode, 로그', () => {
	const c = C.build({ ...base, tls: 'files', hsts: true, certPath: '/c.pem', keyPath: '/k.pem' });
	const L = lines(c);
	assert.ok(L.includes('tls /c.pem /k.pem'));
	assert.ok(L.includes('max_size 20MiB'));
	assert.ok(L.includes('Strict-Transport-Security "max-age=31536000; includeSubDomains"'));
	for (const h of ['X-Content-Type-Options nosniff', 'X-Frame-Options SAMEORIGIN', 'Referrer-Policy strict-origin-when-cross-origin', '-Server', 'encode zstd gzip', 'output file /var/log/caddy/app.access.log']) assert.ok(L.includes(h), h);
	assert.doesNotMatch(C.build({ ...base, tls: 'none', hsts: true }), /Strict-Transport/);
	const bare = C.build({ ...base, tls: 'none', maxBodyMB: 0, securityHeaders: false, gzip: false, accessLog: false });
	assert.doesNotMatch(bare, /request_body|header \{|encode|log \{/);
});

t('하나면 reverse_proxy 에 X-Real-IP·dial 5s·response_header_timeout 만, 들여쓰기는 탭', () => {
	const c = C.build({ ...base, tls: 'none', readTimeoutS: 90, securityHeaders: false, gzip: false, accessLog: false, maxBodyMB: 0 });
	assert.match(c, /^\treverse_proxy backend:8080 \{$/m);
	assert.match(c, /^\t\theader_up X-Real-IP \{remote_host\}$/m);
	assert.match(c, /^\t\ttransport http \{\n\t\t\tdial_timeout 5s\n\t\t\t# [^\n]+\n\t\t\tresponse_header_timeout 90s\n\t\t\}$/m);
	assert.doesNotMatch(c, /lb_policy|health_uri/);
	assert.doesNotMatch(c, / {2}/, '공백 들여쓰기 없음 (caddy fmt 는 탭)');
});

t('여럿이면: weight → weighted_round_robin, least_conn, ip_hash → cookie, backup 하나 → first, 그 밖은 뺐다고 적음', () => {
	const w = C.build({ ...base, tls: 'none', upstreams: ['a:1 weight=3', 'b:2 max_fails=4 fail_timeout=7s'] });
	assert.ok(lines(w).includes('reverse_proxy a:1 b:2 {'));
	for (const l of ['lb_policy weighted_round_robin 3 1', 'lb_try_duration 5s', 'fail_duration 7s', 'max_fails 4', 'health_uri /actuator/health', 'health_interval 10s', 'health_timeout 3s']) assert.ok(lines(w).includes(l), l);
	assert.ok(lines(C.build({ ...base, upstreams: ['a:1', 'b:2'] })).includes('lb_policy round_robin'));
	assert.ok(lines(C.build({ ...base, upstreams: ['a:1', 'b:2'] })).includes('fail_duration 10s'));
	const lc = C.build({ ...base, upstreams: ['a:1 weight=2', 'b:2'], balance: 'least_conn' });
	assert.ok(lines(lc).includes('lb_policy least_conn'));
	assert.match(lc, /# Caddy 에 없는 nginx 매개변수라 뺐음: weight \(least_conn 은 가중치를 쓰지 않음\)/);
	assert.ok(lines(C.build({ ...base, upstreams: ['a:1', 'b:2'], balance: 'ip_hash', name: 'shop' })).includes('lb_policy cookie shop_route'));
	const fb = C.build({ ...base, upstreams: ['z:9 backup', 'a:1'] });
	assert.ok(lines(fb).includes('reverse_proxy a:1 z:9 {'), '예비 서버는 뒤로');
	assert.ok(lines(fb).includes('lb_policy first'));
	const two = C.build({ ...base, upstreams: ['a:1', 'b:2', 'z:9 backup'] });
	assert.match(two, /뺐음: backup \(Caddy 에는 예비 서버가 없어 z:9 도 똑같이 나눔\)/);
	assert.doesNotMatch(C.build({ ...base, upstreams: ['a:1', 'b:2'], healthPath: '' }), /health_uri/);
});

t('SPA: /api/* handle 안에 reverse_proxy, root·@assets·try_files, 정적 경로는 handle_path', () => {
	const c = C.build({ ...base, mode: 'spa', apiPrefix: 'v1', root: '/srv/dist/', staticPath: '/files', staticDir: '/data/files/' });
	const L = lines(c);
	for (const l of ['handle /v1/* {', 'reverse_proxy backend:8080 {', 'root * /srv/dist', 'handle @assets {', 'header Cache-Control "public, max-age=2592000, immutable"', 'try_files {path} /index.html', 'header Cache-Control no-cache', 'handle_path /files/* {', 'root * /data/files']) assert.ok(L.includes(l), l);
	assert.match(c, /^\t\treverse_proxy backend:8080 \{$/m);
	const proxyStatic = C.build({ ...base, staticPath: 'static' });
	assert.match(proxyStatic, /^\thandle_path \/static\/\* \{[\s\S]*^\thandle \{\n\t\treverse_proxy/m);
});

t('Spring 설정과 주의점', () => {
	assert.match(C.springConfig(base), /forward-headers-strategy: native/);
	assert.match(C.springConfig({ ...base, mode: 'spa' }), /컨트롤러 경로도 \/api\/ 로 시작/);
	const texts = (o) => C.checks(o).map((c) => c.text).join('\n');
	assert.match(texts(base), /처음 요청 전에 스스로 받습니다/);
	assert.match(texts(base), /UDP 443/);
	assert.match(texts({ ...base, domains: ['*.example.com', 'example.com'] }), /DNS 인증만/);
	assert.match(texts({ ...base, rateLimit: 10 }), /caddy-ratelimit/);
	assert.match(texts({ ...base, upstreams: ['a:1 weight=2', 'b:2'] }), /2\.7 이상/);
	assert.match(texts({ ...base, upstreams: ['a:1', 'b:2 backup'] }), /first 정책/);
	assert.match(texts({ ...base, upstreams: ['127.0.0.1:8080'] }), /host\.docker\.internal/);
	assert.match(texts({ ...base, tls: 'none' }), /평문/);
	assert.doesNotMatch(texts({ ...base, tls: 'none' }), /UDP 443/);
});
