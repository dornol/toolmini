/**
 * Spring Boot 앞 Apache httpd 2.4 리버스 프록시 설정 만들기.
 * nginx 생성기(nginx.ts)와 같은 선택지를 받아 VirtualHost 파일 하나를 만든다.
 * 배포판마다 파일 위치·로그 경로·모듈 켜는 법이 달라 layout 으로 고른다.
 * WebSocket 은 2.4.47+ 의 `ProxyPass ... upgrade=websocket`, 그 이전은 mod_proxy_wstunnel + RewriteRule.
 * 결과 형태는 httpd 2.4.72·2.4.46, Debian apache2, Rocky httpd 에서 configtest 와 실제 요청으로 확인했다 (tests/docker/apache.test.mjs).
 */
import { validate as validateNginx, DEFAULTS as NGINX_DEFAULTS, type NginxOptions } from './nginx';

export type Layout = 'debian' | 'rhel' | 'docker';
export type ApacheOptions = NginxOptions & {
	layout: Layout;
	/** httpd 2.4.47 이상이면 ProxyPass upgrade=websocket */
	modernWs: boolean;
};

export const DEFAULTS: ApacheOptions = {
	...NGINX_DEFAULTS,
	domains: [...NGINX_DEFAULTS.domains],
	upstreams: [...NGINX_DEFAULTS.upstreams],
	root: '/var/www/app',
	certPath: '/etc/ssl/certs/fullchain.pem',
	keyPath: '/etc/ssl/private/privkey.pem',
	staticDir: '/var/www/static/',
	layout: 'debian',
	modernWs: true
};

export class ApacheError extends Error {}

const ident = (s: string) => s.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'app';
export const fileName = (name: string) => `${name.trim().replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[-_]+|[-_]+$/g, '') || 'app'}.conf`;
const locPath = (p: string) => {
	const t = p.trim();
	if (!t) return '';
	const a = t.startsWith('/') ? t : '/' + t;
	return a.endsWith('/') ? a : a + '/';
};

export const LAYOUTS: Record<Layout, { label: string; dir: string; logDir: string; enable: (mods: string[], file: string) => string[]; reload: string; test: string }> = {
	debian: {
		label: 'Debian·Ubuntu (apache2)',
		dir: '/etc/apache2/sites-available/',
		logDir: '${APACHE_LOG_DIR}',
		enable: (mods, file) => [`sudo a2enmod ${mods.join(' ')}`, `sudo a2ensite ${file.replace(/\.conf$/, '')}`],
		reload: 'sudo systemctl reload apache2',
		test: 'sudo apachectl configtest'
	},
	rhel: {
		label: 'RHEL·Rocky·Alma (httpd)',
		dir: '/etc/httpd/conf.d/',
		logDir: 'logs',
		enable: (mods) => (mods.includes('ssl') ? ['sudo dnf install mod_ssl   # 다른 모듈은 httpd 에 들어 있고 conf.modules.d 에서 이미 켜져 있다'] : ['# 필요한 모듈은 conf.modules.d 에서 이미 켜져 있다']),
		reload: 'sudo systemctl reload httpd',
		test: 'sudo apachectl configtest'
	},
	docker: {
		label: 'Docker 공식 httpd 이미지',
		dir: '/usr/local/apache2/conf/extra/',
		logDir: 'logs',
		enable: (mods, file) => [
			`# conf/httpd.conf 에서 주석(#)을 풀 LoadModule: ${mods.map((m) => `mod_${m}.so`).join(' ')}`,
			`# 그리고 맨 끝에: Include conf/extra/${file}`,
			...(mods.includes('ssl') ? ['#   Listen 443', '#   SSLSessionCache "shmcb:logs/ssl_scache(512000)"   (httpd-ssl.conf 를 Include 하지 않으면 직접)'] : [])
		],
		reload: 'docker exec <컨테이너> apachectl -k graceful',
		test: 'docker exec <컨테이너> apachectl configtest'
	}
};

