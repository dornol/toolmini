/**
 * Spring Boot 앞 HAProxy 리버스 프록시 설정(haproxy.cfg 전체) 만들기. 입력은 nginx 설정 만들기와 같은 폼(NginxOptions)에 배치·프론트엔드 주소·헬스체크 경로.
 * HAProxy 는 파일을 주지 못하므로 SPA 는 프론트엔드 웹 서버로 넘기고, 인증서는 인증서+개인키를 한 PEM 으로 합쳐 certs/ 폴더에서 읽는다 (SNI 로 고름).
 * 실제 HAProxy 3.4·3.2·2.8, Debian 12(2.6)·Rocky 9(2.8) 패키지에서 확인한 것 (tests/docker/haproxy.test.mjs):
 *  - http-request 규칙을 use_backend 뒤에 두면 경고 → 모든 http-request 를 먼저
 *  - 업로드 크기는 Content-Length 로 413 (chunked 는 크기를 미리 몰라 지나감 → Spring 이 막음)
 *  - timeout server 가 지나면 504, WebSocket 은 timeout tunnel 동안 유지
 */
import { validate as nginxValidate, type NginxOptions, type Check } from './nginx';

export type Layout = 'package' | 'docker';
export type HaproxyOptions = NginxOptions & {
	layout: Layout;
	/** mode=spa: 정적 파일을 줄 프론트엔드 웹 서버 (host:port) */
	frontUrl: string;
	/** 백엔드가 여럿일 때 살아 있는지 볼 경로, 비우면 TCP 연결만 봄 */
	healthPath: string;
};

export const LAYOUTS: Record<Layout, { label: string; cfg: string; certs: string; test: string; reload: string; log: string }> = {
	package: { label: 'Debian·Ubuntu·RHEL 패키지 (apt·dnf install haproxy)', cfg: '/etc/haproxy/haproxy.cfg', certs: '/etc/haproxy/certs/', test: 'haproxy -c -f /etc/haproxy/haproxy.cfg', reload: 'systemctl reload haproxy', log: 'journalctl -u haproxy -f   # 접속 로그는 rsyslog: /var/log/haproxy.log' },
	docker: { label: 'Docker 공식 이미지 (haproxy:lts)', cfg: '/usr/local/etc/haproxy/haproxy.cfg', certs: '/usr/local/etc/haproxy/certs/', test: 'docker run --rm -v ./haproxy.cfg:/usr/local/etc/haproxy/haproxy.cfg:ro -v ./certs:/usr/local/etc/haproxy/certs:ro haproxy:lts haproxy -c -f /usr/local/etc/haproxy/haproxy.cfg', reload: 'docker kill -s HUP <컨테이너>', log: 'docker logs -f <컨테이너>' }
};

export const DEFAULTS: HaproxyOptions = {
	name: 'app',
	domains: ['example.com', 'www.example.com'],
	upstreams: ['127.0.0.1:8080'],
	balance: 'round_robin',
	mode: 'proxy',
	root: '/usr/share/nginx/html',
	apiPrefix: '/api/',
	tls: 'letsencrypt',
	certPath: '/etc/letsencrypt/live/example.com/fullchain.pem',
	keyPath: '/etc/letsencrypt/live/example.com/privkey.pem',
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
	layout: 'package',
	frontUrl: '127.0.0.1:3000',
	healthPath: '/actuator/health'
};

export class HaproxyError extends Error {}

const ident = (s: string) => s.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'app';
const locPath = (p: string) => {
	const t = p.trim();
	if (!t) return '';
	const a = t.startsWith('/') ? t : '/' + t;
	return a.endsWith('/') ? a : a + '/';
};
const firstDomain = (o: NginxOptions) => o.domains.find((d) => d && d !== '_' && !d.startsWith('*')) ?? 'example.com';
/** 인증서 PEM 을 둘 곳: certs/<첫 도메인>.pem */
export const pemPath = (o: HaproxyOptions) => `${LAYOUTS[o.layout].certs}${firstDomain(o)}.pem`;

export function validate(o: HaproxyOptions): string[] {
	const errs = nginxValidate(o);
	if (o.mode === 'spa' && !/^[\w.-]+:\d{1,5}$/.test(o.frontUrl.trim())) errs.push('프론트엔드 웹 서버는 host:port 형식으로 (예: 127.0.0.1:3000)');
	if (o.healthPath.trim() && !o.healthPath.trim().startsWith('/')) errs.push('헬스체크 경로는 / 로 시작');
	return errs;
}

