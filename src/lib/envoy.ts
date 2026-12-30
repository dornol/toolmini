/**
 * Spring Boot 앞 Envoy 리버스 프록시 설정(envoy.yaml, 정적 v3 bootstrap) 만들기. 입력은 nginx 설정 만들기와 같은 폼(NginxOptions)에 프론트엔드 주소·헬스체크 경로.
 * Envoy 는 파일을 주지 못하므로 SPA 는 프론트엔드 웹 서버로 넘기고, Let's Encrypt 는 직접 받지 못해 certbot(standalone)으로 받는다.
 * 실제 Envoy 1.39·1.36 에서 확인한 것 (tests/docker/envoy.test.mjs).
 */
import { validate as nginxValidate, type NginxOptions, type Check } from './nginx';

export type EnvoyOptions = NginxOptions & {
	/** mode=spa: 정적 파일을 줄 프론트엔드 웹 서버 (host:port) */
	frontUrl: string;
	/** 백엔드가 여럿일 때 살아 있는지 볼 경로, 비우면 응답 오류(5xx 연속)로만 뺌 */
	healthPath: string;
	/** Envoy 이미지 판 (명령 안내용) */
	image: string;
};

export const CONFIG_PATH = '/etc/envoy/envoy.yaml';
export const IMAGE = 'envoyproxy/envoy:v1.39-latest';

export const DEFAULTS: EnvoyOptions = {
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
	frontUrl: '127.0.0.1:3000',
	healthPath: '/actuator/health',
	image: IMAGE
};

export class EnvoyError extends Error {}

const ident = (s: string) => s.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'app';
const locPath = (p: string) => {
	const t = p.trim();
	if (!t) return '';
	const a = t.startsWith('/') ? t : '/' + t;
	return a.endsWith('/') ? a : a + '/';
};
const firstDomain = (o: NginxOptions) => o.domains.find((d) => d && d !== '_' && !d.startsWith('*')) ?? 'example.com';
const seconds = (v: string) => {
	const m = /^(\d+)(ms|s|m|h)?$/.exec(v.trim());
	if (!m) return null;
	const n = +m[1];
	return { ms: n / 1000, s: n, m: n * 60, h: n * 3600 }[(m[2] ?? 's') as 'ms' | 's' | 'm' | 'h'];
};

export function validate(o: EnvoyOptions): string[] {
	const errs = nginxValidate(o);
	if (o.mode === 'spa' && !/^[\w.-]+:\d{1,5}$/.test(o.frontUrl.trim())) errs.push('프론트엔드 웹 서버는 host:port 형식으로 (예: 127.0.0.1:3000)');
	if (o.healthPath.trim() && !o.healthPath.trim().startsWith('/')) errs.push('헬스체크 경로는 / 로 시작');
	return errs;
}

export type Endpoint = { addr: { host: string; port: number } | { pipe: string }; weight?: number; backup: boolean; maxFails?: number; failTimeoutS?: number; dropped: string[] };
/** nginx 형식 한 줄 → Envoy 끝점: weight → load_balancing_weight, backup → priority 1, max_fails·fail_timeout → 이상 감지, unix:/x → pipe */
export function endpoint(line: string): Endpoint {
	const [a, ...ps] = line.trim().split(/\s+/);
	let addr: Endpoint['addr'];
	if (a.startsWith('unix:')) addr = { pipe: a.slice(5) };
	else {
		const m = /^\[?(.+?)\]?:(\d+)$/.exec(a);
		addr = m ? { host: m[1], port: +m[2] } : { host: a, port: 80 };
	}
	const e: Endpoint = { addr, backup: false, dropped: [] };
	for (const p of ps) {
		const [k, v] = p.split('=');
		if (k === 'weight') e.weight = Math.max(1, Number(v));
		else if (k === 'backup') e.backup = true;
		else if (k === 'max_fails') e.maxFails = Math.max(1, Number(v));
		else if (k === 'fail_timeout' && seconds(v ?? '') !== null) e.failTimeoutS = Math.max(1, Math.round(seconds(v)!));
		else e.dropped.push(p);
	}
	return e;
}

