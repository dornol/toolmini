/**
 * Spring Boot 앞 Caddy 2 리버스 프록시 설정(Caddyfile) 만들기. 입력은 nginx 설정 만들기와 같은 폼(NginxOptions)에 메일·헬스체크 경로.
 * Caddy 는 도메인 이름만 적으면 인증서 발급·갱신·HTTP→HTTPS 이동(308)을 스스로 하고, X-Forwarded-For·Proto·Host 와 WebSocket 도 알아서 넘긴다.
 * 실제 Caddy 2.11·2.8 에서 확인한 것 (tests/docker/caddy.test.mjs):
 *  - request_body max_size 는 프록시 요청에도 걸려 413
 *  - transport http 의 response_header_timeout 이 지나면 504
 *  - 같은 handle 이 여럿이면 경로 하나짜리가 먼저(긴 것부터), 이름 붙인 매처·매처 없는 것은 그 뒤 → SPA 의 /api/* 가 정적 파일보다 먼저
 *  - weighted_round_robin 은 2.7 부터 (2.6 은 module not registered)
 */
import { validate as nginxValidate, type NginxOptions, type Check } from './nginx';

export type CaddyOptions = NginxOptions & {
	/** Let's Encrypt 계정 메일 (만료 알림), 비우면 넣지 않음 */
	email: string;
	/** 백엔드가 여럿일 때 살아 있는지 볼 경로, 비우면 실패한 요청만 보고 뺌 */
	healthPath: string;
};

export const DEFAULTS: CaddyOptions = {
	name: 'app',
	domains: ['example.com', 'www.example.com'],
	upstreams: ['127.0.0.1:8080'],
	balance: 'round_robin',
	mode: 'proxy',
	root: '/srv/app',
	apiPrefix: '/api/',
	tls: 'letsencrypt',
	certPath: '/etc/caddy/certs/fullchain.pem',
	keyPath: '/etc/caddy/certs/privkey.pem',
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
	accessLog: true,
	email: 'admin@example.com',
	healthPath: '/actuator/health'
};

export class CaddyError extends Error {}

const ident = (s: string) => s.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'app';
const locPath = (p: string) => {
	const t = p.trim();
	if (!t) return '';
	const a = t.startsWith('/') ? t : '/' + t;
	return a.endsWith('/') ? a : a + '/';
};
const dir = (p: string) => p.trim().replace(/\/+$/, '') || '/';

export function validate(o: CaddyOptions): string[] {
	const errs = nginxValidate(o);
	if (o.tls === 'letsencrypt' && o.domains.includes('_')) errs.push("모든 이름 받기(_)에는 Let's Encrypt 인증서를 받을 수 없습니다: 도메인을 적거나 인증서 파일·HTTP 만을 고르세요");
	if (o.tls === 'letsencrypt' && o.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email.trim())) errs.push(`메일 형식이 아닙니다: ${o.email}`);
	if (o.healthPath.trim() && !o.healthPath.trim().startsWith('/')) errs.push('헬스체크 경로는 / 로 시작');
	return errs;
}

export type Upstream = { addr: string; weight: number | null; backup: boolean; maxFails: number | null; failTimeout: number | null };
/** nginx 형식 한 줄 → Caddy 주소와 매개변수 (unix:/x → unix//x) */
export function upstream(line: string): Upstream {
	const [a, ...ps] = line.trim().split(/\s+/);
	const u: Upstream = { addr: a.startsWith('unix:') ? 'unix/' + a.slice(5) : a, weight: null, backup: false, maxFails: null, failTimeout: null };
	for (const p of ps) {
		const [k, v] = p.split('=');
		if (k === 'weight') u.weight = Math.max(1, Number(v));
		else if (k === 'backup') u.backup = true;
		else if (k === 'max_fails') u.maxFails = Number(v);
		else if (k === 'fail_timeout') u.failTimeout = parseInt(v, 10);
	}
	return u;
}

/** 사이트 주소: 이름들, HTTP 만이면 http:// 를 붙이고, _ 는 포트만 (모든 이름) */
function addresses(o: CaddyOptions): string {
	const any = o.domains.includes('_');
	if (any) return o.tls === 'none' ? ':80' : ':443';
	const ds = o.domains.filter(Boolean);
	return (o.tls === 'none' ? ds.map((d) => `http://${d}`) : ds).join(', ');
}