type Member = { url: string; params: string[]; dropped: string[] };
/** nginx upstream 줄(host:port weight=2 backup …) → BalancerMember URL 과 매개변수 */
export function member(line: string, scheme: 'http' | 'ws' = 'http'): Member {
	const [addr, ...opts] = line.trim().split(/\s+/);
	const url = addr.startsWith('unix:') ? `unix:${addr.slice(5)}|${scheme}://localhost` : `${scheme}://${addr}`;
	const params: string[] = [];
	const dropped: string[] = [];
	for (const p of opts) {
		let m;
		if ((m = /^weight=(\d+)$/.exec(p))) params.push(`loadfactor=${Math.min(100, Math.max(1, +m[1]))}`);
		else if (p === 'backup') params.push('status=+H');
		else if ((m = /^fail_timeout=(\d+)s?$/.exec(p))) params.push(`retry=${m[1]}`);
		else dropped.push(p);
	}
	return { url, params, dropped };
}

export function validate(o: ApacheOptions): string[] {
	return validateNginx(o);
}

/** 켜야 하는 모듈 이름 (a2enmod 이름 = mod_<이름>.so) */
export function modules(o: ApacheOptions): string[] {
	const ups = o.upstreams.filter(Boolean);
	const m = ['proxy', 'proxy_http', 'headers'];
	// balancer 는 기본 방식(byrequests)을 먼저 찾으므로 least_conn 이어도 byrequests 가 있어야 뜬다 (AH02432, configtest 는 통과)
	if (ups.length > 1) m.push('proxy_balancer', 'slotmem_shm', 'lbmethod_byrequests', ...(o.balance === 'least_conn' ? ['lbmethod_bybusyness'] : []));
	if (o.tls !== 'none') m.push('ssl', 'socache_shmcb');
	if (o.tls !== 'none' && o.http2) m.push('http2');
	if (o.websocket && !o.modernWs) m.push('proxy_wstunnel');
	if ((o.tls !== 'none' && o.redirectHttp) || (o.websocket && !o.modernWs) || o.maxBodyMB > 0) m.push('rewrite');
	if (o.gzip) m.push('deflate', 'filter');
	return [...new Set(m)];
}

