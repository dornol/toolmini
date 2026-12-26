import { it } from 'vitest';
// traefik.ts 단위 시험 (실제 Traefik 으로 띄워 라우터 상태·요청을 보는 시험은 tests/docker/traefik.test.mjs)
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import * as T from '../../src/lib/traefik.ts';
const base = { ...T.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'] };
const file = { ...base, provider: 'file' };
const t = (name, fn) => it(name, fn);
const all = (o) => {
	const b = T.build(o);
	return { ...b, s: parse(b.static), d: parse(b.dynamic), c: parse(b.compose) };
};

t('검증: nginx 검증에 더해 메일·프론트엔드 주소·unix 소켓', () => {
	assert.deepEqual(T.validate(base), []);
	assert.match(T.validate({ ...base, tls: 'letsencrypt', email: 'nope' }).join(), /메일 주소/);
	assert.deepEqual(T.validate({ ...base, tls: 'letsencrypt', email: '' }), [], '메일은 비워도 됨');
	assert.match(T.validate({ ...base, mode: 'spa', frontUrl: 'frontend' }).join(), /프론트엔드 주소/);
	assert.match(T.validate({ ...base, upstreams: ['unix:/run/a.sock'] }).join(), /unix 소켓/);
	assert.throws(() => T.build({ ...base, domains: [] }), T.TraefikError);
});

t('rule: Host 를 || 로, 와일드카드는 한 단계 HostRegexp, _ 는 PathPrefix(/)', () => {
	assert.equal(T.hostRule(['a.com', 'www.a.com']), 'Host(`a.com`) || Host(`www.a.com`)');
	assert.equal(T.hostRule(['*.a.com']), 'HostRegexp(`^[^.]+\\.a\\.com$`)');
	assert.equal(T.hostRule(['_', 'a.com']), 'PathPrefix(`/`)');
	const d = all({ ...file, tls: 'none', domains: ['_'] }).d;
	assert.equal(d.http.routers.app.priority, 1, '모든 이름을 받는 라우터는 가장 낮게');
	assert.equal(all({ ...file, tls: 'none', domains: ['*.example.com'] }).d.http.routers.app.rule, 'HostRegexp(`^[^.]+\\.example\\.com$`)', 'yml 따옴표 안의 \\ 가 정규식 \\ 로 읽힘');
});

t('정적 설정: HTTPS 면 web → websecure 이동, Let\'s Encrypt 는 httpChallenge, readTimeout 은 60초 이상, 3.7 이상만 aliasHeadersStrategy', () => {
	const { s } = all({ ...base, tls: 'letsencrypt', readTimeoutS: 300 });
	assert.deepEqual(s.entryPoints.web.http.redirections.entryPoint, { to: 'websecure', scheme: 'https', permanent: true });
	assert.equal(s.entryPoints.websecure.address, ':443');
	assert.equal(s.entryPoints.websecure.transport.respondingTimeouts.readTimeout, '300s');
	assert.deepEqual(s.certificatesResolvers.le.acme, { email: 'admin@example.com', storage: '/letsencrypt/acme.json', httpChallenge: { entryPoint: 'web' } });
	assert.equal(s.global.aliasHeadersStrategy, 'delete');
	assert.deepEqual(s.providers.docker, { exposedByDefault: false, network: 'web' });
	const old = all({ ...file, tls: 'none', modern: false, readTimeoutS: 10, accessLog: false }).s;
	assert.equal(old.global.aliasHeadersStrategy, undefined);
	assert.equal(old.entryPoints.websecure, undefined);
	assert.equal(old.entryPoints.web.transport.respondingTimeouts.readTimeout, '60s', 'v3 기본보다 짧게 하지 않음');
	assert.equal(old.providers.docker, undefined);
	assert.equal(old.accessLog, undefined);
	assert.equal(all({ ...base, tls: 'files', redirectHttp: false }).s.entryPoints.web.http, undefined);
});

t('미들웨어: 헤더·HSTS·buffering(413)·rateLimit(429)·compress, 끄면 빠짐', () => {
	const { d } = all({ ...file, tls: 'files', hsts: true, maxBodyMB: 2, rateLimit: 7 });
	assert.deepEqual(d.http.routers.app.middlewares, ['app-headers', 'app-body', 'app-ratelimit', 'app-compress']);
	assert.deepEqual(d.http.middlewares['app-headers'].headers, { stsSeconds: 31536000, stsIncludeSubdomains: true, contentTypeNosniff: true, customFrameOptionsValue: 'SAMEORIGIN', referrerPolicy: 'strict-origin-when-cross-origin' });
	assert.deepEqual(d.http.middlewares['app-body'], { buffering: { maxRequestBodyBytes: 2097152 } });
	assert.deepEqual(d.http.middlewares['app-ratelimit'], { rateLimit: { average: 7, burst: 14 } });
	assert.deepEqual(d.http.middlewares['app-compress'], { compress: {} });
	const none = all({ ...file, tls: 'none', hsts: true, securityHeaders: false, gzip: false, maxBodyMB: 0 }).d;
	assert.equal(none.http.middlewares, undefined, 'HSTS 는 https 일 때만');
	assert.equal(none.http.routers.app.middlewares, undefined);
});

t('서비스: weight 는 그대로, least_conn → p2c(3.7 이상만), backup → failover + healthCheck, 없는 매개변수는 뺌', () => {
	const { d } = all({ ...file, tls: 'none', upstreams: ['a:1 weight=3', 'b:2 max_fails=2', 'c:3 backup'], balance: 'least_conn', healthPath: '/health' });
	assert.deepEqual(d.http.services.app, { failover: { service: 'app-main', fallback: 'app-backup' } });
	assert.equal(d.http.services['app-main'].loadBalancer.strategy, 'p2c');
	assert.deepEqual(d.http.services['app-main'].loadBalancer.servers, [{ url: 'http://a:1', weight: 3 }, { url: 'http://b:2' }]);
	assert.deepEqual(d.http.services['app-main'].loadBalancer.healthCheck, { path: '/health', interval: '10s', timeout: '3s' });
	assert.deepEqual(d.http.services['app-backup'].loadBalancer.servers, [{ url: 'http://c:3' }]);
	assert.equal(d.http.services['app-main'].loadBalancer.serversTransport, 'app-transport');
	assert.ok(T.checks({ ...file, upstreams: ['a:1 max_fails=2', 'b:2'] }).some((c) => /뺐음: max_fails=2/.test(c.text)));
	const old = all({ ...file, tls: 'none', upstreams: ['a:1', 'b:2'], balance: 'least_conn', modern: false }).d;
	assert.equal(old.http.services.app.loadBalancer.strategy, undefined, '3.3 이하는 모르는 필드라 라우터가 404');
	assert.ok(T.checks({ ...file, upstreams: ['a:1', 'b:2'], balance: 'least_conn', modern: false }).some((c) => c.level === 'warning' && /p2c 는 3\.4 이상/.test(c.text)));
	const one = all({ ...file, tls: 'none' }).d;
	assert.equal(one.http.services.app.loadBalancer.healthCheck, undefined, '하나면 healthCheck 없음');
});

t('sticky 쿠키 (https 면 Secure), serversTransport 타임아웃, TLS 파일·최소 1.2·HTTP/2 끄기', () => {
	const { d } = all({ ...file, tls: 'files', upstreams: ['a:1', 'b:2'], balance: 'ip_hash', readTimeoutS: 90, http2: false });
	assert.deepEqual(d.http.services.app.loadBalancer.sticky, { cookie: { name: 'app_route', httpOnly: true, secure: true } });
	assert.deepEqual(d.http.serversTransports['app-transport'], { forwardingTimeouts: { dialTimeout: '5s', responseHeaderTimeout: '90s' } });
	assert.deepEqual(d.tls.certificates, [{ certFile: '/certs/fullchain.pem', keyFile: '/certs/privkey.pem' }]);
	assert.deepEqual(d.tls.options.default, { minVersion: 'VersionTLS12', alpnProtocols: ['http/1.1'] });
	assert.deepEqual(d.http.routers.app.tls, {});
	assert.deepEqual(all({ ...file, tls: 'letsencrypt' }).d.http.routers.app.tls, { certResolver: 'le' });
	assert.equal(all({ ...file, tls: 'none' }).d.tls, undefined);
});

t('SPA: /api 라우터는 백엔드, 나머지는 프론트엔드 서비스 (규칙이 길어 /api 가 먼저)', () => {
	const { d } = all({ ...file, tls: 'none', mode: 'spa', apiPrefix: 'v1', frontUrl: 'web:3000' });
	assert.equal(d.http.routers['app-api'].rule, '(Host(`test.example.com`) || Host(`example.com`)) && PathPrefix(`/v1/`)');
	assert.equal(d.http.routers['app-api'].service, 'app');
	assert.equal(d.http.routers['app-front'].service, 'app-front');
	assert.deepEqual(d.http.services['app-front'].loadBalancer.servers, [{ url: 'http://web:3000' }]);
	assert.equal(all({ ...file, tls: 'none', mode: 'spa', domains: ['_'] }).d.http.routers['app-api'].rule, 'PathPrefix(`/api/`)');
});

t('Docker 라벨: 라우터·미들웨어·서비스 라벨, 포트는 첫 주소에서, serversTransport 는 @file, SPA 는 frontend 컨테이너', () => {
	const { c, d } = all({ ...base, name: 'Shop API', tls: 'letsencrypt', upstreams: ['shop:9000'], rateLimit: 3, balance: 'ip_hash' });
	const L = c.services.shop_api.labels;
	for (const l of ['traefik.enable=true', 'traefik.http.routers.shop_api.rule=Host(`test.example.com`) || Host(`example.com`)', 'traefik.http.routers.shop_api.entrypoints=websecure', 'traefik.http.routers.shop_api.tls.certresolver=le', 'traefik.http.middlewares.shop_api-ratelimit.rateLimit.average=3', 'traefik.http.middlewares.shop_api-compress.compress=true', 'traefik.http.services.shop_api.loadbalancer.server.port=9000', 'traefik.http.services.shop_api.loadbalancer.serverstransport=shop_api-transport@file', 'traefik.http.services.shop_api.loadbalancer.sticky.cookie.secure=true'])
		assert.ok(L.includes(l), l);
	assert.equal(d.http.routers, undefined, '라벨 방식의 동적 파일에는 라우터가 없음');
	assert.ok(d.http.serversTransports['shop_api-transport']);
	assert.ok(c.services.traefik.volumes.includes('/var/run/docker.sock:/var/run/docker.sock:ro'));
	assert.ok(c.services.traefik.volumes.includes('./letsencrypt:/letsencrypt'));
	assert.deepEqual(c.services.traefik.ports, ['80:80', '443:443']);
	assert.equal(c.networks.web.name, 'web');
	const spa = all({ ...base, tls: 'none', mode: 'spa', frontUrl: 'frontend:8081' }).c;
	assert.ok(spa.services.app.labels.includes('traefik.http.routers.app-api.rule=(Host(`test.example.com`) || Host(`example.com`)) && PathPrefix(`/api/`)'));
	assert.ok(spa.services.frontend.labels.includes('traefik.http.routers.app-front.service=app-front'));
	assert.ok(spa.services.frontend.labels.includes('traefik.http.services.app-front.loadbalancer.server.port=8081'));
	assert.ok(!spa.services.app.labels.some((l) => l.includes('app-front')), '프론트 라벨은 frontend 컨테이너에만');
	const f = all({ ...file, tls: 'files' }).c;
	assert.equal(f.services.app, undefined, '파일 방식 compose 에는 Traefik 만');
	assert.ok(f.services.traefik.volumes.includes('./certs:/certs:ro'));
	assert.ok(!f.services.traefik.volumes.some((v) => v.includes('docker.sock')));
	assert.equal(all({ ...base, modern: false }).c.services.traefik.image, 'traefik:v3.6');
});

t('Spring 설정과 주의점', () => {
	const s = T.springConfig({ ...base, maxBodyMB: 50, mode: 'spa', apiPrefix: 'api' });
	assert.match(s, /forward-headers-strategy: native/);
	assert.match(s, /max-request-size: 50MB/);
	assert.match(s, /Traefik 이 \/api\/ 를 그대로/);
	const c = (o) => T.checks({ ...base, ...o }).map((x) => x.text).join('\n');
	assert.match(c({ tls: 'letsencrypt' }), /chmod 600/);
	assert.match(c({ upstreams: ['a:1', 'b:2'] }), /--scale/);
	assert.match(c({ upstreams: ['a:1 backup'] }), /weight·backup 을 쓸 수 없습니다/);
	assert.match(c({ provider: 'file', upstreams: ['a:1', 'b:2'] }), /\/actuator\/health 로 10초마다/);
	assert.match(c({ staticPath: '/static/' }), /파일을 직접 주지 못해/);
	assert.match(c({ modern: false }), /aliasHeadersStrategy/);
	assert.doesNotMatch(c({}), /aliasHeadersStrategy/);
});
