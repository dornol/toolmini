/**
 * Spring Boot 앞 nginx 리버스 프록시 설정 만들기.
 * nginx 1.25.1+ 의 `http2 on;` 과 이전 버전의 `listen ... http2` 를 고를 수 있다.
 * 결과는 conf.d/<이름>.conf 하나 (http 블록 안에 include 되는 파일).
 */

export type Tls = 'none' | 'files' | 'letsencrypt';
export type Mode = 'proxy' | 'spa';
export type Balance = 'round_robin' | 'least_conn' | 'ip_hash';

export type NginxOptions = {
	name: string;
	domains: string[];
	upstreams: string[];
	balance: Balance;
	mode: Mode;
	/** mode=spa: 정적 파일 위치와 API 경로 */
	root: string;
	apiPrefix: string;
	tls: Tls;
	certPath: string;
	keyPath: string;
	redirectHttp: boolean;
	http2: boolean;
	/** nginx 1.25.1 이상이면 `http2 on;` */
	modernHttp2: boolean;
	hsts: boolean;
	websocket: boolean;
	/** 비우면 모든 경로에서 WebSocket 업그레이드 허용 */
	websocketPath: string;
	maxBodyMB: number;
	readTimeoutS: number;
	gzip: boolean;
	securityHeaders: boolean;
	rateLimit: number;
	staticPath: string;
	staticDir: string;
	accessLog: boolean;
};

export const DEFAULTS: NginxOptions = {
	name: 'app',
	domains: ['example.com', 'www.example.com'],
	upstreams: ['127.0.0.1:8080'],
	balance: 'round_robin',
	mode: 'proxy',
	root: '/usr/share/nginx/html',
	apiPrefix: '/api/',
	tls: 'letsencrypt',
	certPath: '/etc/nginx/certs/fullchain.pem',
	keyPath: '/etc/nginx/certs/privkey.pem',
	redirectHttp: true,
	http2: true,
	modernHttp2: true,
	hsts: false,
	websocket: false,
	websocketPath: '/ws/',
	maxBodyMB: 20,
	readTimeoutS: 60,
	gzip: true,
	securityHeaders: true,
	rateLimit: 0,
	staticPath: '',
	staticDir: '/var/www/static/',
	accessLog: true
};

export class NginxError extends Error {}

/** conf 파일 이름 (하이픈 허용) */
export const fileName = (name: string) => `${name.trim().replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[-_]+|[-_]+$/g, '') || 'app'}.conf`;
const ident = (s: string) => s.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'app';
const locPath = (p: string) => {
	const t = p.trim();
	if (!t) return '';
	const a = t.startsWith('/') ? t : '/' + t;
	return a.endsWith('/') ? a : a + '/';
};

export function validate(o: NginxOptions): string[] {
	const errs: string[] = [];
	if (!o.domains.filter(Boolean).length) errs.push('도메인을 하나 이상 넣으세요 (모든 이름을 받으려면 _ )');
	for (const d of o.domains) if (d && !/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$|^_$|^localhost$/i.test(d) && !/^\d+\.\d+\.\d+\.\d+$/.test(d)) errs.push(`도메인 형식이 아닙니다: ${d}`);
	if (!o.upstreams.filter(Boolean).length) errs.push('백엔드 주소를 하나 이상 넣으세요 (예: 127.0.0.1:8080)');
	for (const u of o.upstreams) if (u && !/^(unix:\/\S+|[\w.-]+:\d{1,5}|\[[0-9a-f:]+\]:\d{1,5})(\s+(weight=\d+|max_fails=\d+|fail_timeout=\d+s?|backup))*$/i.test(u.trim())) errs.push(`백엔드 주소는 host:port 형식이어야 합니다: ${u}`);
	if (o.tls === 'letsencrypt' && o.domains.every((d) => d === '_' || d.startsWith('*'))) errs.push("Let's Encrypt 는 실제 도메인이 필요합니다 (와일드카드는 DNS 인증)");
	if (!(o.maxBodyMB >= 0 && o.maxBodyMB <= 100000)) errs.push('업로드 크기는 0 이상');
	if (!(o.readTimeoutS >= 1 && o.readTimeoutS <= 86400)) errs.push('타임아웃은 1~86400초');
	if (o.mode === 'spa' && !o.root.trim().startsWith('/')) errs.push('정적 파일 폴더는 절대 경로로');
	if (o.staticPath && !o.staticDir.trim().startsWith('/')) errs.push('정적 폴더는 절대 경로로');
	return errs;
}

