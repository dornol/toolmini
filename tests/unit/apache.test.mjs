import { it } from 'vitest';
// apache.ts 단위 시험 (실제 httpd 로 configtest·요청을 보내는 시험은 tests/docker/apache.test.mjs)
import assert from 'node:assert/strict';
import * as A from '../../src/lib/apache.ts';
const base = { ...A.DEFAULTS, domains: ['test.example.com', 'example.com'], upstreams: ['backend:8080'] };
const t = (name, fn) => it(name, fn);
const lines = (s) => s.split('\n').map((l) => l.trim());

t('검증은 nginx 와 같고, 잘못되면 ApacheError', () => {
	assert.deepEqual(A.validate(base), []);
	assert.match(A.validate({ ...base, upstreams: ['localhost'] }).join(), /host:port/);
	assert.throws(() => A.build({ ...base, domains: [] }), A.ApacheError);
});

t('BalancerMember: weight→loadfactor(1~100), backup→status=+H, fail_timeout→retry, 없는 것은 뺌, unix 소켓', () => {
	assert.deepEqual(A.member('a:1 weight=3 max_fails=2 fail_timeout=10s'), { url: 'http://a:1', params: ['loadfactor=3', 'retry=10'], dropped: ['max_fails=2'] });
	assert.deepEqual(A.member('b:2 backup weight=500').params, ['status=+H', 'loadfactor=100']);
	assert.equal(A.member('unix:/run/app.sock').url, 'unix:/run/app.sock|http://localhost');
	assert.equal(A.member('[::1]:8080', 'ws').url, 'ws://[::1]:8080');
	const conf = A.build({ ...base, tls: 'none', upstreams: ['a:1 max_fails=3', 'b:2'] });
	assert.match(conf, /# Apache 에 없는 nginx 매개변수라 뺐음: max_fails=3/);
	const one = A.build({ ...base, tls: 'none', upstreams: ['unix:/run/app.sock'] });
	assert.ok(lines(one).includes('ProxyPass / unix:/run/app.sock|http://localhost/ connectiontimeout=5 timeout=60'), one);
});

t('하나면 ProxyPass 에 주소를 바로, 여럿이면 balancer (least_conn → bybusyness, ip_hash → ROUTEID 쿠키)', () => {
	const one = lines(A.build({ ...base, tls: 'none' }));
	assert.ok(one.includes('ProxyPass / http://backend:8080/ connectiontimeout=5 timeout=60'));
	assert.ok(one.includes('ProxyPassReverse / http://backend:8080/'));
	assert.ok(!one.some((l) => l.startsWith('<Proxy')));
	const lc = lines(A.build({ ...base, tls: 'none', upstreams: ['a:1', 'b:2'], balance: 'least_conn' }));
	assert.ok(lc.includes('ProxySet lbmethod=bybusyness'));
	assert.ok(lc.includes('ProxyPass / balancer://app_backend/'));
	const st = A.build({ ...base, tls: 'none', upstreams: ['a:1', 'b:2'], balance: 'ip_hash' });
	assert.match(st, /BalancerMember http:\/\/a:1 connectiontimeout=5 timeout=60 route=s1/);
	assert.match(st, /ProxySet lbmethod=byrequests stickysession=ROUTEID/);
	assert.match(st, /Header add Set-Cookie "ROUTEID=\.%\{BALANCER_WORKER_ROUTE\}e; path=\/; HttpOnly" env=BALANCER_ROUTE_CHANGED/);
});

t('모듈: 쓰는 기능만, least_conn 이어도 lbmethod_byrequests (없으면 뜨다가 죽음)', () => {
	assert.deepEqual(A.modules({ ...base, tls: 'none', gzip: false, maxBodyMB: 0 }), ['proxy', 'proxy_http', 'headers']);
	const m = A.modules({ ...base, upstreams: ['a:1', 'b:2'], balance: 'least_conn', websocket: true, modernWs: false });
	for (const x of ['proxy_balancer', 'slotmem_shm', 'lbmethod_byrequests', 'lbmethod_bybusyness', 'ssl', 'socache_shmcb', 'http2', 'proxy_wstunnel', 'rewrite', 'deflate']) assert.ok(m.includes(x), x);
	assert.ok(!A.modules({ ...base, websocket: true }).includes('proxy_wstunnel'), '2.4.47+ 는 mod_proxy_http 가 업그레이드');
});

t('배치: Debian 은 a2enmod·a2ensite·${APACHE_LOG_DIR}, RHEL 은 conf.d·mod_ssl, Docker 는 LoadModule·Include·Listen 443', () => {
	const deb = A.build({ ...base, name: 'shop api', layout: 'debian' });
	assert.match(deb, /^# 넣을 곳: \/etc\/apache2\/sites-available\/shop_api\.conf$/m);
	assert.match(deb, /^#\s+sudo a2enmod proxy proxy_http headers ssl socache_shmcb http2 rewrite deflate filter$/m);
	assert.match(deb, /^#\s+sudo a2ensite shop_api$/m);
	assert.match(deb, /ErrorLog \$\{APACHE_LOG_DIR\}\/shop_api\.error\.log/);
	const rh = A.build({ ...base, layout: 'rhel' });
	assert.match(rh, /\/etc\/httpd\/conf\.d\/app\.conf/);
	assert.match(rh, /dnf install mod_ssl/);
	assert.match(rh, /ErrorLog logs\/app\.error\.log/);
	assert.doesNotMatch(A.build({ ...base, layout: 'rhel', tls: 'none' }), /mod_ssl/);
	const dk = A.build({ ...base, layout: 'docker' });
	assert.match(dk, /mod_proxy\.so mod_proxy_http\.so/);
	assert.match(dk, /Include conf\/extra\/app\.conf/);
	assert.match(dk, /#   Listen 443/);
});

t('HTTPS: 80 은 301 (Let\'s Encrypt 면 acme-challenge 만 빼고), 443 에 SSL·HTTP/2·HSTS, TLS 1.2 이상', () => {
	const le = A.build({ ...base, tls: 'letsencrypt', hsts: true });
	const ls = lines(le);
	assert.ok(ls.includes('<VirtualHost *:80>') && ls.includes('<VirtualHost *:443>'));
	assert.ok(ls.includes('RewriteCond %{REQUEST_URI} !^/\\.well-known/acme-challenge/'));
	assert.ok(ls.includes('RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]'));
	assert.ok(ls.includes('Alias /.well-known/acme-challenge/ /var/www/certbot/.well-known/acme-challenge/'));
	assert.ok(ls.includes('SSLCertificateFile    /etc/letsencrypt/live/test.example.com/fullchain.pem'));
	assert.ok(ls.includes('Protocols h2 http/1.1'));
	assert.ok(ls.includes('SSLProtocol -all +TLSv1.2 +TLSv1.3'));
	assert.ok(ls.includes('Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"'));
	assert.ok(ls.includes('RequestHeader set X-Forwarded-Proto "https"'));
	const files = lines(A.build({ ...base, tls: 'files', redirectHttp: false, http2: false }));
	assert.ok(!files.includes('<VirtualHost *:80>'));
	assert.ok(!files.includes('Protocols h2 http/1.1'));
	assert.ok(files.includes('SSLCertificateFile    /etc/ssl/certs/fullchain.pem'));
	const plain = lines(A.build({ ...base, tls: 'none' }));
	assert.ok(plain.includes('RequestHeader set X-Forwarded-Proto "http"') && plain.includes('RequestHeader set X-Forwarded-Port "80"'));
});

t('도메인: 첫 실제 이름이 ServerName, 나머지·와일드카드는 ServerAlias, _ 는 첫 VirtualHost 안내', () => {
	const c = lines(A.build({ ...base, tls: 'none', domains: ['*.example.com', 'example.com', '_', 'www.example.com'], layout: 'debian' }));
	assert.ok(c.includes('ServerName example.com'));
	assert.ok(c.includes('ServerAlias *.example.com www.example.com'));
	assert.ok(c.some((l) => /첫 VirtualHost 여야 한다 \(000-default/.test(l)));
	const only = lines(A.build({ ...base, tls: 'none', domains: ['_'] }));
	assert.ok(!only.some((l) => l.startsWith('ServerName')));
});

t('업로드 크기: LimitRequestBody 와 프록시용 Content-Length 413 규칙, 0 이면 둘 다 없음', () => {
	const c = lines(A.build({ ...base, tls: 'none', maxBodyMB: 2 }));
	assert.ok(c.includes('LimitRequestBody 2097152'));
	assert.ok(c.includes('RewriteCond expr "%{HTTP:Content-Length} -gt 2097152"'));
	assert.ok(c.includes('RewriteRule ^ - [R=413,L]'));
	assert.equal(c.filter((l) => l === 'RewriteEngine On').length, 1);
	const z = A.build({ ...base, tls: 'none', maxBodyMB: 0 });
	assert.doesNotMatch(z, /LimitRequestBody|R=413/);
	// 옛 WebSocket 규칙과 같이 있어도 RewriteEngine 은 VirtualHost 마다 한 번
	const both = A.build({ ...base, tls: 'none', websocket: true, modernWs: false });
	assert.equal(lines(both).filter((l) => l === 'RewriteEngine On').length, 1);
});

t('WebSocket: 2.4.47+ 는 upgrade=websocket (경로만·모든 경로, balancer 면 BalancerMember 에), 이전은 ws:// RewriteRule [P]', () => {
	const path = lines(A.build({ ...base, tls: 'none', websocket: true, websocketPath: 'ws' }));
	assert.ok(path.includes('ProxyPass /ws/ http://backend:8080/ws/ connectiontimeout=5 timeout=3600 upgrade=websocket'));
	assert.ok(path.indexOf('ProxyPass /ws/ http://backend:8080/ws/ connectiontimeout=5 timeout=3600 upgrade=websocket') < path.indexOf('ProxyPass / http://backend:8080/ connectiontimeout=5 timeout=60'), '긴 경로가 먼저');
	const all = lines(A.build({ ...base, tls: 'none', websocket: true, websocketPath: '' }));
	assert.ok(all.includes('ProxyPass / http://backend:8080/ connectiontimeout=5 timeout=3600 upgrade=websocket'));
	const bal = A.build({ ...base, tls: 'none', websocket: true, websocketPath: '/ws/', upstreams: ['a:1', 'b:2'] });
	assert.match(bal, /<Proxy balancer:\/\/app_ws>\n {4}BalancerMember http:\/\/a:1 connectiontimeout=5 timeout=3600 upgrade=websocket/);
	assert.match(bal, /ProxyPass \/ws\/ balancer:\/\/app_ws\/ws\/\n/);
	assert.doesNotMatch(bal, /ProxyPass .*balancer:.* upgrade=/, 'balancer 매개변수로는 못 씀 (AH00526)');
	const old = lines(A.build({ ...base, tls: 'none', websocket: true, modernWs: false }));
	assert.ok(old.includes('RewriteCond %{HTTP:Upgrade} =websocket [NC]'));
	assert.ok(old.includes('RewriteRule ^/ws/(.*) ws://backend:8080/ws/$1 [P,L]'));
	const oldSpa = lines(A.build({ ...base, tls: 'none', websocket: true, modernWs: false, websocketPath: '', mode: 'spa', upstreams: ['a:1', 'b:2'] }));
	assert.ok(oldSpa.includes('RewriteRule ^/api/(.*) balancer://app_ws/api/$1 [P,L]'), '경로를 비우면 SPA 는 API 경로만');
	assert.ok(oldSpa.includes('BalancerMember ws://a:1 connectiontimeout=5 timeout=3600'));
});

t('SPA: /api 만 프록시, FallbackResource, 해시 파일은 캐시하고 없으면 404, index.html no-cache', () => {
	const c = lines(A.build({ ...base, tls: 'none', mode: 'spa', apiPrefix: 'v1', root: '/srv/html/' }));
	assert.ok(c.includes('ProxyPass /v1/ http://backend:8080/v1/ connectiontimeout=5 timeout=60'));
	assert.ok(c.includes('DocumentRoot /srv/html'));
	assert.ok(c.includes('FallbackResource /index.html'));
	assert.ok(c.includes('FallbackResource disabled'));
	assert.ok(c.includes('Header set Cache-Control "no-cache"'));
	assert.ok(!c.includes('ProxyPass / http://backend:8080/ connectiontimeout=5 timeout=60'));
	const s = lines(A.build({ ...base, tls: 'none', staticPath: 'static', staticDir: '/var/www/s' }));
	assert.ok(s.indexOf('ProxyPass /static/ !') < s.findIndex((l) => l.startsWith('ProxyPass / ')), '제외(!)가 먼저');
	assert.ok(s.includes('Alias /static/ /var/www/s/'));
});

t('보안 헤더·gzip·로그는 끄면 빠지고, 버전 숨김은 VirtualHost 밖', () => {
	const on = A.build({ ...base, tls: 'none' });
	assert.ok(on.indexOf('ServerTokens Prod') < on.indexOf('<VirtualHost'));
	assert.match(on, /Header always set X-Frame-Options SAMEORIGIN/);
	assert.match(on, /AddOutputFilterByType DEFLATE/);
	const off = A.build({ ...base, tls: 'none', securityHeaders: false, gzip: false, accessLog: false });
	assert.doesNotMatch(off, /ServerTokens|X-Frame-Options|DEFLATE|ErrorLog|CustomLog/);
});

t('Spring 설정과 주의점', () => {
	const s = A.springConfig({ ...base, maxBodyMB: 50, mode: 'spa', apiPrefix: 'api' });
	assert.match(s, /forward-headers-strategy: native/);
	assert.match(s, /max-request-size: 50MB/);
	assert.match(s, /Apache 가 \/api\/ 를 그대로/);
	const c = (o) => A.checks({ ...base, ...o }).map((x) => x.text).join('\n');
	assert.match(c({ tls: 'none' }), /평문/);
	assert.match(c({ rateLimit: 10 }), /mod_evasive/);
	assert.match(c({ websocket: true }), /2\.4\.47 이상/);
	assert.doesNotMatch(c({ websocket: true, modernWs: false }), /2\.4\.47 이상/);
	assert.match(c({ upstreams: ['a:1', 'b:2'], balance: 'ip_hash' }), /ROUTEID 쿠키/);
	assert.match(c({ tls: 'letsencrypt' }), /certbot certonly --webroot -w \/var\/www\/certbot -d test\.example\.com -d example\.com/);
});