export function build(o: ApacheOptions): string {
	const errs = validate(o);
	if (errs.length) throw new ApacheError(errs.join('\n'));
	const name = ident(o.name);
	const L = LAYOUTS[o.layout];
	const file = fileName(o.name);
	const ups = o.upstreams.filter(Boolean).map((u) => u.trim());
	const tls = o.tls !== 'none';
	const names = o.domains.filter(Boolean);
	const real = names.filter((d) => d !== '_');
	const primary = real.find((d) => !d.startsWith('*'));
	const aliases = real.filter((d) => d !== primary);
	const firstDomain = primary ?? 'example.com';
	const cert = o.tls === 'letsencrypt' ? `/etc/letsencrypt/live/${firstDomain}/fullchain.pem` : o.certPath;
	const key = o.tls === 'letsencrypt' ? `/etc/letsencrypt/live/${firstDomain}/privkey.pem` : o.keyPath;
	const balanced = ups.length > 1;
	const sticky = balanced && o.balance === 'ip_hash';
	const wsPath = locPath(o.websocketPath);
	const wsAll = o.websocket && !wsPath;
	const out: string[] = [];
	const push = (...xs: string[]) => out.push(...xs);

	push(`# Apache httpd 2.4 설정: ${o.name || name}`, `# 넣을 곳: ${L.dir}${file}`);
	for (const l of L.enable(modules(o), file)) push(l.startsWith('#') ? l : `#   ${l}`);
	push(`# 확인: ${L.test} && ${L.reload}`, '');
	if (o.securityHeaders) push('# 응답 Server 헤더에 버전·OS 를 싣지 않음 (서버 전체 설정이라 VirtualHost 밖에)', 'ServerTokens Prod', 'ServerSignature Off', '');

	const nameLines = (i: string) => {
		const r: string[] = [];
		if (names.includes('_')) r.push(`${i}# nginx 의 server_name _ 처럼 이름이 안 맞는 요청까지 받으려면 이 포트의 첫 VirtualHost 여야 한다${o.layout === 'debian' ? ' (000-default 를 끄거나 파일 이름을 000- 으로)' : ''}`);
		if (primary) r.push(`${i}ServerName ${primary}`);
		if (aliases.length) r.push(`${i}ServerAlias ${aliases.join(' ')}`);
		return r;
	};
	const logs = (i: string) => (o.accessLog ? [`${i}ErrorLog ${L.logDir}/${name}.error.log`, `${i}CustomLog ${L.logDir}/${name}.access.log combined`] : []);
	const acme = (i: string) => [
		`${i}# Let's Encrypt 인증 (certbot certonly --webroot -w /var/www/certbot)`,
		`${i}ProxyPass /.well-known/acme-challenge/ !`,
		`${i}Alias /.well-known/acme-challenge/ /var/www/certbot/.well-known/acme-challenge/`,
		`${i}<Directory /var/www/certbot/.well-known/acme-challenge/>`,
		`${i}    Require all granted`,
		`${i}</Directory>`
	];

	// 백엔드 정의: 하나면 ProxyPass 에 주소를 바로, 여럿이면 balancer
	const timeoutP = `connectiontimeout=5 timeout=${o.readTimeoutS}`;
	const wsTimeout = Math.max(o.readTimeoutS, 3600);
	const dropped = new Set<string>();
	// upgrade=websocket 은 balancer 가 아니라 BalancerMember(worker) 매개변수
	const balancer = (bname: string, scheme: 'http' | 'ws', timeout: number, upgrade = false) => {
		const r = [`<Proxy balancer://${bname}>`];
		ups.forEach((u, i) => {
			const m = member(u, scheme);
			m.dropped.forEach((d) => dropped.add(d));
			r.push(`    BalancerMember ${m.url} ${[...m.params, `connectiontimeout=5 timeout=${timeout}`, ...(sticky ? [`route=s${i + 1}`] : []), ...(upgrade ? ['upgrade=websocket'] : [])].join(' ')}`);
		});
		r.push(`    ProxySet lbmethod=${o.balance === 'least_conn' ? 'bybusyness' : 'byrequests'}${sticky ? ' stickysession=ROUTEID' : ''}`, '</Proxy>');
		return r;
	};
	if (balanced) {
		const lead = o.balance === 'least_conn' ? '# 처리 중인 요청이 적은 서버로 (nginx least_conn)' : sticky ? '# 처음 붙은 서버를 ROUTEID 쿠키로 기억해 같은 서버로 (nginx ip_hash 대신: Apache 에는 IP 해시가 없다)' : '# 돌아가며 나눔 (loadfactor = nginx weight, status=+H = backup)';
		push(lead, ...balancer(`${name}_backend`, 'http', o.readTimeoutS, wsAll && o.modernWs), '');
		if (o.websocket && o.modernWs && wsPath) push('# WebSocket 은 오래 열려 있으므로 대기 시간을 따로 둔 balancer', ...balancer(`${name}_ws`, 'http', wsTimeout, true), '');
		if (o.websocket && !o.modernWs) push('# WebSocket (2.4.46 이하: mod_proxy_wstunnel 이 ws:// 로 넘김)', ...balancer(`${name}_ws`, 'ws', wsTimeout), '');
		if (dropped.size) out.splice(out.indexOf(lead) + 1, 0, `# Apache 에 없는 nginx 매개변수라 뺐음: ${[...dropped].join(' ')} (실패한 서버는 retry 초 동안 쉰다)`);
	}
	const single = balanced ? null : member(ups[0]);
	if (single?.dropped.length) push(`# Apache 에 없는 nginx 매개변수라 뺐음: ${single.dropped.join(' ')}`, '');
	const target = (path: string, scheme: 'http' | 'ws' = 'http', bname = `${name}_backend`) => {
		if (balanced) return `balancer://${bname}${path}`;
		const base = scheme === 'ws' ? member(ups[0], 'ws').url : single!.url;
		// unix 소켓은 URL 이 "unix:/x|http://localhost" 꼴이라 경로를 뒤에 붙인다
		return base + path;
	};
	const params = (ws: boolean) => {
		if (balanced) return '';
		const p = [...single!.params.filter((x) => !x.startsWith('status=') && !x.startsWith('loadfactor=')), ws ? `connectiontimeout=5 timeout=${wsTimeout}` : timeoutP];
		if (ws && o.modernWs) p.push('upgrade=websocket');
		return ' ' + p.join(' ');
	};

	// HTTP → HTTPS
	if (tls && o.redirectHttp) {
		push('<VirtualHost *:80>', ...nameLines('    '), '');
		if (o.tls === 'letsencrypt') push(...acme('    '), '');
		push('    RewriteEngine On');
		if (o.tls === 'letsencrypt') push('    RewriteCond %{REQUEST_URI} !^/\\.well-known/acme-challenge/');
		push('    RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]', '</VirtualHost>', '');
	}

	push(`<VirtualHost *:${tls ? 443 : 80}>`, ...nameLines('    '), '');
	if (tls) {
		if (o.http2) push('    # HTTP/2 (mod_http2, event·worker MPM 에서만. prefork 면 http/1.1 로 남는다)', '    Protocols h2 http/1.1');
		push('    SSLEngine on', `    SSLCertificateFile    ${cert}`, `    SSLCertificateKeyFile ${key}`, '    SSLProtocol -all +TLSv1.2 +TLSv1.3', '    SSLHonorCipherOrder off');
		if (o.hsts) push('    # 한 번 켜면 브라우저가 1년간 http 로 오지 않는다: 모든 서브도메인이 https 인지 확인하고 켤 것', '    Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"');
		push('');
	}
	if (o.tls === 'letsencrypt' && !o.redirectHttp) push(...acme('    '), '');
	const limit = Math.round(o.maxBodyMB * 1024 * 1024);
	let rewriteOn = false;
	const rewrite = () => (rewriteOn ? [] : ((rewriteOn = true), ['    RewriteEngine On']));
	if (limit > 0)
		push(
			'    # 업로드 최대 크기. Spring 의 spring.servlet.multipart.max-request-size 와 맞출 것',
			'    # LimitRequestBody 는 Apache 가 직접 주는 파일에만 듣고 ProxyPass 로 넘기는 요청에는 듣지 않아 (2.4.46·2.4.72 에서 확인)',
			'    # Content-Length 로 413 을 돌려준다. 길이 없이 오는 chunked 업로드는 Spring 쪽 한도가 막는다',
			`    LimitRequestBody ${limit}`,
			...rewrite(),
			`    RewriteCond expr "%{HTTP:Content-Length} -gt ${limit}"`,
			'    RewriteRule ^ - [R=413,L]',
			''
		);
	if (o.securityHeaders) push('    Header always set X-Content-Type-Options nosniff', '    Header always set X-Frame-Options SAMEORIGIN', '    Header always set Referrer-Policy strict-origin-when-cross-origin', '');
	if (o.gzip) push('    AddOutputFilterByType DEFLATE text/plain text/css application/json application/javascript text/xml application/xml image/svg+xml', '');
	if (o.accessLog) push(...logs('    '), '');

	push(
		'    # 원래 Host 를 넘기고 (redirect·쿠키 도메인), X-Forwarded-For·Host·Server 는 mod_proxy 가 붙인다',
		'    ProxyPreserveHost On',
		'    ProxyAddHeaders On',
		`    RequestHeader set X-Forwarded-Proto "${tls ? 'https' : 'http'}"`,
		`    RequestHeader set X-Forwarded-Port "${tls ? 443 : 80}"`,
		'    RequestHeader set X-Real-IP "%{REMOTE_ADDR}s"',
		''
	);
	if (sticky) push('    # 처음 응답에 어느 서버였는지 쿠키로 남김 (stickysession=ROUTEID)', '    Header add Set-Cookie "ROUTEID=.%{BALANCER_WORKER_ROUTE}e; path=/; HttpOnly" env=BALANCER_ROUTE_CHANGED', '');

	// 정적 파일·SPA 의 ProxyPass ! 는 일반 ProxyPass 보다 먼저 (위에서부터 처음 맞는 것)
	if (o.staticPath) {
		const sp = locPath(o.staticPath), sd = locPath(o.staticDir);
		push(`    # ${sp} 는 Apache 가 바로 준다`, `    ProxyPass ${sp} !`, `    Alias ${sp} ${sd}`, `    <Directory ${sd}>`, '        Require all granted', '        Header set Cache-Control "public, max-age=604800"', '    </Directory>', '');
	}
	if (o.websocket && !o.modernWs) {
		// 경로를 비우면 nginx 처럼 프록시하는 곳 전부(SPA 면 API 경로)
		const p = wsPath || (o.mode === 'spa' ? locPath(o.apiPrefix) || '/api/' : '/');
		push(
			'    # WebSocket 업그레이드 요청만 ws:// 로 (2.4.46 이하)',
			...rewrite(),
			'    RewriteCond %{HTTP:Upgrade} =websocket [NC]',
			`    RewriteRule ^${p}(.*) ${target(p + '$1', 'ws', `${name}_ws`)} [P,L]`,
			''
		);
	}
	if (o.websocket && o.modernWs && wsPath) push(`    ProxyPass ${wsPath} ${target(wsPath, 'http', `${name}_ws`)}${params(true)}`, `    ProxyPassReverse ${wsPath} ${target(wsPath, 'http', `${name}_ws`)}`, '');

	if (o.mode === 'spa') {
		const api = locPath(o.apiPrefix) || '/api/';
		push('    # API → Spring Boot', `    ProxyPass ${api} ${target(api)}${params(wsAll)}`, `    ProxyPassReverse ${api} ${target(api)}`, '');
		const root = o.root.trim().replace(/\/$/, '');
		push(
			'    # 프론트엔드 (Vue·React 빌드 결과): 없는 경로는 index.html 로',
			`    DocumentRoot ${root}`,
			`    <Directory ${root}>`,
			'        Require all granted',
			'        Options -Indexes',
			'        DirectoryIndex index.html',
			'        FallbackResource /index.html',
			'    </Directory>',
			'    # 파일 이름에 해시가 붙은 빌드 산출물은 오래 캐시, 없으면 index.html 대신 404',
			'    <LocationMatch "\\.(?:js|css|woff2?|png|jpe?g|gif|svg|ico|webp)$">',
			'        FallbackResource disabled',
			'        Header set Cache-Control "public, max-age=2592000, immutable"',
			'    </LocationMatch>',
			'    <Files "index.html">',
			'        Header set Cache-Control "no-cache"',
			'    </Files>'
		);
	} else push(`    ProxyPass / ${target('/')}${params(wsAll)}`, `    ProxyPassReverse / ${target('/')}`);
	push('</VirtualHost>', '');
	return out.join('\n');
}