// ── 작은 YAML 쓰개: 객체·배열·글자·숫자·참거짓. 키가 # 로 시작하면 그 값이 주석 줄 ──
type Y = string | number | boolean | Y[] | { [k: string]: Y };
const PLAIN = /^[A-Za-z_/][\w./*-]*$/;
const scalar = (v: string | number | boolean) => (typeof v === 'string' ? (PLAIN.test(v) && !/^(true|false|yes|no|null|on|off|y|n|~)$/i.test(v) ? v : JSON.stringify(v)) : String(v));
let cn = 0;
/** 주석: obj 안에 { ...c('설명') } 로 넣는다 */
export const c = (text: string): Record<string, string> => ({ [`#${++cn}`]: text });
function yaml(v: Y, ind = ''): string[] {
	if (Array.isArray(v)) {
		if (!v.length) return [`${ind}[]`];
		return v.flatMap((x) => {
			if (x !== null && typeof x === 'object') {
				const inner = yaml(x, ind + '  ');
				return [`${ind}- ${inner[0].slice(ind.length + 2)}`, ...inner.slice(1)];
			}
			return [`${ind}- ${scalar(x)}`];
		});
	}
	if (typeof v === 'object') {
		const out: string[] = [];
		for (const [k, x] of Object.entries(v)) {
			if (k.startsWith('#')) out.push(...String(x).split('\n').map((l) => `${ind}# ${l}`));
			else if (x !== null && typeof x === 'object' && (Array.isArray(x) ? x.length : Object.keys(x).length)) out.push(`${ind}${scalar(k)}:`, ...yaml(x, Array.isArray(x) ? ind : ind + '  '));
			else if (x !== null && typeof x === 'object') out.push(`${ind}${scalar(k)}: ${Array.isArray(x) ? '[]' : '{}'}`);
			else out.push(`${ind}${scalar(k)}: ${scalar(x as string | number | boolean)}`);
		}
		// 주석이 첫 줄이면 배열 항목 "- " 뒤에 주석이 오지 않게 빈 키를 앞에 두지 않는다: 주석은 항목의 두 번째 줄부터 쓰도록 만든다
		return out;
	}
	return [`${ind}${scalar(v)}`];
}
export const toYaml = (v: Y) => yaml(v).join('\n') + '\n';

const T = (name: string) => `type.googleapis.com/${name}`;
const sock = (address: string, port: number) => ({ socket_address: { address, port_value: port } });
const isIp = (h: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');

function cluster(name: string, eps: Endpoint[], opts: { lb?: string; health?: string; multi?: boolean; http2?: boolean } = {}): Y {
	const groups = [eps.filter((e) => !e.backup), eps.filter((e) => e.backup)].filter((g) => g.length);
	const dns = eps.some((e) => 'host' in e.addr && !isIp(e.addr.host));
	const cl: Record<string, Y> = {
		name,
		connect_timeout: '5s',
		...(dns ? { ...c('도메인 이름은 DNS 로 찾는다 (바뀌면 따라감)'), type: 'STRICT_DNS', dns_lookup_family: 'V4_PREFERRED' } : { type: 'STATIC' }),
		...(opts.lb && opts.lb !== 'ROUND_ROBIN' ? { lb_policy: opts.lb } : {}),
		load_assignment: {
			cluster_name: name,
			endpoints: groups.map((g, pri) => ({
				...(pri ? { ...c('backup: 위 서버가 모두 빠졌을 때만'), priority: 1 } : {}),
				lb_endpoints: g.map((e) => ({
					endpoint: { address: 'pipe' in e.addr ? { pipe: { path: e.addr.pipe } } : sock(e.addr.host, e.addr.port) },
					...(e.weight && e.weight !== 1 ? { load_balancing_weight: e.weight } : {})
				}))
			}))
		}
	};
	if (opts.multi) {
		const maxFails = Math.max(...eps.map((e) => e.maxFails ?? 0)) || 3;
		const failT = Math.max(...eps.map((e) => e.failTimeoutS ?? 0)) || 30;
		if (opts.health)
			cl.health_checks = [
				{
					...c(`10초마다 ${opts.health} 가 2xx 인지 본다 (Spring Actuator 가 없으면 지울 것)`),
					timeout: '3s',
					interval: '10s',
					unhealthy_threshold: maxFails,
					healthy_threshold: 1,
					http_health_check: { path: opts.health }
				}
			];
		cl.outlier_detection = { ...c(`502·503·504 가 ${maxFails}번 이어지면 ${failT}초 동안 뺀다`), consecutive_gateway_failure: maxFails, enforcing_consecutive_gateway_failure: 100, consecutive_5xx: 1000, base_ejection_time: `${failT}s`, max_ejection_percent: 100 };
	}
	return cl;
}

export function build(o: EnvoyOptions): string {
	const errs = validate(o);
	if (errs.length) throw new EnvoyError(errs.join('\n'));
	cn = 0;
	const name = ident(o.name);
	const be = `${name}_backend`;
	const tls = o.tls !== 'none';
	const eps = o.upstreams.filter(Boolean).map(endpoint);
	const multi = eps.length > 1;
	const sticky = multi && o.balance === 'ip_hash';
	const domains = o.domains.filter(Boolean).some((d) => d === '_') ? ['*'] : o.domains.filter(Boolean);
	const api = locPath(o.apiPrefix) || '/api/';
	const cert = o.tls === 'letsencrypt' ? { chain: `/etc/letsencrypt/live/${firstDomain(o)}/fullchain.pem`, key: `/etc/letsencrypt/live/${firstDomain(o)}/privkey.pem` } : { chain: o.certPath.trim(), key: o.keyPath.trim() };

	const backendRoute = (): Record<string, Y> => ({
		cluster: be,
		...c(`이 시간 안에 응답이 끝나지 않으면 504`),
		timeout: `${o.readTimeoutS}s`,
		...(multi ? { retry_policy: { ...c('연결이 안 되거나 끊기면 다른 서버로 다시 (요청을 보낸 뒤의 실패는 다시 보내지 않음)'), retry_on: 'connect-failure,reset-before-request', num_retries: 2 } } : {}),
		...(sticky ? { hash_policy: [{ ...c(`같은 사용자는 같은 서버: ${name}_route 쿠키가 없으면 Envoy 가 만들어 준다`), cookie: { name: `${name}_route`, ttl: '0s', path: '/', attributes: [{ name: 'HttpOnly' }, ...(tls ? [{ name: 'Secure' }] : [])] } }] } : {})
	});
	const appRoutes = (): Y[] => {
		const r: Y[] = [];
		if (o.tls === 'letsencrypt') r.push({ ...c("Let's Encrypt 인증: certbot certonly --standalone --http-01-port 8888 이 받는다"), match: { prefix: '/.well-known/acme-challenge/' }, route: { cluster: 'acme_challenge' } });
		if (o.mode === 'spa') r.push({ match: { prefix: api }, route: backendRoute() }, { ...c('나머지(프론트엔드 빌드 결과)는 프론트엔드 웹 서버로'), match: { prefix: '/' }, route: { cluster: `${name}_front` } });
		else r.push({ match: { prefix: '/' }, route: backendRoute() });
		return r;
	};
	const respHeaders = (https: boolean): Y[] => {
		const h: [string, string][] = [];
		if (https && o.hsts) h.push(['strict-transport-security', 'max-age=31536000; includeSubDomains']);
		if (o.securityHeaders) h.push(['x-content-type-options', 'nosniff'], ['x-frame-options', 'SAMEORIGIN'], ['referrer-policy', 'strict-origin-when-cross-origin']);
		return h.map(([key, value]) => ({ header: { key, value }, append_action: 'OVERWRITE_IF_EXISTS_OR_ADD' }));
	};
	const vhost = (https: boolean, redirectOnly: boolean): Y => {
		const routes: Y[] = redirectOnly
			? [
					...(o.tls === 'letsencrypt' ? [{ ...c("Let's Encrypt 인증은 http 로 받는다"), match: { prefix: '/.well-known/acme-challenge/' }, route: { cluster: 'acme_challenge' } }] : []),
					{ match: { prefix: '/' }, redirect: { https_redirect: true, response_code: 'MOVED_PERMANENTLY' } }
				]
			: appRoutes();
		const rh = respHeaders(https);
		return {
			name,
			domains,
			routes,
			...(redirectOnly
				? {}
				: {
						request_headers_to_add: [
							{ ...c('원래 Host·클라이언트 IP 를 Spring 에. X-Forwarded-For 는 Envoy 가 밖에서 온 값 뒤에 덧붙이므로 클라이언트 IP 하나로 덮어쓴다 (X-Forwarded-Proto 는 Envoy 가 새로 씀)'), header: { key: 'x-forwarded-for', value: '%DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT%' }, append_action: 'OVERWRITE_IF_EXISTS_OR_ADD' },
							{ header: { key: 'x-forwarded-host', value: '%REQ(:AUTHORITY)%' }, append_action: 'OVERWRITE_IF_EXISTS_OR_ADD' },
							{ header: { key: 'x-real-ip', value: '%DOWNSTREAM_REMOTE_ADDRESS_WITHOUT_PORT%' }, append_action: 'OVERWRITE_IF_EXISTS_OR_ADD' }
						],
						...c('Envoy 가 붙이는 x-envoy-external-address 도 백엔드에 보내지 않는다'),
						request_headers_to_remove: ['x-envoy-external-address'],
						...(rh.length ? { response_headers_to_add: rh } : {}),
						...(o.securityHeaders ? { response_headers_to_remove: ['x-powered-by'] } : {})
					})
		};
	};
	const routerFilter: Y = { name: 'envoy.filters.http.router', typed_config: { '@type': T('envoy.extensions.filters.http.router.v3.Router'), ...c('x-envoy-* 머리를 백엔드에 보내지 않는다'), suppress_envoy_headers: true } };
	const filters = (redirectOnly: boolean): Y[] => {
		const f: Y[] = [];
		if (!redirectOnly && o.maxBodyMB > 0)
			f.push({
				...c(`업로드 최대 ${o.maxBodyMB}MB: 본문을 다 받아 본 뒤 넘기므로 chunked 업로드도 413. Spring 의 max-request-size 와 맞출 것`),
				name: 'envoy.filters.http.buffer',
				typed_config: { '@type': T('envoy.extensions.filters.http.buffer.v3.Buffer'), max_request_bytes: o.maxBodyMB * 1024 * 1024 }
			});
		if (!redirectOnly && o.gzip)
			f.push({
				name: 'envoy.filters.http.compressor',
				typed_config: {
					'@type': T('envoy.extensions.filters.http.compressor.v3.Compressor'),
					response_direction_config: { common_config: { content_type: ['text/html', 'text/plain', 'text/css', 'application/json', 'application/javascript', 'text/xml', 'application/xml', 'image/svg+xml'] } },
					compressor_library: { name: 'gzip', typed_config: { '@type': T('envoy.extensions.compression.gzip.compressor.v3.Gzip') } }
				}
			});
		f.push(routerFilter);
		return f;
	};
	const hcm = (prefix: string, https: boolean, redirectOnly: boolean): Y => ({
		name: 'envoy.filters.network.http_connection_manager',
		typed_config: {
			'@type': T('envoy.extensions.filters.network.http_connection_manager.v3.HttpConnectionManager'),
			stat_prefix: prefix,
			codec_type: 'AUTO',
			...c('클라이언트 IP 로 X-Forwarded-For 를 새로 쓰고 X-Forwarded-Proto 를 붙인다 (밖에서 온 값은 믿지 않음)'),
			use_remote_address: true,
			...c('Host 의 :포트 는 떼고 domains 와 맞춘다'),
			strip_any_host_port: true,
			...(o.securityHeaders ? { ...c('응답의 Server 머리 (Envoy 는 기본으로 server: envoy)'), server_header_transformation: 'PASS_THROUGH' } : {}),
			...c('요청 머리를 다 받기까지 (느리게 보내는 공격 막기)'),
			request_headers_timeout: '10s',
			...(redirectOnly
				? {}
				: {
						...c('WebSocket 업그레이드를 넘긴다. 업그레이드는 router 만 거친다 (buffer 필터가 끝나지 않는 본문을 기다려 멈추지 않게)'),
						upgrade_configs: [{ upgrade_type: 'websocket', filters: [routerFilter] }]
					}),
			...(o.accessLog ? { access_log: [{ name: 'envoy.access_loggers.stdout', typed_config: { '@type': T('envoy.extensions.access_loggers.stream.v3.StdoutAccessLog') } }] } : {}),
			http_filters: filters(redirectOnly),
			route_config: { name: `${prefix}_routes`, virtual_hosts: [vhost(https, redirectOnly)] }
		}
	});

	const listeners: Y[] = [];
	listeners.push({ name: 'http', address: sock('0.0.0.0', 80), filter_chains: [{ filters: [hcm('http', false, tls && o.redirectHttp)] }] });
	if (tls)
		listeners.push({
			name: 'https',
			address: sock('0.0.0.0', 443),
			filter_chains: [
				{
					filters: [hcm('https', true, false)],
					transport_socket: {
						name: 'envoy.transport_sockets.tls',
						typed_config: {
							'@type': T('envoy.extensions.transport_sockets.tls.v3.DownstreamTlsContext'),
							common_tls_context: {
								...c('TLS 1.2 이상만'),
								tls_params: { tls_minimum_protocol_version: 'TLSv1_2' },
								alpn_protocols: o.http2 ? ['h2', 'http/1.1'] : ['http/1.1'],
								tls_certificates: [{ certificate_chain: { filename: cert.chain }, private_key: { filename: cert.key } }]
							}
						}
					}
				}
			]
		});

	const clusters: Y[] = [cluster(be, eps, { lb: sticky ? 'RING_HASH' : o.balance === 'least_conn' && multi ? 'LEAST_REQUEST' : 'ROUND_ROBIN', health: multi ? o.healthPath.trim() : '', multi })];
	if (o.mode === 'spa') clusters.push(cluster(`${name}_front`, [endpoint(o.frontUrl.trim())]));
	if (o.tls === 'letsencrypt') clusters.push(cluster('acme_challenge', [endpoint('127.0.0.1:8888')]));

	const dropped = eps.flatMap((e) => e.dropped);
	const head = [
		`# Envoy 설정: ${o.name || name}`,
		`# 넣을 곳: ${CONFIG_PATH} (파일 전체) · 확인: envoy --mode validate -c ${CONFIG_PATH} · 바꾸면 다시 띄운다 (정적 설정)`,
		...(dropped.length ? [`# Envoy 에 없는 nginx 매개변수라 뺐음: ${dropped.join(', ')}`] : [])
	];
	return head.join('\n') + '\n' + toYaml({ static_resources: { listeners, clusters } });
}

/** 띄우는 명령: 80·443 을 열려면 root 로 (이미지 기본은 envoy 사용자) */
export function runCommand(o: EnvoyOptions): string {
	const tls = o.tls !== 'none';
	const vols = [`-v ./envoy.yaml:${CONFIG_PATH}:ro`];
	if (o.tls === 'letsencrypt') vols.push('-v /etc/letsencrypt:/etc/letsencrypt:ro');
	else if (tls) vols.push(`-v ${o.certPath.trim()}:${o.certPath.trim()}:ro`, `-v ${o.keyPath.trim()}:${o.keyPath.trim()}:ro`);
	return [`docker run -d --name envoy --restart unless-stopped -e ENVOY_UID=0 --network host \\`, `  ${vols.join(' ')} \\`, `  ${o.image}`].join('\n');
}

/** Spring Boot 쪽에 맞출 설정 */
export function springConfig(o: EnvoyOptions): string {
	const lines = [
		'server:',
		'  # Envoy 가 보낸 X-Forwarded-* 를 믿어 redirect·request.getScheme()·로그 IP 가 원래 요청 기준이 되게',
		'  forward-headers-strategy: native',
		'  tomcat:',
		'    remoteip:',
		'      # Envoy 가 같은 기계·사설망에 있을 때 (기본값이 사설 대역을 포함). 다른 곳이면 그 IP 를 정규식으로',
		'      internal-proxies: 10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|192\\.168\\.\\d{1,3}\\.\\d{1,3}|172\\.(1[6-9]|2[0-9]|3[0-1])\\.\\d{1,3}\\.\\d{1,3}|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|0:0:0:0:0:0:0:1|::1'
	];
	if (o.maxBodyMB > 0) lines.push('spring:', '  servlet:', '    multipart:', `      max-file-size: ${o.maxBodyMB}MB`, `      max-request-size: ${o.maxBodyMB}MB`);
	if (o.mode === 'spa' && o.apiPrefix && locPath(o.apiPrefix) !== '/') lines.push(`# Envoy 가 ${locPath(o.apiPrefix)} 를 그대로 넘기므로 컨트롤러 경로도 ${locPath(o.apiPrefix)} 로 시작`);
	return lines.join('\n');
}

export function checks(o: EnvoyOptions): Check[] {
	const out: Check[] = [];
	const eps = o.upstreams.filter(Boolean).map(endpoint);
	const domains = o.domains.filter((d) => d && d !== '_');
	if (o.tls === 'none') out.push({ level: 'warning', text: 'HTTPS 없이 운영하면 로그인·쿠키가 평문으로 오갑니다. 사내망이 아니면 HTTPS 를 켜세요.' });
	if (o.tls === 'letsencrypt')
		out.push({
			level: 'info',
			text: `인증서 발급: certbot certonly --standalone --http-01-port 8888 ${domains.map((d) => `-d ${d}`).join(' ')} --deploy-hook 'docker restart envoy' (Envoy 는 인증서를 직접 받지 않습니다. 처음엔 인증서가 없어 Envoy 가 뜨지 않으니 https 리스너를 빼고 띄워 발급한 뒤 넣으세요)`
		});
	if (o.tls === 'files') out.push({ level: 'info', text: `인증서 파일은 띄울 때 읽습니다. 바꾸면 Envoy 를 다시 띄우세요 (docker restart envoy).` });
	if (o.maxBodyMB > 0) out.push({ level: 'info', text: `업로드가 ${o.maxBodyMB}MB 를 넘으면 413 입니다 (chunked 포함). Envoy 가 본문을 메모리에 다 받은 뒤 넘기므로, 큰 파일을 자주 올리면 한도를 넉넉히 잡지 말고 직접 업로드(S3 presigned URL 등)를 고려하세요.` });
	if (o.readTimeoutS < 30) out.push({ level: 'info', text: `응답이 ${o.readTimeoutS}초를 넘는 API(엑셀 생성·대용량 조회)는 504 Gateway Timeout 이 납니다.` });
	const dropped = eps.flatMap((e) => e.dropped);
	if (dropped.length) out.push({ level: 'info', text: `Envoy 에 없는 nginx 매개변수를 뺐습니다: ${dropped.join(', ')}` });
	if (eps.length > 1 && o.healthPath.trim()) out.push({ level: 'info', text: `헬스체크 ${o.healthPath.trim()} 가 2xx 가 아니면 그 서버로 보내지 않습니다. 모두 떨어지면 503 이 나니 Actuator 를 열었는지 확인하세요.` });
	if (eps.length > 1 && o.balance !== 'ip_hash') out.push({ level: 'info', text: '백엔드가 여럿이면 세션(HttpSession)이 서버마다 따로입니다. Spring Session(Redis)을 쓰거나 「같은 사용자는 같은 서버」를 고르세요.' });
	if (eps.length > 1 && o.balance === 'ip_hash') out.push({ level: 'info', text: `IP 대신 ${ident(o.name)}_route 쿠키로 같은 서버에 붙입니다 (회사 NAT 뒤 여러 사람이 한 서버에 몰리지 않음). 서버가 빠지면 일부 사용자가 다른 서버로 옮겨집니다.` });
	if (o.mode === 'spa') out.push({ level: 'info', text: `Envoy 는 파일을 직접 주지 못해 프론트엔드 빌드 결과는 ${o.frontUrl.trim()} 의 웹 서버(nginx·Caddy 등)가 줍니다. 해시 파일 캐시·index.html 로 돌리기는 그쪽에서.` });
	out.push({ level: 'info', text: 'WebSocket 은 모든 경로에서 넘기지만, 5분 동안 아무것도 오가지 않으면 Envoy 가 끊습니다 (stream_idle_timeout). 클라이언트가 그보다 자주 ping 을 보내게 하세요.' });
	if (eps.some((e) => 'host' in e.addr && /^(127\.|localhost)/.test(e.addr.host))) out.push({ level: 'info', text: '127.0.0.1 백엔드는 --network host 로 띄울 때만 닿습니다. compose 로 띄우면 서비스 이름(app:8080)을 쓰세요.' });
	if (o.hsts) out.push({ level: 'warning', text: 'HSTS 는 되돌리기 어렵습니다 (브라우저가 1년간 기억). 모든 서브도메인이 HTTPS 인지 확인하세요.' });
	return out;
}