/** 여러 백엔드를 어떻게 나눌지: [lb_policy 줄, 넣은 순서의 주소, 뺀 매개변수 설명] */
function balance(o: CaddyOptions, ups: Upstream[]): { policy: string; addrs: string[]; dropped: string[] } {
	const main = ups.filter((u) => !u.backup);
	const backup = ups.filter((u) => u.backup);
	const dropped: string[] = [];
	if (ups.length < 2) return { policy: '', addrs: ups.map((u) => u.addr), dropped };
	if (backup.length && main.length === 1) {
		if (ups.some((u) => u.weight !== null)) dropped.push('weight (예비 서버가 있어 앞에서부터 쓰는 first)');
		return { policy: 'first', addrs: [...main, ...backup].map((u) => u.addr), dropped };
	}
	if (backup.length) dropped.push(`backup (Caddy 에는 예비 서버가 없어 ${backup.map((u) => u.addr).join(', ')} 도 똑같이 나눔)`);
	const weighted = ups.some((u) => u.weight !== null && u.weight !== 1);
	if (o.balance === 'round_robin' && weighted) return { policy: `weighted_round_robin ${ups.map((u) => u.weight ?? 1).join(' ')}`, addrs: ups.map((u) => u.addr), dropped };
	if (weighted) dropped.push(`weight (${o.balance === 'least_conn' ? 'least_conn' : 'cookie'} 은 가중치를 쓰지 않음)`);
	return { policy: o.balance === 'least_conn' ? 'least_conn' : o.balance === 'ip_hash' ? `cookie ${ident(o.name)}_route` : 'round_robin', addrs: ups.map((u) => u.addr), dropped };
}