export type Server = { addr: string; params: string[]; dropped: string[] };
/** nginx 형식 한 줄 → HAProxy server 의 주소와 매개변수: weight(최대 256)·backup·max_fails → fall, unix:/x → unix@/x */
export function server(line: string): Server {
	const [a, ...ps] = line.trim().split(/\s+/);
	const s: Server = { addr: a.startsWith('unix:') ? 'unix@' + a.slice(5) : a, params: [], dropped: [] };
	for (const p of ps) {
		const [k, v] = p.split('=');
		if (k === 'weight') s.params.push(`weight ${Math.min(256, Math.max(1, Number(v)))}`);
		else if (k === 'backup') s.params.push('backup');
		else if (k === 'max_fails') s.params.push(`fall ${Math.max(1, Number(v))}`);
		else s.dropped.push(p);
	}
	return s;
}

export function build(o: HaproxyOptions): string {
	const errs = validate(o);
	if (errs.length) throw new HaproxyError(errs.join('\n'));
	const L0 = LAYOUTS[o.layout];
	const name = ident(o.name);
	const be = `${name}_backend`;
	const tls = o.tls !== 'none';
	const servers = o.upstreams.filter(Boolean).map(server);
	const multi = servers.length > 1;
	const sticky = multi && o.balance === 'ip_hash';
	const L: string[] = [];
	const push = (...xs: string[]) => L.push(...xs);
	const i = '    ';

	push(`# HAProxy 설정: ${o.name || name}`, `# 넣을 곳: ${L0.cfg} (파일 전체) · 확인: haproxy -c -f ${L0.cfg} && ${L0.reload}`, '');
	push('global');
	if (o.layout === 'package') push(`${i}log /dev/log local0`, `${i}chroot /var/lib/haproxy`, `${i}stats socket /run/haproxy/admin.sock mode 660 level admin`, `${i}user haproxy`, `${i}group haproxy`, `${i}daemon`);
	else push(`${i}# 컨테이너는 로그를 표준 출력으로 (docker logs)`, `${i}log stdout format raw local0`);
	if (tls) push(`${i}# TLS 1.2 이상만`, `${i}ssl-default-bind-options ssl-min-ver TLSv1.2 no-tls-tickets`);
	push('');

	push('defaults', `${i}mode http`);
	if (o.accessLog) push(`${i}log global`, `${i}option httplog`, `${i}option dontlognull`);
	else push(`${i}log global`, `${i}# 접속 로그는 남기지 않고 오류만`, `${i}option dontlog-normal`);
	push(`${i}timeout connect 5s`, `${i}timeout client 30s`, `${i}# 요청 머리를 다 받기까지 (느리게 보내는 공격 막기)`, `${i}timeout http-request 10s`, `${i}# 이 시간 안에 응답이 오지 않으면 504`, `${i}timeout server ${o.readTimeoutS}s`, `${i}# WebSocket 처럼 업그레이드된 연결은 이 시간 동안 조용해도 끊지 않음`, `${i}timeout tunnel 1h`);
	if (multi) push(`${i}# 고른 서버에 연결이 안 되면 다른 서버로 다시`, `${i}option redispatch`, `${i}retries 3`);
	push('');

	push('frontend web', `${i}bind :80`);
	if (tls) push(`${i}# ${L0.certs} 의 PEM(인증서 체인 + 개인키 한 파일)을 모두 읽어 SNI 로 고른다`, `${i}bind :443 ssl crt ${L0.certs} alpn ${o.http2 ? 'h2,http/1.1' : 'http/1.1'}`);
	push('');
	push(`${i}# X-Forwarded-For 는 option forwardfor 가 붙이고, 밖에서 온 것은 지운다`, `${i}option forwardfor`, `${i}http-request del-header X-Forwarded-For`);
	if (tls) push(`${i}http-request set-header X-Forwarded-Proto https if { ssl_fc }`, `${i}http-request set-header X-Forwarded-Proto http if !{ ssl_fc }`);
	else push(`${i}http-request set-header X-Forwarded-Proto http`);
	push(`${i}http-request set-header X-Forwarded-Host %[req.hdr(host)]`, `${i}http-request set-header X-Forwarded-Port %[dst_port]`, `${i}http-request set-header X-Real-IP %[src]`);
	if (o.tls === 'letsencrypt') push('', `${i}# Let's Encrypt 인증: certbot --standalone --http-01-port 8888 이 받는다`, `${i}acl acme path_beg /.well-known/acme-challenge/`);
	if (tls && o.redirectHttp) push(`${i}http-request redirect scheme https code 301 if !{ ssl_fc }${o.tls === 'letsencrypt' ? ' !acme' : ''}`);
	if (o.rateLimit > 0)
		push('', `${i}# IP 마다 초당 ${o.rateLimit}건을 넘으면 429 (10초 동안 본 IP 만 기억)`, `${i}stick-table type ip size 100k expire 10s store http_req_rate(1s)`, `${i}http-request track-sc0 src`, `${i}http-request deny deny_status 429 if { sc_http_req_rate(0) gt ${o.rateLimit} }`);
	if (o.maxBodyMB > 0) push('', `${i}# 업로드 최대 ${o.maxBodyMB}MB (Content-Length 로 판단). Spring 의 spring.servlet.multipart.max-request-size 와 맞출 것`, `${i}http-request deny deny_status 413 if { req.hdr_val(content-length) gt ${o.maxBodyMB * 1024 * 1024} }`);
	const resp: string[] = [];
	if (tls && o.hsts) resp.push(`${i}# 한 번 켜면 브라우저가 1년간 http 로 오지 않는다: 모든 서브도메인이 https 인지 확인하고 켤 것`, `${i}http-response set-header Strict-Transport-Security "max-age=31536000; includeSubDomains" if { ssl_fc }`);
	if (o.securityHeaders) resp.push(`${i}http-response set-header X-Content-Type-Options nosniff`, `${i}http-response set-header X-Frame-Options SAMEORIGIN`, `${i}http-response set-header Referrer-Policy strict-origin-when-cross-origin`, `${i}http-response del-header Server`, `${i}http-response del-header X-Powered-By`);
	if (resp.length) push('', ...resp);
	if (o.gzip) push('', `${i}compression algo gzip`, `${i}compression type text/plain text/css text/html application/json application/javascript text/xml application/xml image/svg+xml`);
	push('');
	if (o.tls === 'letsencrypt') push(`${i}use_backend acme_challenge if acme`);
	if (o.mode === 'spa') {
		const api = locPath(o.apiPrefix) || '/api/';
		push(`${i}acl api path_beg ${api}`, `${i}use_backend ${be} if api`, `${i}# 나머지(프론트엔드 빌드 결과)는 프론트엔드 웹 서버로`, `${i}default_backend ${name}_front`);
	} else push(`${i}default_backend ${be}`);
	push('');

	const dropped = servers.flatMap((s) => s.dropped);
	push(`backend ${be}`);
	if (multi) push(`${i}balance ${o.balance === 'least_conn' ? 'leastconn' : 'roundrobin'}`);
	if (sticky) push(`${i}# 같은 사용자는 같은 서버 (처음 고른 서버 이름을 쿠키에)`, `${i}cookie ${name}_route insert indirect nocache httponly${tls ? ' secure' : ''}`);
	if (multi && o.healthPath.trim()) push(`${i}# 2초마다 이 경로가 2xx·3xx 인지 본다 (Spring Actuator 가 없으면 지울 것 → TCP 연결만 봄)`, `${i}option httpchk GET ${o.healthPath.trim()}`);
	if (dropped.length) push(`${i}# HAProxy 에 없는 nginx 매개변수라 뺐음: ${dropped.join(', ')}`);
	servers.forEach((s, n) => push(`${i}server s${n + 1} ${s.addr}${multi ? ' check' : ''}${s.params.length ? ' ' + s.params.join(' ') : ''}${sticky ? ` cookie s${n + 1}` : ''}`));
	if (o.mode === 'spa') push('', `backend ${name}_front`, `${i}server front1 ${o.frontUrl.trim()}`);
	if (o.tls === 'letsencrypt') push('', 'backend acme_challenge', `${i}# certbot certonly --standalone --http-01-port 8888 (갱신 때만 뜬다)`, `${i}server certbot 127.0.0.1:8888`);
	push('');
	return L.join('\n');
}

