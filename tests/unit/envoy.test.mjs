import { it } from 'vitest';
// envoy.ts 단위 시험 (실제 Envoy 로 --mode validate·요청을 보내는 시험은 tests/docker/envoy.test.mjs)
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import * as E from '../../src/lib/envoy.ts';
const base = { ...E.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'] };
const t = (name, fn) => it(name, fn);
const load = (o) => parse(E.build(o));
const listener = (y, name) => y.static_resources.listeners.find((l) => l.name === name);
const hcm = (l) => l.filter_chains[0].filters[0].typed_config;
const vhost = (l) => hcm(l).route_config.virtual_hosts[0];
const cluster = (y, name) => y.static_resources.clusters.find((c) => c.name === name);

t('검증: nginx 와 같은 규칙에 SPA 프론트엔드 주소·헬스체크 경로, 잘못되면 EnvoyError', () => {
	assert.deepEqual(E.validate(base), []);
	assert.match(E.validate({ ...base, mode: 'spa', frontUrl: 'nope' }).join(), /host:port/);
	assert.match(E.validate({ ...base, healthPath: 'x' }).join(), /\/ 로 시작/);
	assert.throws(() => E.build({ ...base, upstreams: [] }), E.EnvoyError);
});

t('끝점 한 줄: weight·backup·max_fails·fail_timeout(1m → 60초), unix 소켓은 pipe, IPv6', () => {
	assert.deepEqual(E.endpoint('a:1 weight=3 max_fails=2 fail_timeout=1m'), { addr: { host: 'a', port: 1 }, weight: 3, backup: false, maxFails: 2, failTimeoutS: 60, dropped: [] });
	assert.equal(E.endpoint('b:2 backup').backup, true);
	assert.deepEqual(E.endpoint('unix:/run/app.sock').addr, { pipe: '/run/app.sock' });
	assert.deepEqual(E.endpoint('[::1]:8080').addr, { host: '::1', port: 8080 });
});

t('YAML 쓰개: 주석·따옴표가 필요한 글자(@type·0.0.0.0·%…%·참거짓 같은 낱말)·빈 배열, yaml 로 다시 읽으면 같다', () => {
	const v = { a: { ...E.c('설명\n두 줄'), '@type': 'x', ip: '0.0.0.0', fmt: '%REQ(:AUTHORITY)%', word: 'yes', n: 3, b: true, list: [{ ...E.c('항목 설명'), k: 1 }, 'p/q'], empty: [] } };
	const y = E.toYaml(v);
	assert.match(y, /^ {2}# 설명\n {2}# 두 줄$/m);
	assert.match(y, /^ {2}- # 항목 설명\n {4}k: 1$/m);
	assert.deepEqual(parse(y), { a: { '@type': 'x', ip: '0.0.0.0', fmt: '%REQ(:AUTHORITY)%', word: 'yes', n: 3, b: true, list: [{ k: 1 }, 'p/q'], empty: [] } });
});

t('기본(Let’s Encrypt): :80 은 인증 경로만 certbot 으로 넘기고 나머지는 301, :443 은 TLS 1.2+·h2·인증서 경로, X-Forwarded 덮어쓰기', () => {
	const y = load(base);
	const http = listener(y, 'http');
	assert.equal(http.address.socket_address.port_value, 80);
	assert.deepEqual(
		vhost(http).routes.map((r) => r.route?.cluster ?? r.redirect),
		['acme_challenge', { https_redirect: true, response_code: 'MOVED_PERMANENTLY' }]
	);
	assert.deepEqual(vhost(http).domains, ['test.example.com', 'example.com']);
	const https = listener(y, 'https');
	const tls = https.filter_chains[0].transport_socket.typed_config.common_tls_context;
	assert.deepEqual(tls.tls_params, { tls_minimum_protocol_version: 'TLSv1_2' });
	assert.deepEqual(tls.alpn_protocols, ['h2', 'http/1.1']);
	assert.deepEqual(tls.tls_certificates[0], { certificate_chain: { filename: '/etc/letsencrypt/live/test.example.com/fullchain.pem' }, private_key: { filename: '/etc/letsencrypt/live/test.example.com/privkey.pem' } });
	const h = hcm(https);
	assert.equal(h.use_remote_address, true);
	assert.equal(h.strip_any_host_port, true);
	assert.equal(h.server_header_transformation, 'PASS_THROUGH');
	assert.deepEqual(h.http_filters.map((f) => f.name), ['envoy.filters.http.buffer', 'envoy.filters.http.compressor', 'envoy.filters.http.router']);
	assert.equal(h.http_filters[0].typed_config.max_request_bytes, 20 * 1024 * 1024);
	assert.deepEqual(h.upgrade_configs, [{ upgrade_type: 'websocket', filters: [h.http_filters[2]] }], 'WebSocket 은 router 만 (buffer 가 기다리지 않게)');
	assert.equal(h.http_filters[2].typed_config.suppress_envoy_headers, true);
	const vh = vhost(https);
	assert.deepEqual(
		vh.request_headers_to_add.map((x) => [x.header.key, x.header.value, x.append_action]),
		[
			['x-forwarded-for', '%DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT%', 'OVERWRITE_IF_EXISTS_OR_ADD'],
			['x-forwarded-host', '%REQ(:AUTHORITY)%', 'OVERWRITE_IF_EXISTS_OR_ADD'],
			['x-real-ip', '%DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT%', 'OVERWRITE_IF_EXISTS_OR_ADD']
		]
	);
	assert.deepEqual(vh.request_headers_to_remove, ['x-envoy-external-address']);
	assert.deepEqual(vh.response_headers_to_add.map((x) => x.header.key), ['x-content-type-options', 'x-frame-options', 'referrer-policy']);
	assert.deepEqual(vh.routes.at(-1), { match: { prefix: '/' }, route: { cluster: 'app_backend', timeout: '60s' } });
	assert.deepEqual(
		y.static_resources.clusters.map((c) => c.name),
		['app_backend', 'acme_challenge']
	);
	assert.match(E.build(base), /^# 넣을 곳: \/etc\/envoy\/envoy\.yaml/m);
});

t('HSTS 는 https 에만, HTTP/2 끔, 이동 끔이면 :80 도 같은 경로, HTTPS 없음이면 :80 하나', () => {
	const y = load({ ...base, tls: 'files', certPath: '/c.pem', keyPath: '/k.pem', hsts: true, http2: false, redirectHttp: false });
	assert.equal(vhost(listener(y, 'https')).response_headers_to_add[0].header.key, 'strict-transport-security');
	assert.ok(!vhost(listener(y, 'http')).response_headers_to_add.some((x) => x.header.key === 'strict-transport-security'));
	assert.deepEqual(listener(y, 'https').filter_chains[0].transport_socket.typed_config.common_tls_context.alpn_protocols, ['http/1.1']);
	assert.deepEqual(vhost(listener(y, 'http')).routes, [{ match: { prefix: '/' }, route: { cluster: 'app_backend', timeout: '60s' } }]);
	assert.equal(listener(y, 'https').filter_chains[0].transport_socket.typed_config.common_tls_context.tls_certificates[0].certificate_chain.filename, '/c.pem');
	const plain = load({ ...base, tls: 'none', domains: ['_'], gzip: false, maxBodyMB: 0, securityHeaders: false, accessLog: false });
	assert.deepEqual(plain.static_resources.listeners.map((l) => l.name), ['http']);
	const h = hcm(listener(plain, 'http'));
	assert.deepEqual(h.route_config.virtual_hosts[0].domains, ['*'], '_ 는 모든 Host');
	assert.deepEqual(h.http_filters.map((f) => f.name), ['envoy.filters.http.router']);
	assert.equal(h.access_log, undefined);
	assert.equal(h.server_header_transformation, undefined);
	assert.equal(h.route_config.virtual_hosts[0].response_headers_to_add, undefined);
});

t('SPA: API 경로는 백엔드, 나머지는 프론트엔드 클러스터', () => {
	const y = load({ ...base, tls: 'none', mode: 'spa', apiPrefix: 'api', frontUrl: 'front:3000' });
	assert.deepEqual(
		vhost(listener(y, 'http')).routes.map((r) => [r.match.prefix, r.route.cluster]),
		[
			['/api/', 'app_backend'],
			['/', 'app_front']
		]
	);
	assert.deepEqual(cluster(y, 'app_front').load_assignment.endpoints[0].lb_endpoints[0].endpoint.address, { socket_address: { address: 'front', port_value: 3000 } });
	assert.equal(cluster(y, 'app_front').type, 'STRICT_DNS');
	assert.match(E.springConfig({ ...base, mode: 'spa', apiPrefix: 'api' }), /컨트롤러 경로도 \/api\/ 로 시작/);
});

t('여러 백엔드: weight·backup(priority 1)·LEAST_REQUEST·헬스체크·이상 감지·다시 시도, IP 만이면 STATIC, 쿠키 고정은 RING_HASH', () => {
	const y = load({ ...base, tls: 'none', upstreams: ['10.0.0.1:8080 weight=3 max_fails=2 fail_timeout=20s', '10.0.0.2:8080', 'unix:/run/b.sock backup'], balance: 'least_conn' });
	const c = cluster(y, 'app_backend');
	assert.equal(c.type, 'STATIC');
	assert.equal(c.lb_policy, 'LEAST_REQUEST');
	assert.deepEqual(
		c.load_assignment.endpoints.map((g) => [g.priority ?? 0, g.lb_endpoints.map((e) => [e.endpoint.address.socket_address?.address ?? e.endpoint.address.pipe.path, e.load_balancing_weight ?? 1])]),
		[
			[0, [['10.0.0.1', 3], ['10.0.0.2', 1]]],
			[1, [['/run/b.sock', 1]]]
		]
	);
	assert.deepEqual(c.health_checks, [{ timeout: '3s', interval: '10s', unhealthy_threshold: 2, healthy_threshold: 1, http_health_check: { path: '/actuator/health' } }]);
	assert.equal(c.outlier_detection.consecutive_gateway_failure, 2);
	assert.equal(c.outlier_detection.base_ejection_time, '20s');
	assert.deepEqual(vhost(listener(y, 'http')).routes[0].route.retry_policy, { retry_on: 'connect-failure,reset-before-request', num_retries: 2 });
	const noHealth = cluster(load({ ...base, upstreams: ['a:1', 'b:2'], healthPath: '' }), 'app_backend');
	assert.equal(noHealth.health_checks, undefined);
	assert.equal(noHealth.outlier_detection.consecutive_gateway_failure, 3);
	const st = load({ ...base, name: '내 앱 v2!', upstreams: ['a:1', 'b:2'], balance: 'ip_hash' });
	assert.equal(cluster(st, 'v2_backend').lb_policy, 'RING_HASH');
	assert.deepEqual(vhost(listener(st, 'https')).routes.at(-1).route.hash_policy, [{ cookie: { name: 'v2_route', ttl: '0s', path: '/', attributes: [{ name: 'HttpOnly' }, { name: 'Secure' }] } }]);
	const one = load(base);
	assert.equal(cluster(one, 'app_backend').lb_policy, undefined, '하나면 기본 ROUND_ROBIN');
	assert.equal(cluster(one, 'app_backend').outlier_detection, undefined);
	assert.equal(vhost(listener(one, 'https')).routes.at(-1).route.retry_policy, undefined);
});

t('안내: certbot 명령·인증서 다시 읽기·업로드 메모리·WebSocket idle·Docker 127.0.0.1·실행 명령', () => {
	const txt = (o) => E.checks(o).map((c) => c.text).join('\n');
	assert.match(txt(base), /certbot certonly --standalone --http-01-port 8888 -d test\.example\.com -d example\.com --deploy-hook 'docker restart envoy'/);
	assert.match(txt({ ...base, tls: 'files' }), /docker restart envoy/);
	assert.match(txt(base), /20MB 를 넘으면 413 입니다 \(chunked 포함\)/);
	assert.match(txt(base), /5분 동안/);
	assert.match(txt({ ...base, upstreams: ['127.0.0.1:8080'] }), /--network host/);
	assert.match(txt({ ...base, tls: 'none' }), /HTTPS 없이/);
	assert.match(E.runCommand(base), /-e ENVOY_UID=0 --network host[\s\S]*-v \/etc\/letsencrypt:\/etc\/letsencrypt:ro[\s\S]*envoyproxy\/envoy:v1\.39-latest/);
	assert.match(E.springConfig(base), /forward-headers-strategy: native/);
	assert.match(E.springConfig(base), /max-request-size: 20MB/);
});
