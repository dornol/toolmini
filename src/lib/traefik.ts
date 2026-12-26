/**
 * Spring Boot 앞 Traefik v3 리버스 프록시 설정 만들기.
 * nginx 생성기(nginx.ts)와 같은 선택지를 받아 정적 설정(traefik.yml)·동적 설정(dynamic/<이름>.yml)·compose.yml 을 만든다.
 * provider: docker 면 라우터·미들웨어를 앱 컨테이너 라벨에, file 이면 동적 설정 파일에.
 * 버전: 3.7 이상만 아는 global.aliasHeadersStrategy, 3.4 이상만 아는 loadBalancer.strategy 는 modern 일 때만 쓴다.
 * 모르는 필드가 있으면 정적 설정은 뜨지 않고, 동적 설정은 오류 없이 그 라우터가 404 가 된다 (3.3 에서 확인).
 * 결과 형태는 Traefik 3.8·3.0 에서 실제 요청으로 확인했다 (tests/docker/traefik.test.mjs).
 */
import { validate as validateNginx, DEFAULTS as NGINX_DEFAULTS, type NginxOptions } from './nginx';

export type Provider = 'docker' | 'file';
export type TraefikOptions = NginxOptions & {
	provider: Provider;
	/** Traefik 3.7 이상 */
	modern: boolean;
	/** Let's Encrypt 계정 메일 (만료 알림) */
	email: string;
	/** mode=spa: 정적 파일을 줄 프론트엔드 웹 서버 (Traefik 은 파일을 직접 주지 못한다) */
	frontUrl: string;
	/** 여러 백엔드·backup 일 때 살아 있는지 볼 경로 */
	healthPath: string;
};

export const DEFAULTS: TraefikOptions = {
	...NGINX_DEFAULTS,
	domains: [...NGINX_DEFAULTS.domains],
	upstreams: ['app:8080'],
	certPath: '/certs/fullchain.pem',
	keyPath: '/certs/privkey.pem',
	provider: 'docker',
	modern: true,
	email: 'admin@example.com',
	frontUrl: 'frontend:80',
	healthPath: '/actuator/health'
};

export class TraefikError extends Error {}

const ident = (s: string) => s.trim().replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[-_]+|[-_]+$/g, '').toLowerCase() || 'app';
export const fileName = (name: string) => `${ident(name)}.yml`;
const locPath = (p: string) => {
	const t = p.trim();
	if (!t) return '';
	const a = t.startsWith('/') ? t : '/' + t;
	return a.endsWith('/') ? a : a + '/';
};

export function validate(o: TraefikOptions): string[] {
	const errs = validateNginx(o);
	if (o.tls === 'letsencrypt' && o.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email.trim())) errs.push(`메일 주소 형식이 아닙니다: ${o.email}`);
	if (o.mode === 'spa' && !/^[\w.-]+:\d{1,5}$/.test(o.frontUrl.trim())) errs.push('프론트엔드 주소는 host:port 형식이어야 합니다 (예: frontend:80)');
	if (o.upstreams.some((u) => u.trim().startsWith('unix:'))) errs.push('Traefik 은 unix 소켓 백엔드를 받지 않습니다 (host:port 로)');
	return errs;
}

type Server = { url: string; weight?: number; backup: boolean; port: string; dropped: string[] };
export function server(line: string): Server {
	const [addr, ...opts] = line.trim().split(/\s+/);
	const s: Server = { url: `http://${addr}`, backup: false, port: addr.slice(addr.lastIndexOf(':') + 1), dropped: [] };
	for (const p of opts) {
		let m;
		if ((m = /^weight=(\d+)$/.exec(p))) s.weight = +m[1];
		else if (p === 'backup') s.backup = true;
		else s.dropped.push(p);
	}
	return s;
}

