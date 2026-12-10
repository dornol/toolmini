import { it } from 'vitest';
// nginx.ts 단위 시험 (실제 nginx 로 띄워 보는 시험은 tests/docker/nginx.test.mjs)
import assert from 'node:assert/strict';
import * as N from '../../src/lib/nginx.ts';
const base = { ...N.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'] };
const t = (name, fn) => it(name, fn);

t('검증: 잘못된 도메인·주소·경로는 오류', () => {
	assert.deepEqual(N.validate(base), []);
	assert.match(N.validate({ ...base, domains: [] }).join(), /도메인을 하나 이상/);
	assert.match(N.validate({ ...base, domains: ['bad domain!'] }).join(), /도메인 형식/);
	assert.match(N.validate({ ...base, upstreams: ['localhost'] }).join(), /host:port/);
	assert.deepEqual(N.validate({ ...base, upstreams: ['unix:/run/app.sock', '[::1]:8080', 'a:1 weight=2 max_fails=3 fail_timeout=10s', 'b:2 backup'] }), []);
	assert.match(N.validate({ ...base, tls: 'letsencrypt', domains: ['_'] }).join(), /Let's Encrypt/);
	assert.throws(() => N.build({ ...base, upstreams: [] }), N.NginxError);
});

t('Spring 설정·주의점', () => {
	const s = N.springConfig({ ...base, maxBodyMB: 50, mode: 'spa', apiPrefix: 'api' });
	assert.match(s, /forward-headers-strategy: native/);
	assert.match(s, /max-request-size: 50MB/);
	assert.match(s, /\/api\//);
	assert.ok(N.checks({ ...base, tls: 'none' }).some((c) => c.level === 'warning'));
	assert.ok(N.checks({ ...base, upstreams: ['a:1', 'b:2'] }).some((c) => /Spring Session/.test(c.text)));
	assert.ok(N.checks({ ...base, tls: 'letsencrypt' }).some((c) => /certbot certonly --webroot -w \/var\/www\/certbot -d test\.example\.com -d example\.com/.test(c.text)));
});