/** Spring Boot 쪽에 맞출 설정 */
export function springConfig(o: ApacheOptions): string {
	const lines = [
		'server:',
		'  # Apache 가 보낸 X-Forwarded-* 를 믿어 redirect·request.getScheme()·로그 IP 가 원래 요청 기준이 되게',
		'  forward-headers-strategy: native',
		'  tomcat:',
		'    remoteip:',
		'      # Apache 가 같은 기계·사설망에 있을 때 (기본값이 사설 대역을 포함). 다른 곳이면 그 IP 를 정규식으로',
		'      internal-proxies: 10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|192\\.168\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2[0-9]|3[0-1])\\.\\d{1,3}\\.\\d{1,3}|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|0:0:0:0:0:0:0:1|::1'
	];
	if (o.maxBodyMB > 1) lines.push('spring:', '  servlet:', '    multipart:', `      max-file-size: ${o.maxBodyMB}MB`, `      max-request-size: ${o.maxBodyMB}MB`);
	if (o.mode === 'spa' && o.apiPrefix && locPath(o.apiPrefix) !== '/') lines.push(`# Apache 가 ${locPath(o.apiPrefix)} 를 그대로 넘기므로 컨트롤러 경로도 ${locPath(o.apiPrefix)} 로 시작`);
	return lines.join('\n');
}