export function build(o: NginxOptions): string {
	const errs = validate(o);
	if (errs.length) throw new NginxError(errs.join('\n'));
	const name = ident(o.name);
	const up = `${name}_backend`;
	const domains = o.domains.filter(Boolean).join(' ');
	const firstDomain = o.domains.find((d) => d && d !== '_' && !d.startsWith('*')) ?? 'example.com';
	const tls = o.tls !== 'none';
	const cert = o.tls === 'letsencrypt' ? `/etc/letsencrypt/live/${firstDomain}/fullchain.pem` : o.certPath;
	const key = o.tls === 'letsencrypt' ? `/etc/letsencrypt/live/${firstDomain}/privkey.pem` : o.keyPath;
	const L: string[] = [];
	const push = (...xs: string[]) => L.push(...xs);

	push(`# nginx 설정: ${o.name || name}`, `# 넣을 곳: /etc/nginx/conf.d/${fileName(o.name)} (http 블록 안) · 확인: nginx -t && nginx -s reload`, '');
	push(`upstream ${up} {`);
	if (o.balance !== 'round_robin') push(`    ${o.balance};`);
	for (const u of o.upstreams.filter(Boolean)) push(`    server ${u.trim()};`);
	push('    # 백엔드와 연결을 재사용 (proxy_http_version 1.1 + Connection "" 필요)', '    keepalive 32;', '}', '');
	if (o.websocket)
		push('# WebSocket: Upgrade 헤더가 있을 때만 Connection: upgrade', 'map $http_upgrade $connection_upgrade {', "    default upgrade;", "    ''      '';", '}', '');
	if (o.rateLimit > 0) push(`# IP 마다 초당 ${o.rateLimit}건 (넘치면 503 → 아래 limit_req_status 로 429)`, `limit_req_zone $binary_remote_addr zone=${name}_rl:10m rate=${o.rateLimit}r/s;`, '');

	// HTTP 서버
	if (tls && o.redirectHttp) {
		push('server {', '    listen 80;', '    listen [::]:80;', `    server_name ${domains};`, '');
		if (o.tls === 'letsencrypt') push("    # Let's Encrypt 인증 (certbot --webroot -w /var/www/certbot)", '    location /.well-known/acme-challenge/ {', '        root /var/www/certbot;', '    }', '');
		push('    location / {', '        return 301 https://$host$request_uri;', '    }', '}', '');
	}

	// 본 서버
	push('server {');
	if (tls) {
		const h2Old = o.http2 && !o.modernHttp2 ? ' http2' : '';
		push(`    listen 443 ssl${h2Old};`, `    listen [::]:443 ssl${h2Old};`);
		if (o.http2 && o.modernHttp2) push('    http2 on;');
	} else push('    listen 80;', '    listen [::]:80;');
	push(`    server_name ${domains};`, '');
	if (tls) {
		push(`    ssl_certificate     ${cert};`, `    ssl_certificate_key ${key};`, '    ssl_protocols TLSv1.2 TLSv1.3;', '    ssl_prefer_server_ciphers off;', '    ssl_session_cache shared:SSL:10m;', '    ssl_session_timeout 1d;');
		if (o.hsts) push('    # 한 번 켜면 브라우저가 1년간 http 로 오지 않는다: 모든 서브도메인이 https 인지 확인하고 켤 것', '    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;');
		push('');
	} else if (!tls && o.tls === 'none' && o.domains.length && o.tls === 'none') {
		/* http 만 */
	}
	if (o.tls === 'letsencrypt' && !o.redirectHttp) push('    location /.well-known/acme-challenge/ {', '        root /var/www/certbot;', '    }', '');
	push(`    # 업로드 최대 크기 (기본 1m). Spring 의 spring.servlet.multipart.max-request-size 와 맞출 것`, `    client_max_body_size ${o.maxBodyMB}m;`, '');
	if (o.securityHeaders) push('    add_header X-Content-Type-Options nosniff always;', '    add_header X-Frame-Options SAMEORIGIN always;', '    add_header Referrer-Policy strict-origin-when-cross-origin always;', '    server_tokens off;', '');
	if (o.gzip)
		push('    gzip on;', '    gzip_vary on;', '    gzip_proxied any;', '    gzip_min_length 1024;', '    gzip_types text/plain text/css application/json application/javascript text/xml application/xml image/svg+xml;', '');
	if (o.accessLog) push(`    access_log /var/log/nginx/${name}.access.log;`, `    error_log  /var/log/nginx/${name}.error.log warn;`, '');

	const proxyBlock = (indent: string, ws: boolean) => {
		const i = indent;
		const out = [
			`${i}proxy_pass http://${up};`,
			`${i}proxy_http_version 1.1;`,
			ws ? `${i}proxy_set_header Upgrade $http_upgrade;` : '',
			ws ? `${i}proxy_set_header Connection $connection_upgrade;` : `${i}proxy_set_header Connection "";`,
			`${i}proxy_set_header Host $host;`,
			`${i}proxy_set_header X-Real-IP $remote_addr;`,
			`${i}proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`,
			`${i}proxy_set_header X-Forwarded-Proto $scheme;`,
			`${i}proxy_set_header X-Forwarded-Host $host;`,
			`${i}proxy_set_header X-Forwarded-Port $server_port;`,
			`${i}proxy_connect_timeout 5s;`,
			`${i}proxy_send_timeout ${o.readTimeoutS}s;`,
			`${i}proxy_read_timeout ${ws ? Math.max(o.readTimeoutS, 3600) : o.readTimeoutS}s;`
		].filter(Boolean);
		if (o.rateLimit > 0) out.push(`${i}limit_req zone=${name}_rl burst=${o.rateLimit * 2} nodelay;`, `${i}limit_req_status 429;`);
		return out;
	};

	// add_header 를 쓰는 location 은 server 의 add_header 를 물려받지 않는다 (nginx 규칙): 보안 헤더를 다시 넣는다
	const inherited = (i: string) => [
		...(tls && o.hsts ? [`${i}add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;`] : []),
		...(o.securityHeaders ? [`${i}add_header X-Content-Type-Options nosniff always;`, `${i}add_header X-Frame-Options SAMEORIGIN always;`, `${i}add_header Referrer-Policy strict-origin-when-cross-origin always;`] : [])
	];
	const wsPath = locPath(o.websocketPath);
	if (o.staticPath) push(`    location ${locPath(o.staticPath)} {`, `        alias ${locPath(o.staticDir)};`, '        expires 7d;', '        add_header Cache-Control "public";', ...inherited('        '), '        access_log off;', '    }', '');
	if (o.websocket && wsPath) push(`    location ${wsPath} {`, ...proxyBlock('        ', true), '    }', '');
	if (o.mode === 'spa') {
		push(`    # API → Spring Boot`, `    location ${locPath(o.apiPrefix) || '/api/'} {`, ...proxyBlock('        ', o.websocket && !wsPath), '    }', '');
		push('    # 프론트엔드 (Vue·React 빌드 결과): 없는 경로는 index.html 로', `    root ${o.root.trim().replace(/\/$/, '')};`, '    index index.html;', '    location / {', '        try_files $uri $uri/ /index.html;', '    }', '    # 파일 이름에 해시가 붙은 빌드 산출물은 오래 캐시', '    location ~* \\.(?:js|css|woff2?|png|jpg|jpeg|gif|svg|ico|webp)$ {', '        expires 30d;', '        add_header Cache-Control "public, immutable";', ...inherited('        '), '        try_files $uri =404;', '    }', '    location = /index.html {', '        add_header Cache-Control "no-cache";', ...inherited('        '), '    }');
	} else push('    location / {', ...proxyBlock('        ', o.websocket && !wsPath), '    }');
	push('}', '');
	return L.join('\n');
}