/** 도메인 → 라우터 rule. 와일드카드는 v3 HostRegexp(정규식), _ 는 모든 이름 */
export function hostRule(domains: string[]): string {
	const names = domains.filter(Boolean);
	if (!names.length || names.includes('_')) return 'PathPrefix(`/`)';
	return names.map((d) => (d.startsWith('*.') ? `HostRegexp(\`^[^.]+${d.slice(1).replace(/\./g, '\\.')}$\`)` : `Host(\`${d}\`)`)).join(' || ');
}

export type Built = { static: string; dynamic: string; compose: string };

export function build(o: TraefikOptions): Built {
	const errs = validate(o);
	if (errs.length) throw new TraefikError(errs.join('\n'));
	const name = ident(o.name);
	const tls = o.tls !== 'none';
	const docker = o.provider === 'docker';
	const servers = o.upstreams.filter(Boolean).map(server);
	const main = servers.filter((s) => !s.backup);
	const backup = servers.filter((s) => s.backup);
	const failover = !docker && backup.length > 0 && main.length > 0;
	const multi = !docker && servers.length > 1;
	const ep = tls ? 'websecure' : 'web';
	const rule = hostRule(o.domains);
	const catchAll = rule === 'PathPrefix(`/`)';
	const api = locPath(o.apiPrefix) || '/api/';
	const limit = Math.round(o.maxBodyMB * 1024 * 1024);

	// 미들웨어: 이름 → [키, 값] (라벨·yml 양쪽에 같은 내용)
	const mws: [string, string, [string, string | number | boolean][]][] = [];
	if (o.securityHeaders || (tls && o.hsts)) {
		const h: [string, string | number | boolean][] = [];
		if (tls && o.hsts) h.push(['stsSeconds', 31536000], ['stsIncludeSubdomains', true]);
		if (o.securityHeaders) h.push(['contentTypeNosniff', true], ['customFrameOptionsValue', 'SAMEORIGIN'], ['referrerPolicy', 'strict-origin-when-cross-origin']);
		mws.push([`${name}-headers`, 'headers', h]);
	}
	if (limit > 0) mws.push([`${name}-body`, 'buffering', [['maxRequestBodyBytes', limit]]]);
	if (o.rateLimit > 0) mws.push([`${name}-ratelimit`, 'rateLimit', [['average', o.rateLimit], ['burst', o.rateLimit * 2]]]);
	if (o.gzip) mws.push([`${name}-compress`, 'compress', []]);
	const mwNames = mws.map((m) => m[0]);

	// ── 정적 설정 ──
	const S: string[] = [];
	S.push(`# Traefik ${o.modern ? '3.7 이상' : '3.0~3.6'} 정적 설정: /etc/traefik/traefik.yml (바꾸면 Traefik 을 다시 시작)`, '');
	S.push('entryPoints:', '  web:', '    address: ":80"');
	if (tls && o.redirectHttp) S.push('    http:', '      # http 로 오면 https 로 (Let\'s Encrypt HTTP 인증 요청은 Traefik 이 먼저 받는다)', '      redirections:', '        entryPoint:', '          to: websecure', '          scheme: https', '          permanent: true');
	if (tls) S.push('  websecure:', '    address: ":443"');
	// v3 기본 readTimeout 은 60초: 큰 파일을 느리게 올리면 이 시간에 끊긴다
	const rt = Math.max(60, o.readTimeoutS);
	const epBlock = () => ['    transport:', '      respondingTimeouts:', `        # 요청 본문까지 받는 데 쓰는 최대 시간 (v3 기본 60초). 느린 업로드가 끊기면 늘린다`, `        readTimeout: ${rt}s`];
	// 앱을 받는 entryPoint(https 면 websecure, 아니면 web) 밑에 둔다
	S.push(...epBlock());
	S.push('');
	S.push('providers:');
	if (docker) S.push('  docker:', '    # traefik.enable=true 라벨을 단 컨테이너만', '    exposedByDefault: false', '    network: web');
	S.push('  file:', '    # TLS·타임아웃·동적 설정 (바꾸면 바로 반영)', '    directory: /etc/traefik/dynamic', '    watch: true', '');
	if (o.tls === 'letsencrypt')
		S.push(
			'certificatesResolvers:',
			'  le:',
			'    acme:',
			...(o.email.trim() ? [`      email: ${o.email.trim()}`] : []),
			'      # 발급받은 인증서·키 (chmod 600 이어야 한다)',
			'      storage: /letsencrypt/acme.json',
			'      httpChallenge:',
			'        entryPoint: web',
			''
		);
	if (o.accessLog) S.push('accessLog: {}', '');
	S.push('global:');
	if (o.modern) S.push('  # 밑줄·점으로 다른 헤더를 흉내 내는 요청 헤더(X_Forwarded_For 등)를 지운다 (3.7 이상, 안 두면 시작할 때 경고)', '  aliasHeadersStrategy: delete');
	S.push('  checkNewVersion: false', '  sendAnonymousUsage: false', '');

	// ── 동적 설정 (file 은 전부, docker 는 TLS·serversTransport 만) ──
	const Y: string[] = [];
	const transport = `${name}-transport`;
	const routerTls = o.tls === 'letsencrypt' ? ['      tls:', '        certResolver: le'] : tls ? ['      tls: {}'] : [];
	const yv = (v: string | number | boolean) => (typeof v === 'string' ? `"${v}"` : String(v));
	Y.push(`# Traefik 동적 설정: /etc/traefik/dynamic/${fileName(o.name)} (저장하면 바로 반영)`, '');
	Y.push('http:');
	if (!docker) {
		Y.push('  routers:');
		const router = (rname: string, r: string, svc: string, prio?: number) => {
			Y.push(`    ${rname}:`, `      rule: "${r.replace(/\\/g, '\\\\')}"`, `      entryPoints: [${ep}]`, `      service: ${svc}`);
			if (prio) Y.push(`      priority: ${prio}`);
			if (mwNames.length) Y.push(`      middlewares: [${mwNames.join(', ')}]`);
			Y.push(...routerTls);
		};
		if (o.mode === 'spa') {
			router(`${name}-api`, `${catchAll ? '' : `(${rule}) && `}PathPrefix(\`${api}\`)`, name);
			router(`${name}-front`, rule, `${name}-front`, catchAll ? 1 : undefined);
		} else router(name, rule, name, catchAll ? 1 : undefined);
		if (mws.length) {
			Y.push('  middlewares:');
			for (const [mn, kind, kv] of mws) {
				Y.push(`    ${mn}:`, kv.length ? `      ${kind}:` : `      ${kind}: {}`);
				for (const [k, v] of kv) Y.push(`        ${k}: ${yv(v)}`);
			}
		}
		Y.push('  services:');
		const lb = (sname: string, list: Server[], health: boolean) => {
			Y.push(`    ${sname}:`, '      loadBalancer:');
			if (o.modern && o.balance === 'least_conn' && list.length > 1) Y.push('        # 처리 중인 요청이 적은 쪽 (두 서버를 골라 비교, nginx least_conn 에 가깝다)', '        strategy: p2c');
			if (o.balance === 'ip_hash' && list.length > 1) Y.push('        # 처음 붙은 서버를 쿠키로 기억 (Traefik 에는 IP 해시가 없다)', '        sticky:', '          cookie:', `            name: ${name}_route`, '            httpOnly: true', ...(tls ? ['            secure: true'] : []));
			if (health) Y.push('        # 죽은 서버는 빼고 보낸다 (Spring Actuator 가 없으면 200 을 주는 경로로)', '        healthCheck:', `          path: ${o.healthPath.trim() || '/'}`, '          interval: 10s', '          timeout: 3s');
			Y.push('        servers:');
			for (const s of list) Y.push(`          - url: "${s.url}"`, ...(s.weight !== undefined ? [`            weight: ${s.weight}`] : []));
			Y.push(`        serversTransport: ${transport}`);
		};
		if (failover) {
			Y.push(`    # 앞 서버가 모두 죽으면 backup 으로 (failover 는 앞쪽 healthCheck 로 판단)`, `    ${name}:`, '      failover:', `        service: ${name}-main`, `        fallback: ${name}-backup`);
			lb(`${name}-main`, main, true);
			lb(`${name}-backup`, backup, false);
		} else lb(name, servers, multi);
		if (o.mode === 'spa') Y.push(`    ${name}-front:`, '      loadBalancer:', '        servers:', `          - url: "http://${o.frontUrl.trim()}"`);
	}
	Y.push(
		'  serversTransports:',
		`    ${transport}:`,
		'      forwardingTimeouts:',
		'        dialTimeout: 5s',
		`        # 백엔드가 응답 헤더를 보내기까지 (넘으면 504). 기본은 제한 없음`,
		`        responseHeaderTimeout: ${o.readTimeoutS}s`
	);
	if (tls) {
		Y.push('', 'tls:');
		if (o.tls === 'files') Y.push('  certificates:', `    - certFile: ${o.certPath}`, `      keyFile: ${o.keyPath}`);
		Y.push('  options:', '    default:', '      minVersion: VersionTLS12');
		if (!o.http2) Y.push('      # HTTP/2 끄기 (기본은 h2 와 http/1.1)', '      alpnProtocols: [http/1.1]');
	}
	Y.push('');

	// ── compose.yml ──
	const C: string[] = [];
	C.push('# docker compose up -d   (compose.yml·traefik.yml·dynamic/ 이 같은 폴더에)', 'services:', '  traefik:', `    image: traefik:${o.modern ? 'v3.8' : 'v3.6'}`, '    restart: unless-stopped', '    ports:', '      - "80:80"');
	if (tls) C.push('      - "443:443"');
	C.push('    volumes:', '      - ./traefik.yml:/etc/traefik/traefik.yml:ro', '      - ./dynamic:/etc/traefik/dynamic:ro');
	if (docker) C.push('      # 컨테이너 라벨을 읽는다 (읽기 전용이어도 Docker 전체를 볼 수 있으니 이 컨테이너를 밖에 열지 말 것)', '      - /var/run/docker.sock:/var/run/docker.sock:ro');
	if (o.tls === 'letsencrypt') C.push('      - ./letsencrypt:/letsencrypt');
	if (o.tls === 'files') C.push(`      - ./certs:${o.certPath.slice(0, o.certPath.lastIndexOf('/')) || '/certs'}:ro`);
	C.push('    networks: [web]');
	if (docker) {
		const port = servers[0]?.port ?? '8080';
		const L: string[] = ['traefik.enable=true'];
		const r = o.mode === 'spa' ? `${name}-api` : name;
		const ruleLabel = o.mode === 'spa' ? `${catchAll ? '' : `(${rule}) && `}PathPrefix(\`${api}\`)` : rule;
		const routerLabels = (rn: string, rr: string, svc: string, prio?: number) => {
			L.push(`traefik.http.routers.${rn}.rule=${rr}`, `traefik.http.routers.${rn}.entrypoints=${ep}`, `traefik.http.routers.${rn}.service=${svc}`);
			if (prio) L.push(`traefik.http.routers.${rn}.priority=${prio}`);
			if (mwNames.length) L.push(`traefik.http.routers.${rn}.middlewares=${mwNames.join(',')}`);
			if (o.tls === 'letsencrypt') L.push(`traefik.http.routers.${rn}.tls.certresolver=le`);
			else if (tls) L.push(`traefik.http.routers.${rn}.tls=true`);
		};
		routerLabels(r, ruleLabel, name, catchAll && o.mode !== 'spa' ? 1 : undefined);
		for (const [mn, kind, kv] of mws) {
			if (!kv.length) L.push(`traefik.http.middlewares.${mn}.${kind}=true`);
			for (const [k, v] of kv) L.push(`traefik.http.middlewares.${mn}.${kind}.${k}=${v}`);
		}
		L.push(`traefik.http.services.${name}.loadbalancer.server.port=${port}`, `traefik.http.services.${name}.loadbalancer.serverstransport=${transport}@file`);
		if (o.balance === 'ip_hash') L.push(`traefik.http.services.${name}.loadbalancer.sticky.cookie.name=${name}_route`, `traefik.http.services.${name}.loadbalancer.sticky.cookie.httponly=true`, ...(tls ? [`traefik.http.services.${name}.loadbalancer.sticky.cookie.secure=true`] : []));
		const q = (l: string) => `      - "${l.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
		C.push('', `  ${name}:`, '    image: my-spring-app:latest   # Spring Boot 앱 이미지', '    restart: unless-stopped');
		if (servers.length > 1 || o.balance !== 'round_robin') C.push('    # 여러 대: docker compose up -d --scale ' + name + '=3 (라벨이 같은 컨테이너끼리 나눠 받는다)');
		C.push('    labels:', ...L.map(q), '    networks: [web]');
		if (o.mode === 'spa') {
			const [, fport] = o.frontUrl.trim().split(':');
			const F: string[] = ['traefik.enable=true'];
			const save = L.length;
			routerLabels(`${name}-front`, rule, `${name}-front`, catchAll ? 1 : undefined);
			F.push(...L.splice(save));
			F.push(`traefik.http.services.${name}-front.loadbalancer.server.port=${fport}`);
			C.push('', '  frontend:', '    # Vue·React 빌드 결과를 주는 웹 서버 (없는 경로는 index.html 로: nginx 의 try_files)', '    image: my-frontend:latest', '    restart: unless-stopped', '    labels:', ...F.map(q), '    networks: [web]');
		}
	}
	C.push('', 'networks:', '  web:', '    name: web', '');

	return { static: S.join('\n'), dynamic: Y.join('\n'), compose: C.join('\n') };
}

/** Spring Boot 쪽에 맞출 설정 */
export function springConfig(o: TraefikOptions): string {
	const lines = [
		'server:',
		'  # Traefik 이 보낸 X-Forwarded-* 를 믿어 redirect·request.getScheme()·로그 IP 가 원래 요청 기준이 되게',
		'  forward-headers-strategy: native',
		'  tomcat:',
		'    remoteip:',
		'      # Traefik 이 같은 Docker 망·사설망에 있을 때 (기본값이 사설 대역을 포함). 다른 곳이면 그 IP 를 정규식으로',
		'      internal-proxies: 10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|192\\.168\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2[0-9]|3[0-1])\\.\\d{1,3}\\.\\d{1,3}|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|0:0:0:0:0:0:0:1|::1'
	];
	if (o.maxBodyMB > 1) lines.push('spring:', '  servlet:', '    multipart:', `      max-file-size: ${o.maxBodyMB}MB`, `      max-request-size: ${o.maxBodyMB}MB`);
	if (o.mode === 'spa' && o.apiPrefix && locPath(o.apiPrefix) !== '/') lines.push(`# Traefik 이 ${locPath(o.apiPrefix)} 를 그대로 넘기므로 컨트롤러 경로도 ${locPath(o.apiPrefix)} 로 시작`);
	return lines.join('\n');
}

export type Check = { level: 'warning' | 'info'; text: string };
export function checks(o: TraefikOptions): Check[] {
	const out: Check[] = [];
	const ups = o.upstreams.filter(Boolean).map(server);
	if (o.tls === 'none') out.push({ level: 'warning', text: 'HTTPS 없이 운영하면 로그인·쿠키가 평문으로 오갑니다. 사내망이 아니면 HTTPS 를 켜세요.' });
	if (o.tls === 'letsencrypt') out.push({ level: 'info', text: 'Let\'s Encrypt 는 Traefik 이 직접 받고 갱신합니다. 80 포트가 밖에서 열려 있어야 하고(HTTP 인증), 처음에 mkdir letsencrypt && touch letsencrypt/acme.json && chmod 600 letsencrypt/acme.json 를 해 두세요 (권한이 넓으면 인증서를 쓰지 않습니다).' });
	if (o.provider === 'docker' && ups.length > 1) out.push({ level: 'info', text: `라벨 방식에서는 라벨을 단 컨테이너가 곧 백엔드라 주소는 첫 줄의 포트(${ups[0].port})만 씁니다. 여러 대는 docker compose up -d --scale 로 늘리거나, 다른 기계의 주소로 보내려면 「파일」 방식을 고르세요.` });
	if (o.provider === 'docker' && ups.some((s) => s.backup || s.weight !== undefined)) out.push({ level: 'info', text: '라벨 방식에서는 weight·backup 을 쓸 수 없습니다 (파일 방식은 weight 와 failover 서비스로 됩니다).' });
	if (ups.some((s) => s.dropped.length)) out.push({ level: 'info', text: `Traefik 에 없는 nginx 매개변수라 뺐음: ${[...new Set(ups.flatMap((s) => s.dropped))].join(' ')} (파일 방식의 여러 백엔드는 healthCheck 로 죽은 서버를 뺀다)` });
	if (!o.modern && o.balance === 'least_conn' && ups.length > 1) out.push({ level: 'warning', text: 'Traefik 3.3 이하는 돌아가며 나누기만 합니다 (strategy: p2c 는 3.4 이상, 모르는 필드가 있으면 라우터가 404). 버전을 확인하세요: traefik version' });
	if (o.provider === 'file' && ups.length > 1) out.push({ level: 'info', text: `여러 백엔드는 ${o.healthPath.trim() || '/'} 로 10초마다 살아 있는지 봅니다. Spring Actuator(management.endpoints.web.exposure.include=health)가 없으면 200 을 주는 다른 경로로 바꾸세요.` });
	if (o.websocket) out.push({ level: 'info', text: 'WebSocket 은 Traefik 이 따로 설정 없이 넘깁니다 (Upgrade 헤더를 보고).' });
	if (o.staticPath.trim()) out.push({ level: 'info', text: 'Traefik 은 파일을 직접 주지 못해 정적 파일 경로는 넣지 않았습니다. 정적 파일은 앱이나 별도 웹 서버 컨테이너가 주게 하세요.' });
	if (o.maxBodyMB > 0) out.push({ level: 'info', text: `업로드가 ${o.maxBodyMB}MB 를 넘으면 buffering 미들웨어가 413 을 돌려줍니다. 이 미들웨어는 요청 본문을 다 받은 뒤 넘기므로(1MB 넘으면 임시 파일) 업로드가 백엔드로 흘러가는 시점이 늦어집니다.` });
	if (o.readTimeoutS < 30) out.push({ level: 'info', text: `응답 헤더가 ${o.readTimeoutS}초 안에 오지 않는 API(엑셀 생성·대용량 조회)는 504 Gateway Timeout 이 납니다.` });
	if (o.balance === 'ip_hash' && ups.length > 1) out.push({ level: 'info', text: 'Traefik 에는 IP 해시가 없어 쿠키로 같은 서버에 붙입니다. 쿠키를 지우면 다른 서버로 갈 수 있습니다.' });
	if (!o.modern) out.push({ level: 'info', text: '3.7 이상이면 「3.7 이상」을 고르세요: 밑줄 헤더(X_Forwarded_For)로 Traefik 이 붙이는 헤더를 흉내 내는 요청을 막는 aliasHeadersStrategy 가 들어갑니다.' });
	if (o.hsts) out.push({ level: 'warning', text: 'HSTS 는 되돌리기 어렵습니다 (브라우저가 1년간 기억). 모든 서브도메인이 HTTPS 인지 확인하세요.' });
	return out;
}