export function build(o: CaddyOptions): string {
	const errs = validate(o);
	if (errs.length) throw new CaddyError(errs.join('\n'));
	const name = ident(o.name);
	const tls = o.tls !== 'none';
	const any = o.domains.includes('_');
	const ups = o.upstreams.filter(Boolean).map(upstream);
	const lb = balance(o, ups);
	const L: string[] = [];
	const push = (...xs: string[]) => L.push(...xs);

	push(`# Caddy 설정: ${o.name || name}`, '# 넣을 곳: /etc/caddy/Caddyfile · 확인: caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy');
	const global: string[] = [];
	if (o.tls === 'letsencrypt' && o.email.trim()) global.push('\t# 인증서 만료·문제 알림을 받을 메일 (Let\'s Encrypt·ZeroSSL 계정)', `\temail ${o.email.trim()}`);
	if (tls && !o.redirectHttp) global.push('\t# 도메인을 적으면 Caddy 가 http → https 이동을 스스로 만든다: 끄기', '\tauto_https disable_redirects');
	if (tls && !o.http2) global.push('\tservers {', '\t\t# HTTP/1.1 만 (기본은 h1 h2 h3)', '\t\tprotocols h1', '\t}');
	if (global.length) push('{', ...global, '}');
	push('');

	if (any && tls && o.redirectHttp) push('# 모든 이름(:443)에는 Caddy 가 이동을 만들지 않으므로 직접', 'http:// {', '\tredir https://{host}{uri} permanent', '}', '');

	push(`${addresses(o)} {`);
	const body: string[] = [];
	const b = (...xs: string[]) => body.push(...xs);
	if (o.tls === 'files') b(`tls ${o.certPath.trim()} ${o.keyPath.trim()}`);
	else if (o.tls === 'letsencrypt') b("# 인증서: Caddy 가 Let's Encrypt(안 되면 ZeroSSL)에서 받아 /data 에 두고 스스로 갱신 (80·443 이 밖에서 열려 있어야 함)");
	if (o.maxBodyMB > 0) b(`# 업로드 최대 크기 (넘으면 413). Spring 의 spring.servlet.multipart.max-request-size 와 맞출 것`, 'request_body {', `\tmax_size ${o.maxBodyMB}MiB`, '}');
	const hdr: string[] = [];
	if (tls && o.hsts) hdr.push('\t# 한 번 켜면 브라우저가 1년간 http 로 오지 않는다: 모든 서브도메인이 https 인지 확인하고 켤 것', '\tStrict-Transport-Security "max-age=31536000; includeSubDomains"');
	if (o.securityHeaders) hdr.push('\tX-Content-Type-Options nosniff', '\tX-Frame-Options SAMEORIGIN', '\tReferrer-Policy strict-origin-when-cross-origin', '\t-Server');
	if (hdr.length) b('header {', ...hdr, '}');
	if (o.gzip) b('encode zstd gzip');
	if (o.accessLog) b('log {', `\toutput file /var/log/caddy/${name}.access.log`, '}');
	if (body.length) b('');

	const multi = ups.length > 1;
	const ft = ups.find((u) => u.failTimeout !== null)?.failTimeout ?? 10;
	const mf = ups.find((u) => u.maxFails !== null)?.maxFails ?? null;
	const proxy = (i: string) => {
		const r: string[] = [];
		if (lb.dropped.length) r.push(`${i}# Caddy 에 없는 nginx 매개변수라 뺐음: ${lb.dropped.join(', ')}`);
		r.push(`${i}reverse_proxy ${lb.addrs.join(' ')} {`);
		if (multi) {
			r.push(`${i}\tlb_policy ${lb.policy}`, `${i}\t# 고른 서버가 안 되면 5초 동안 다른 서버로 다시 시도`, `${i}\tlb_try_duration 5s`, `${i}\t# 실패한 서버는 ${ft}초 동안 빼 둔다`, `${i}\tfail_duration ${ft}s`);
			if (mf !== null && mf > 0) r.push(`${i}\tmax_fails ${mf}`);
			if (o.healthPath.trim()) r.push(`${i}\t# 10초마다 이 경로가 2xx 인지 본다 (Spring Actuator 가 없으면 지울 것)`, `${i}\thealth_uri ${o.healthPath.trim()}`, `${i}\thealth_interval 10s`, `${i}\thealth_timeout 3s`);
		}
		r.push(`${i}\t# X-Forwarded-For·Proto·Host 는 Caddy 가 넣는다`, `${i}\theader_up X-Real-IP {remote_host}`, `${i}\ttransport http {`, `${i}\t\tdial_timeout 5s`, `${i}\t\t# 이 시간 안에 응답이 시작되지 않으면 504`, `${i}\t\tresponse_header_timeout ${o.readTimeoutS}s`, `${i}\t}`, `${i}}`);
		return r;
	};

	const sp = locPath(o.staticPath);
	const staticBlock = sp ? [`handle_path ${sp}* {`, `\troot * ${dir(o.staticDir)}`, '\theader Cache-Control "public, max-age=604800"', '\tfile_server', '}'] : [];
	if (o.mode === 'spa') {
		const api = locPath(o.apiPrefix) || '/api/';
		b(`# API → Spring Boot`, `handle ${api}* {`, ...proxy('\t'), '}');
		if (sp) b(...staticBlock);
		b(
			'',
			'# 프론트엔드 (Vue·React 빌드 결과)',
			`root * ${dir(o.root)}`,
			'# 파일 이름에 해시가 붙은 빌드 산출물은 오래 캐시',
			'@assets path *.js *.css *.woff *.woff2 *.png *.jpg *.jpeg *.gif *.svg *.ico *.webp',
			'handle @assets {',
			'\theader Cache-Control "public, max-age=2592000, immutable"',
			'\tfile_server',
			'}',
			'# 없는 경로는 index.html 로 (새로 배포하면 바로 보이게 캐시하지 않음)',
			'handle {',
			'\theader Cache-Control no-cache',
			'\ttry_files {path} /index.html',
			'\tfile_server',
			'}'
		);
	} else if (sp) b(...staticBlock, 'handle {', ...proxy('\t'), '}');
	else b(...proxy(''));
	push(...body.map((l) => (l ? '\t' + l : '')), '}', '');
	return L.join('\n');
}

/** Spring Boot 쪽에 맞출 설정 */
export function springConfig(o: CaddyOptions): string {
	const lines = [
		'server:',
		'  # Caddy 가 보낸 X-Forwarded-* 를 믿어 redirect·request.getScheme()·로그 IP 가 원래 요청 기준이 되게',
		'  forward-headers-strategy: native',
		'  tomcat:',
		'    remoteip:',
		'      # Caddy 가 같은 기계·사설망에 있을 때 (기본값이 사설 대역을 포함). 다른 곳이면 그 IP 를 정규식으로',
		'      internal-proxies: 10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|192\\.168\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2[0-9]|3[0-1])\\.\\d{1,3}\\.\\d{1,3}|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|0:0:0:0:0:0:0:1|::1'
	];
	if (o.maxBodyMB > 1) lines.push('spring:', '  servlet:', '    multipart:', `      max-file-size: ${o.maxBodyMB}MB`, `      max-request-size: ${o.maxBodyMB}MB`);
	if (o.mode === 'spa' && o.apiPrefix && locPath(o.apiPrefix) !== '/') lines.push(`# Caddy 가 ${locPath(o.apiPrefix)} 를 그대로 넘기므로 컨트롤러 경로도 ${locPath(o.apiPrefix)} 로 시작`);
	return lines.join('\n');
}