/** Spring Boot 쪽에 맞출 설정 */
export function springConfig(o: HaproxyOptions): string {
	const lines = [
		'server:',
		'  # HAProxy 가 보낸 X-Forwarded-* 를 믿어 redirect·request.getScheme()·로그 IP 가 원래 요청 기준이 되게',
		'  forward-headers-strategy: native',
		'  tomcat:',
		'    remoteip:',
		'      # HAProxy 가 같은 기계·사설망에 있을 때 (기본값이 사설 대역을 포함). 다른 곳이면 그 IP 를 정규식으로',
		'      internal-proxies: 10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|192\\.168\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2[0-9]|3[0-1])\\.\\d{1,3}\\.\\d{1,3}|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|0:0:0:0:0:0:0:1|::1'
	];
	// chunked 업로드는 HAProxy 가 크기를 모르므로 Spring 쪽 한도가 꼭 필요
	if (o.maxBodyMB > 0) lines.push('spring:', '  servlet:', '    multipart:', `      max-file-size: ${o.maxBodyMB}MB`, `      max-request-size: ${o.maxBodyMB}MB`);
	if (o.mode === 'spa' && o.apiPrefix && locPath(o.apiPrefix) !== '/') lines.push(`# HAProxy 가 ${locPath(o.apiPrefix)} 를 그대로 넘기므로 컨트롤러 경로도 ${locPath(o.apiPrefix)} 로 시작`);
	return lines.join('\n');
}

