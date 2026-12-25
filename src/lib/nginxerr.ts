/**
 * nginx error.log · nginx -t 읽기 (/nginx 오류 로그 탭): 502·504·413·403 이 왜 났나.
 * 정답: tests/fixtures/nginxerr/make.sh 가 app.conf 의 경로마다 정한 오류를 실제 nginx (1.24·1.26·1.28·mainline alpine, 1.28 debian) 에서 일으켜
 * 받은 error.log 와 그 요청의 응답 코드(curl), 망가진 설정의 nginx -t
 *  - 줄: 「2026/12/25 10:16:34 [error] 27#27: *1 connect() failed (111: Connection refused) while connecting to upstream, client: …, server: …, request: "GET /x HTTP/1.1", upstream: "http://…", host: "…"」
 *  - 오류 문구의 괄호 안은 C 라이브러리 말: musl 은 「110: Operation timed out」, glibc 는 「110: Connection timed out」
 *  - nginx -t: 「nginx: [emerg] unknown directive "proxy_passs" in /etc/nginx/conf.d/app.conf:13」
 *  - server_name 줄 끝의 ; 를 빠뜨리면 다음 줄까지 이름이 되어 [warn] server name "/srv/www" has suspicious symbols (검사는 통과)
 */
import type { Hint } from './gclog';

export type NgEvent = {
	time: string;
	level: string;
	pid: number;
	conn: number | null;
	msg: string;
	kind: string | null;
	client: string | null;
	server: string | null;
	request: string | null;
	upstream: string | null;
	host: string | null;
	/** [emerg] … in 파일:줄 */
	at: string | null;
};