/** Spring Boot 쪽에 맞출 설정 */
export function springConfig(o: NginxOptions): string {
	const lines = [
		'server:',
		'  # nginx 가 보낸 X-Forwarded-* 를 믿어 redirect·request.getScheme()·로그 IP 가 원래 요청 기준이 되게',
		'  forward-headers-strategy: native',
		'  tomcat:',
		'    remoteip:',
		'      # nginx 가 같은 기계·사설망에 있을 때 (기본값이 사설 대역을 포함). 다른 곳이면 그 IP 를 정규식으로',
		'      internal-proxies: 10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|192\\.168\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2[0-9]|3[0-1])\\.\\d{1,3}\\.\\d{1,3}|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|0:0:0:0:0:0:0:1|::1'
	];
	if (o.maxBodyMB > 1) lines.push('spring:', '  servlet:', '    multipart:', `      max-file-size: ${o.maxBodyMB}MB`, `      max-request-size: ${o.maxBodyMB}MB`);
	if (o.mode === 'spa' && o.apiPrefix && locPath(o.apiPrefix) !== '/') lines.push(`# nginx 가 ${locPath(o.apiPrefix)} 를 그대로 넘기므로 컨트롤러 경로도 ${locPath(o.apiPrefix)} 로 시작 (proxy_pass 끝에 / 가 없음)`);
	return lines.join('\n');
}