export function checks(o: HaproxyOptions): Check[] {
	const out: Check[] = [];
	const L0 = LAYOUTS[o.layout];
	const servers = o.upstreams.filter(Boolean).map(server);
	const domains = o.domains.filter((d) => d && d !== '_');
	if (o.tls === 'none') out.push({ level: 'warning', text: 'HTTPS 없이 운영하면 로그인·쿠키가 평문으로 오갑니다. 사내망이 아니면 HTTPS 를 켜세요.' });
	if (o.tls === 'files') out.push({ level: 'info', text: `HAProxy 는 인증서와 개인키를 한 파일로 읽습니다: cat ${o.certPath.trim()} ${o.keyPath.trim()} > ${pemPath(o)} && chmod 600 ${pemPath(o)}` });
	if (o.tls === 'letsencrypt')
		out.push({
			level: 'info',
			text: `인증서 발급: certbot certonly --standalone --http-01-port 8888 ${domains.map((d) => `-d ${d}`).join(' ')} --deploy-hook 'cat $RENEWED_LINEAGE/fullchain.pem $RENEWED_LINEAGE/privkey.pem > ${pemPath(o)} && ${L0.reload}' (처음엔 certs 폴더가 비어 HAProxy 가 뜨지 않으니 bind :443 줄을 빼고 띄워 발급한 뒤 넣으세요)`
		});
	if (o.maxBodyMB > 0) out.push({ level: 'info', text: `업로드는 Content-Length 가 ${o.maxBodyMB}MB 를 넘으면 413 입니다. 길이를 미리 알리지 않는 chunked 업로드는 지나가므로 Spring 의 max-request-size 도 맞추세요.` });
	if (o.readTimeoutS < 30) out.push({ level: 'info', text: `응답이 ${o.readTimeoutS}초를 넘는 API(엑셀 생성·대용량 조회)는 504 Gateway Timeout 이 납니다.` });
	const dropped = servers.flatMap((s) => s.dropped);
	if (dropped.length) out.push({ level: 'info', text: `HAProxy 에 없는 nginx 매개변수를 뺐습니다: ${dropped.join(', ')} (HAProxy 는 헬스체크가 fall 번 연속 실패하면 빼고 rise 번 성공하면 되돌림)` });
	if (servers.length > 1 && o.healthPath.trim()) out.push({ level: 'info', text: `헬스체크 ${o.healthPath.trim()} 가 2xx·3xx 가 아니면 그 서버로 보내지 않습니다. 모두 떨어지면 503 이 나니 Actuator 를 열었는지 확인하세요.` });
	if (servers.length > 1 && o.balance !== 'ip_hash') out.push({ level: 'info', text: '백엔드가 여럿이면 세션(HttpSession)이 서버마다 따로입니다. Spring Session(Redis)을 쓰거나 「같은 사용자는 같은 서버」를 고르세요.' });
	if (servers.length > 1 && o.balance === 'ip_hash') out.push({ level: 'info', text: `IP 대신 ${ident(o.name)}_route 쿠키로 같은 서버에 붙입니다 (회사 NAT 뒤 여러 사람이 한 서버에 몰리지 않음). 그 서버가 죽으면 다른 서버로 갑니다.` });
	if (o.mode === 'spa') out.push({ level: 'info', text: `HAProxy 는 파일을 직접 주지 못해 프론트엔드 빌드 결과는 ${o.frontUrl.trim()} 의 웹 서버(nginx·Caddy 등)가 줍니다. 해시 파일 캐시·index.html 로 돌리기는 그쪽에서.` });
	if (o.layout === 'docker' && servers.some((s) => /^(127\.|localhost|\[::1\])/.test(s.addr))) out.push({ level: 'info', text: 'Docker 안에서 127.0.0.1 은 HAProxy 컨테이너 자신입니다. 같은 compose 의 서비스 이름(app:8080)이나 host.docker.internal 을 쓰세요.' });
	if (o.hsts) out.push({ level: 'warning', text: 'HSTS 는 되돌리기 어렵습니다 (브라우저가 1년간 기억). 모든 서브도메인이 HTTPS 인지 확인하세요.' });
	return out;
}