export type Check = { level: 'warning' | 'info'; text: string };
export function checks(o: ApacheOptions): Check[] {
	const out: Check[] = [];
	if (o.tls === 'none') out.push({ level: 'warning', text: 'HTTPS 없이 운영하면 로그인·쿠키가 평문으로 오갑니다. 사내망이 아니면 HTTPS 를 켜세요.' });
	if (o.tls === 'letsencrypt') out.push({ level: 'info', text: `인증서 발급: certbot certonly --webroot -w /var/www/certbot ${o.domains.filter((d) => d && d !== '_').map((d) => `-d ${d}`).join(' ')} (처음엔 443 VirtualHost 를 빼고 80 만으로 띄운 뒤 발급)` });
	if (o.websocket && o.modernWs) out.push({ level: 'info', text: 'upgrade=websocket 은 httpd 2.4.47 이상입니다. 버전을 확인하세요: apachectl -v (Ubuntu 20.04 는 2.4.41 → 「2.4.46 이하」를 고르세요)' });
	if (o.tls !== 'none' && o.http2) out.push({ level: 'info', text: 'HTTP/2 는 prefork MPM 에서 꺼집니다 (PHP mod_php 를 쓰면 흔함). 확인: apachectl -V | grep MPM' });
	if (o.maxBodyMB <= 1) out.push({ level: 'info', text: '업로드가 이 크기를 넘으면 Apache 가 413 Request Entity Too Large 를 돌려줍니다.' });
	if (o.readTimeoutS < 30) out.push({ level: 'info', text: `응답이 ${o.readTimeoutS}초를 넘는 API(엑셀 생성·대용량 조회)는 504 Gateway Timeout 이 납니다.` });
	if (o.rateLimit > 0) out.push({ level: 'warning', text: 'Apache 기본 모듈에는 IP 마다 초당 요청 수를 제한하는 기능이 없어 설정에 넣지 않았습니다 (mod_ratelimit 은 대역폭 제한). mod_evasive·mod_qos 를 따로 설치하거나 앞단(WAF·로드밸런서)에서 막으세요.' });
	if (o.upstreams.length > 1 && o.balance !== 'ip_hash') out.push({ level: 'info', text: '백엔드가 여럿이면 세션(HttpSession)이 서버마다 따로입니다. Spring Session(Redis)을 쓰거나 「같은 사용자는 같은 서버」를 고르세요.' });
	if (o.upstreams.length > 1 && o.balance === 'ip_hash') out.push({ level: 'info', text: 'Apache 에는 IP 해시가 없어 ROUTEID 쿠키로 같은 서버에 붙입니다. 쿠키를 지우면 다른 서버로 갈 수 있습니다.' });
	if (o.hsts) out.push({ level: 'warning', text: 'HSTS 는 되돌리기 어렵습니다 (브라우저가 1년간 기억). 모든 서브도메인이 HTTPS 인지 확인하세요.' });
	return out;
}