export function checks(o: CaddyOptions): Check[] {
	const out: Check[] = [];
	const ups = o.upstreams.filter(Boolean).map(upstream);
	const lb = balance(o, ups);
	if (o.tls === 'none') out.push({ level: 'warning', text: 'HTTPS 없이 운영하면 로그인·쿠키가 평문으로 오갑니다. Caddy 는 도메인만 적으면 인증서를 알아서 받으니 켜는 편이 낫습니다.' });
	if (o.tls === 'letsencrypt') out.push({ level: 'info', text: "인증서는 Caddy 가 처음 요청 전에 스스로 받습니다. 도메인의 DNS 가 이 서버를 가리키고 80·443 이 밖에서 열려 있어야 합니다. 발급 상황: journalctl -u caddy -f" });
	if (o.tls === 'letsencrypt' && o.domains.some((d) => d.startsWith('*.'))) out.push({ level: 'warning', text: '와일드카드 인증서는 DNS 인증만 됩니다. DNS 공급자 모듈을 넣은 Caddy(xcaddy build --with github.com/caddy-dns/…)와 tls { dns … } 설정이 필요합니다.' });
	if (o.tls !== 'none' && o.http2) out.push({ level: 'info', text: 'Caddy 는 HTTP/3 도 켭니다. 방화벽·Docker 에서 UDP 443 도 열어야 HTTP/3 로 붙습니다 (안 열어도 HTTP/2 로 동작).' });
	if (o.maxBodyMB <= 1 && o.maxBodyMB > 0) out.push({ level: 'info', text: '업로드가 이 크기를 넘으면 Caddy 가 413 Request Entity Too Large 를 돌려줍니다.' });
	if (o.maxBodyMB === 0) out.push({ level: 'info', text: '업로드 크기 제한을 두지 않았습니다 (Caddy 기본도 제한 없음).' });
	if (o.readTimeoutS < 30) out.push({ level: 'info', text: `응답이 ${o.readTimeoutS}초 안에 시작되지 않는 API(엑셀 생성·대용량 조회)는 504 Gateway Timeout 이 납니다.` });
	if (o.rateLimit > 0) out.push({ level: 'warning', text: 'Caddy 기본 빌드에는 요청 수 제한이 없어 설정에 넣지 않았습니다. github.com/mholt/caddy-ratelimit 모듈을 넣어 빌드하거나 앞단에서 막으세요.' });
	if (lb.policy.startsWith('weighted')) out.push({ level: 'info', text: 'weighted_round_robin 은 Caddy 2.7 이상입니다. 버전 확인: caddy version' });
	if (lb.policy === 'first') out.push({ level: 'info', text: '예비 서버(backup)는 first 정책으로: 앞의 서버가 실패하거나 헬스체크에 떨어지면 다음 서버로 갑니다.' });
	if (ups.length > 1 && o.healthPath.trim()) out.push({ level: 'info', text: `헬스체크 ${o.healthPath.trim()} 가 2xx 가 아니면 그 서버로 보내지 않습니다. 모두 떨어지면 503 이 나니 Actuator 를 열었는지 확인하세요.` });
	if (ups.length > 1 && o.balance !== 'ip_hash') out.push({ level: 'info', text: '백엔드가 여럿이면 세션(HttpSession)이 서버마다 따로입니다. Spring Session(Redis)을 쓰거나 「같은 사용자는 같은 서버」를 고르세요.' });
	if (ups.length > 1 && o.balance === 'ip_hash') out.push({ level: 'info', text: `IP 대신 ${ident(o.name)}_route 쿠키로 같은 서버에 붙입니다 (회사 NAT 뒤 여러 사람이 한 서버에 몰리지 않음). 쿠키를 지우면 다른 서버로 갈 수 있습니다.` });
	if (ups.some((u) => /^(127\.|localhost|\[::1\])/.test(u.addr))) out.push({ level: 'info', text: 'Caddy 를 Docker 로 띄우면 127.0.0.1 은 Caddy 컨테이너 자신입니다. 같은 compose 의 서비스 이름(app:8080)이나 host.docker.internal 을 쓰세요.' });
	if (o.hsts) out.push({ level: 'warning', text: 'HSTS 는 되돌리기 어렵습니다 (브라우저가 1년간 기억). 모든 서브도메인이 HTTPS 인지 확인하세요.' });
	return out;
}