export type Check = { level: 'warning' | 'info'; text: string };
export function checks(o: NginxOptions): Check[] {
	const out: Check[] = [];
	if (o.tls === 'none') out.push({ level: 'warning', text: 'HTTPS 없이 운영하면 로그인·쿠키가 평문으로 오갑니다. 사내망이 아니면 HTTPS 를 켜세요.' });
	if (o.tls === 'letsencrypt') out.push({ level: 'info', text: `인증서 발급: certbot certonly --webroot -w /var/www/certbot ${o.domains.filter((d) => d && d !== '_').map((d) => `-d ${d}`).join(' ')} (처음엔 HTTPS server 블록을 빼고 80 만으로 nginx 를 띄운 뒤 발급)` });
	if (o.http2 && !o.modernHttp2) out.push({ level: 'info', text: 'nginx 1.25.1 이상에서는 listen ... http2 가 경고(deprecated)를 냅니다. 버전을 확인하세요: nginx -v' });
	if (o.maxBodyMB <= 1) out.push({ level: 'info', text: '업로드가 1MB 를 넘으면 nginx 가 413 Request Entity Too Large 를 돌려줍니다.' });
	if (o.readTimeoutS < 30) out.push({ level: 'info', text: `응답이 ${o.readTimeoutS}초를 넘는 API(엑셀 생성·대용량 조회)는 504 Gateway Timeout 이 납니다.` });
	if (o.websocket && !o.websocketPath.trim()) out.push({ level: 'info', text: 'WebSocket 을 모든 경로에 열었습니다. STOMP 엔드포인트(/ws 등)만 열면 더 안전합니다.' });
	if (o.upstreams.length > 1 && o.balance !== 'ip_hash') out.push({ level: 'info', text: '백엔드가 여럿이면 세션(HttpSession)이 서버마다 따로입니다. Spring Session(Redis)을 쓰거나 ip_hash 로 같은 서버에 붙이세요.' });
	if (o.hsts) out.push({ level: 'warning', text: 'HSTS 는 되돌리기 어렵습니다 (브라우저가 1년간 기억). 모든 서브도메인이 HTTPS 인지 확인하세요.' });
	return out;
}