type Kind = { id: string; re: RegExp; status: number | null; level: Hint['level']; title: string; body: string };
// 먼저 맞는 것: 권한은 open()·connect() 를 나눈다
export const KINDS: Kind[] = [
	{ id: 'refused', re: /connect\(\) failed \(111: [^)]*\) while connecting to upstream/, status: 502, level: 'error', title: '백엔드가 연결을 거부 (502)', body: 'proxy_pass 의 주소·포트에서 아무도 듣지 않습니다: 앱이 죽었거나, 다른 포트에서 듣거나, 아직 뜨는 중입니다. 백엔드 서버에서 ss -ltnp 로 그 포트를 보세요. nginx 가 컨테이너 안이면 127.0.0.1 은 nginx 컨테이너 자신입니다 (서비스 이름이나 host.docker.internal).' },
	{ id: 'connect-timeout', re: /upstream timed out \(110: [^)]*\) while connecting to upstream/, status: 504, level: 'error', title: '백엔드에 연결하다 시간 초과 (504)', body: 'TCP 연결 자체가 안 됩니다: 방화벽·보안 그룹·잘못된 IP·백엔드 서버가 꺼짐. proxy_connect_timeout(기본 60초) 을 늘려도 소용없습니다. nginx 서버에서 nc -vz <주소> <포트> 로 보세요.' },
	{ id: 'read-timeout', re: /upstream timed out \(110: [^)]*\) while (?:reading response header|reading upstream)/, status: 504, level: 'error', title: '백엔드가 제때 답하지 않음 (504)', body: '연결은 됐는데 proxy_read_timeout(기본 60초) 안에 응답이 오지 않았습니다. 그 요청이 정말 오래 걸리는지(느린 쿼리·외부 호출·스레드 풀 고갈) 앱 쪽에서 보세요. 오래 걸리는 게 정상인 경로만 location 에서 proxy_read_timeout 을 늘립니다.' },
	{ id: 'premature', re: /upstream prematurely closed connection while reading/, status: 502, level: 'error', title: '백엔드가 응답 도중 연결을 끊음 (502)', body: '앱이 요청을 받다 죽었거나(OOM·재시작), 앱의 keep-alive 시간이 nginx 보다 짧아 묵은 연결을 닫았습니다. upstream 에 keepalive 를 쓰면 proxy_http_version 1.1 과 proxy_set_header Connection "" 이 필요하고, 앱의 keep-alive timeout 을 nginx 보다 길게 둡니다.' },
	{ id: 'reset', re: /\(104: Connection reset by peer\) while (?:reading|sending)/, status: 502, level: 'error', title: '백엔드가 연결을 RST 로 끊음 (502)', body: '앱이 연결을 강제로 닫았습니다 (죽음·accept 대기열 넘침·keep-alive 끝난 연결 재사용). 같은 시각의 앱 로그와 재시작 여부를 보세요.' },
	{ id: 'bigheader', re: /upstream sent too big header while reading response header/, status: 502, level: 'error', title: '백엔드 응답 헤더가 버퍼보다 큼 (502)', body: 'proxy_buffer_size(기본 4k·8k) 를 넘는 헤더 — 큰 Set-Cookie·JWT·리다이렉트 URL. proxy_buffer_size 16k; proxy_buffers 8 16k; 로 늘리거나 헤더를 줄이세요.' },
	{ id: 'nolive', re: /no live upstreams while connecting to upstream/, status: 502, level: 'error', title: 'upstream 의 서버가 모두 죽음으로 표시됨 (502)', body: '앞선 실패로 서버마다 max_fails 를 채워 fail_timeout(기본 10초) 동안 보내지 않습니다. 이 줄 앞의 실제 실패(거부·시간 초과)를 고치세요.' },
	{ id: 'disabled', re: /upstream server temporarily disabled while/, status: null, level: 'info', title: 'upstream 서버를 잠시 뺌 (max_fails)', body: '실패가 max_fails 에 닿아 fail_timeout 동안 그 서버로 보내지 않습니다. 모든 서버가 빠지면 「no live upstreams」 로 502 가 됩니다.' },
	{ id: 'toolarge', re: /client intended to send too large body: \d+ bytes/, status: 413, level: 'warning', title: '요청 본문이 client_max_body_size 보다 큼 (413)', body: 'client_max_body_size(기본 1m) 를 server 나 location 에 늘리세요 (예: client_max_body_size 20m;). Spring Boot 도 spring.servlet.multipart.max-file-size·max-request-size 를 함께 맞춥니다.' },
	{ id: 'perm-connect', re: /connect\(\) to \S+ failed \(13: Permission denied\) while connecting to upstream/, status: 502, level: 'error', title: '백엔드 연결이 권한으로 막힘 (13, 502)', body: 'RHEL·Rocky 의 SELinux 가 nginx 의 바깥 연결을 막습니다: sudo setsebool -P httpd_can_network_connect 1. unix 소켓이면 그 파일의 권한을 보세요.' },
	{ id: 'perm-open', re: /open\(\) "[^"]+" failed \(13: Permission denied\)/, status: 403, level: 'warning', title: '파일을 읽을 권한이 없음 (403)', body: 'nginx 워커 사용자(user 지시자, 흔히 nginx·www-data)가 그 파일을 읽고, 가는 길의 모든 폴더에 들어갈(x) 수 있어야 합니다: namei -l <경로>. SELinux 면 chcon -R -t httpd_sys_content_t <폴더>.' },
	{ id: 'notfound', re: /open\(\) "[^"]+" failed \(2: No such file or directory\)/, status: 404, level: 'info', title: '없는 파일 (404)', body: 'root·alias 가 가리키는 곳에 그 파일이 없습니다. favicon.ico·robots.txt 같은 것은 흔한 잡음이고, 많으면 log_not_found off; 로 끌 수 있습니다. alias 는 location 끝 / 와 맞춰야 합니다.' },
	{ id: 'dirindex', re: /directory index of "[^"]+" is forbidden/, status: 403, level: 'warning', title: '폴더에 index 파일이 없음 (403)', body: 'index.html 이 없는 폴더를 열었습니다. SPA 면 try_files $uri $uri/ /index.html; 로, 목록을 보이려면 autoindex on; (공개 서버에선 권하지 않음).' },
	{ id: 'cycle', re: /rewrite or internal redirection cycle/, status: 500, level: 'error', title: '내부 이동이 끝없이 돎 (500)', body: 'try_files 의 마지막 대상(흔히 /index.html)도 없어서 다시 같은 location 으로 돕니다. 그 파일이 root 아래에 있는지, 마지막 대상을 =404 로 둘지 보세요.' },
	{ id: 'limit', re: /limiting requests, excess: [\d.]+ by zone "[^"]+"/, status: 503, level: 'warning', title: 'limit_req 로 요청을 막음 (503)', body: '정한 속도보다 빨리 온 요청입니다. 정상 사용자라면 rate·burst 를 늘리고 nodelay 를 보세요. 응답 코드는 limit_req_status 429; 로 바꾸는 게 좋습니다.' },
	{ id: 'limitconn', re: /limiting connections by zone "[^"]+"/, status: 503, level: 'warning', title: 'limit_conn 으로 연결을 막음 (503)', body: '한 주소의 동시 연결이 한도를 넘었습니다.' },
	{ id: 'workers', re: /worker_connections are not enough/, status: null, level: 'error', title: 'worker_connections 가 모자람', body: 'events { worker_connections 4096; } 처럼 늘리고, 열린 파일 한도도 worker_rlimit_nofile 로 같이 올리세요 (프록시는 요청 하나에 연결 둘).' },
	{ id: 'nofile', re: /\(24: Too many open files\)/, status: null, level: 'error', title: '열린 파일 한도에 닿음 (24)', body: 'worker_rlimit_nofile 65535; 와 systemd 의 LimitNOFILE= 를 올리세요.' },
	{ id: 'resolve', re: /could not be resolved \(\d+: [^)]*\)|no resolver defined to resolve/, status: 502, level: 'error', title: '백엔드 이름을 풀지 못함 (502)', body: 'proxy_pass 에 변수를 쓰면 시작할 때가 아니라 요청마다 이름을 풀어 resolver 지시자가 필요합니다 (Docker: resolver 127.0.0.11 valid=10s;, Kubernetes: kube-dns 의 IP).' },
	{ id: 'ssl', re: /SSL_do_handshake\(\) failed|SSL_read\(\) failed|peer closed connection in SSL handshake/, status: 502, level: 'error', title: 'TLS 핸드셰이크 실패', body: 'https 백엔드라면 proxy_ssl_server_name on; (SNI) 과 proxy_ssl_protocols 를, 클라이언트 쪽이면 ssl_protocols·인증서 체인을 보세요.' },
	{ id: 'emerg', re: /^(?:unknown directive|host not found in upstream|duplicate location|bind\(\) to .* failed|unexpected |invalid number of arguments|"[\w_]+" directive is not allowed here|directive "[^"]+" is not terminated)/, status: null, level: 'error', title: '설정 오류로 nginx 가 뜨지 않음', body: '' },
	{ id: 'suspicious', re: /^server name "[^"]+" has suspicious symbols/, status: null, level: 'warning', title: 'server_name 에 이상한 글자', body: '' }
];

const LINE = /(\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d) \[(emerg|alert|crit|error|warn|notice|info|debug)\] (\d+)#\d+: (?:\*(\d+) )?(.*)$/;
const TEST = /^nginx: \[(emerg|alert|crit|error|warn)\] (.*)$/;

export function isNginxError(text: string): boolean {
	const lines = text.slice(0, 20000).split(/\r?\n/);
	return lines.filter((l) => LINE.test(l) || TEST.test(l)).length >= Math.min(2, lines.filter((l) => l.trim()).length) && lines.some((l) => LINE.test(l) || TEST.test(l));
}

function context(rest: string) {
	const ctx: Record<string, string> = {};
	for (const m of rest.matchAll(/(client|server|request|upstream|host|referrer|subrequest): ("(?:[^"\\]|\\.)*"|[^,]*)/g)) ctx[m[1]] = m[2].replace(/^"|"$/g, '');
	return ctx;
}

export function parseNginxError(text: string): NgEvent[] {
	const out: NgEvent[] = [];
	const seen = new Set<string>();
	for (const raw of text.split(/\r?\n/)) {
		const m = LINE.exec(raw);
		const t = m ? null : TEST.exec(raw);
		if (!m && !t) continue;
		const body = m ? m[5] : t![2];
		// nginx -t 는 같은 말을 시각 있는 줄과 「nginx: [emerg] …」 로 두 번 찍는다: 뒤의 것만 버림 (시각 있는 줄끼리 같은 말은 정말 되풀이된 것)
		const key = `${m?.[2] ?? t![1]} ${body}`;
		if (t && seen.has(key)) continue;
		seen.add(key);
		const i = body.indexOf(', client: ');
		const msg = (i >= 0 ? body.slice(0, i) : body).trim();
		const ctx = i >= 0 ? context(body.slice(i)) : {};
		const at = / in (\/\S+:\d+)$/.exec(msg)?.[1] ?? null;
		out.push({
			time: m?.[1] ?? '',
			level: m?.[2] ?? t![1],
			pid: m ? +m[3] : 0,
			conn: m?.[4] ? +m[4] : null,
			msg,
			kind: KINDS.find((k) => k.re.test(msg))?.id ?? null,
			client: ctx.client ?? null,
			server: ctx.server ?? null,
			request: ctx.request ?? null,
			upstream: ctx.upstream ?? null,
			host: ctx.host ?? null,
			at
		});
	}
	return out;
}

/** 요청 줄의 경로 (쿼리 뺌) */
export const pathOf = (e: NgEvent) => /^\S+ (\S+?)(?:\?\S*)? HTTP\//.exec(e.request ?? '')?.[1] ?? null;
const top = <T>(xs: T[], n = 3) => {
	const c = new Map<T, number>();
	for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
	return [...c].sort((a, b) => b[1] - a[1]).slice(0, n);
};

export function nginxHints(evs: NgEvent[]): Hint[] {
	const out: Hint[] = [];
	for (const k of KINDS) {
		const es = evs.filter((e) => e.kind === k.id);
		if (!es.length) continue;
		if (k.id === 'emerg' || k.id === 'suspicious') {
			for (const e of es) {
				const name = /"([^"]+)"/.exec(e.msg)?.[1];
				const body =
					k.id === 'suspicious'
						? `${e.at ? `${e.at} 의 ` : ''}server_name 줄 끝에 ; 가 빠져 다음 줄(${name})까지 이름이 된 것으로 보입니다. 검사(nginx -t)는 통과해도 그 줄의 지시자는 적용되지 않습니다.`
						: /^unknown directive/.test(e.msg)
							? `「${name}」 은 없는 지시자입니다: 오타이거나 그 모듈(예: headers-more·brotli)이 빌드에 없습니다. nginx -V 로 모듈을 보세요.`
							: /^host not found in upstream/.test(e.msg)
								? `nginx 는 시작할 때 proxy_pass·upstream 의 이름(${name})을 풉니다: 그때 그 이름이 없으면(컨테이너가 아직 없음·오타) 뜨지 않습니다. 변수(set $b ${name}; proxy_pass http://$b;) 와 resolver 로 미룰 수 있습니다.`
								: /^duplicate location/.test(e.msg)
									? `같은 location ${name} 이 두 번 있습니다 (include 한 파일끼리 겹치는 일이 흔함).`
									: /^bind\(\)/.test(e.msg)
										? '그 포트를 이미 다른 프로세스(다른 nginx·apache·앱)가 씁니다: sudo ss -ltnp \'sport = :80\'. 이미 뜬 nginx 를 다시 nginx 로 띄웠다면 nginx -s reload 를 쓰세요.'
										: '줄 번호의 바로 앞 줄 끝 ; 와 { } 짝을 먼저 보세요.';
				out.push({ level: k.level, title: `${k.title}: ${e.msg}`, body });
			}
			continue;
		}
		const paths = top(es.map(pathOf).filter(Boolean) as string[]);
		const ups = top(es.map((e) => e.upstream?.replace(/^(\w+:\/\/[^/]+).*$/, '$1')).filter(Boolean) as string[]);
		const where = [paths.length ? `경로: ${paths.map(([p, n]) => `${p} ${n}번`).join(', ')}` : '', ups.length ? `백엔드: ${ups.map(([u, n]) => `${u} ${n}번`).join(', ')}` : ''].filter(Boolean).join(' · ');
		out.push({ level: k.level, title: `${k.title} — ${es.length}번`, body: `${where ? `${where}. ` : ''}${k.body}` });
	}
	return out;
}
