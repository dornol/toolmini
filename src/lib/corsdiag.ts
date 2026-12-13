// CORS 오류 읽기: 브라우저 콘솔 오류 문구, curl -v / -i 출력, curl 명령을 읽어 CORS 점검 입력(http.ts CorsInput)을 채우고
// 문구마다 원인과 고칠 곳을 알려 준다. nginx 에서 CORS 를 붙이는 설정도 만든다.
// Chrome 문구는 tests/fixtures/cors/make.mjs 로 Chromium 153 에서 실제로 받은 것. Firefox·Safari 문구는 공개된 오류 목록 기준.
import { analyze as analyzeCurl, isCurlVerbose, parseCommand } from './curlv';
import { normalizeMethod, type CorsInput } from './http';

export type CorsKind =
	| 'no-acao'
	| 'acao-mismatch'
	| 'acao-multiple'
	| 'acao-wildcard-cred'
	| 'acac-not-true'
	| 'method-not-allowed'
	| 'header-not-allowed'
	| 'preflight-status'
	| 'preflight-redirect'
	| 'private-network'
	| 'network'
	| 'unknown';

export type CorsMessage = {
	browser: 'Chrome' | 'Firefox' | 'Safari';
	line: number;
	text: string;
	kind: CorsKind;
	url?: string;
	origin?: string;
	/** 문구에 나온 값: 헤더 값, 메서드, 헤더 이름, 상태 코드 */
	value?: string;
	preflight: boolean;
	title: string;
	detail: string;
	fixes: string[];
};

const SPRING_FILTER = 'Spring Security 를 쓰면 http.cors(Customizer.withDefaults()) 를 켜고 CorsConfigurationSource 빈을 두세요. CORS 필터가 인증보다 먼저 OPTIONS 에 답합니다.';

function explain(kind: CorsKind, value: string | undefined, preflight: boolean, origin: string | undefined): Pick<CorsMessage, 'title' | 'detail' | 'fixes'> {
	const o = origin ?? '요청 출처';
	const where = preflight ? '사전 요청(OPTIONS) 응답' : '응답';
	switch (kind) {
		case 'no-acao':
			return preflight
				? {
						title: '사전 요청(OPTIONS) 응답에 Access-Control-Allow-Origin 이 없음',
						detail: '실제 요청은 보내지도 않았습니다. OPTIONS 가 401·403(인증 필터), 404·405(핸들러 없음)로 끝났거나, CORS 설정이 이 경로·출처에 걸리지 않은 경우가 대부분입니다. 개발자 도구 Network 에서 OPTIONS 요청의 상태 코드를 보세요.',
						fixes: [SPRING_FILTER, `허용 출처 목록에 ${o} 가 정확히(스킴·포트까지) 들어 있는지 확인하세요.`, 'nginx·게이트웨이가 OPTIONS 를 막거나 다른 곳으로 보내지 않는지 확인하세요.']
					}
				: {
						title: '응답에 Access-Control-Allow-Origin 이 없음',
						detail: '서버는 요청을 처리했지만(서버 로그에 찍힘) 응답을 JS 가 읽을 수 없습니다. 오류 응답(401·403·500)에는 CORS 헤더가 빠지는 경우가 많고, 메서드 이름이 소문자(patch)라 사전 요청이 막혔을 때도 Chrome 은 이 문구를 씁니다.',
						fixes: [`응답에 Access-Control-Allow-Origin: ${o} 를 넣으세요.`, '오류 응답에도 붙는지 확인하세요: nginx 는 add_header … always, Spring 은 CorsFilter(필터 단계)로 처리하면 예외 응답에도 붙습니다.', "fetch 의 method 는 대문자로('PATCH') 쓰세요."]
					};
		case 'acao-mismatch':
			return {
				title: `${where}의 Access-Control-Allow-Origin "${value}" 이 출처와 다름`,
				detail: `요청 출처 ${o} 와 글자 그대로 같아야 합니다. 끝의 /, http·https, 포트, www 유무가 흔한 차이입니다.${value && origin && value.replace(/\/+$/, '') === origin ? ' 이 경우는 끝의 / 때문입니다.' : ''}`,
				fixes: [`Access-Control-Allow-Origin: ${o}`, 'Spring: allowedOrigins 에 경로·끝 / 없이 출처만 적으세요. 여러 환경이면 allowedOriginPatterns("https://*.example.com").']
			};
		case 'acao-multiple':
			return {
				title: `${where}의 Access-Control-Allow-Origin 에 값이 여러 개 ("${value}")`,
				detail: '같은 값이 두 번이면 앱(Spring)과 프록시(nginx·게이트웨이)가 둘 다 헤더를 붙인 것이고, 서로 다른 출처를 쉼표로 나열한 것이면 그렇게는 쓸 수 없습니다.',
				fixes: ['CORS 헤더는 한 곳에서만 붙이세요. nginx 에서 붙인다면 proxy_hide_header Access-Control-Allow-Origin; 으로 앱의 것을 숨기세요.', '출처가 여럿이면 요청 Origin 을 보고 맞는 하나만 돌려주세요 (Spring 은 자동, nginx 는 map $http_origin).']
			};
		case 'acao-wildcard-cred':
			return {
				title: `credentials 요청인데 ${where}의 Access-Control-Allow-Origin 이 *`,
				detail: "fetch credentials: 'include', axios withCredentials: true 처럼 쿠키를 보내는 요청에는 * 를 쓸 수 없습니다.",
				fixes: [`Access-Control-Allow-Origin: ${o} 와 Access-Control-Allow-Credentials: true`, 'Spring: allowedOrigins("*") 대신 정확한 출처나 allowedOriginPatterns 를 쓰고 allowCredentials(true).', '쿠키가 필요 없다면 클라이언트에서 credentials 를 빼세요.']
			};
		case 'acac-not-true':
			return {
				title: `credentials 요청인데 ${where}의 Access-Control-Allow-Credentials 가 ${value ? `"${value}"` : '없음'}`,
				detail: '쿠키를 보내는 요청은 이 헤더가 정확히 소문자 true 여야 합니다.',
				fixes: ['Access-Control-Allow-Credentials: true (Spring: allowCredentials(true) / setAllowCredentials(true))']
			};
		case 'method-not-allowed':
			return {
				title: `사전 요청 응답이 메서드 ${value} 를 허용하지 않음`,
				detail: `Access-Control-Allow-Methods 에 ${value} 가 없습니다. credentials 요청이면 * 는 와일드카드로 동작하지 않습니다. 실제 요청은 보내지 않았습니다.`,
				fixes: [`Access-Control-Allow-Methods 에 ${value} 를 넣으세요. Spring 기본값은 GET·HEAD·POST 뿐이라 allowedMethods 를 꼭 적어야 합니다.`]
			};
		case 'header-not-allowed':
			return {
				title: `사전 요청 응답이 요청 헤더 ${value} 를 허용하지 않음`,
				detail: `${value === 'content-type' ? 'Content-Type: application/json 은 단순 요청이 아니라서 허용 목록에 있어야 합니다. ' : value === 'authorization' ? 'Authorization 은 표준상 * 로 허용되지 않아 이름을 적는 것이 안전합니다. ' : ''}Access-Control-Allow-Headers 에 이 이름이 없습니다. credentials 요청이면 * 는 와일드카드로 동작하지 않습니다.`,
				fixes: [`Access-Control-Allow-Headers 에 ${value} 를 넣으세요 (Spring: allowedHeaders).`]
			};
		case 'preflight-status':
			return {
				title: `사전 요청(OPTIONS) 응답 상태가 2xx 가 아님${value ? ` (${value})` : ''}`,
				detail: 'CORS 헤더가 맞아도 OPTIONS 응답이 200·204 가 아니면 실패합니다. OPTIONS 에는 쿠키·Authorization 이 실리지 않아 인증 필터가 401·403 을 주는 경우가 가장 흔합니다.',
				fixes: [SPRING_FILTER, '직접 만든 인증 필터·인터셉터라면 OPTIONS 는 통과시키세요 (HttpMethod.OPTIONS 이면 chain.doFilter).']
			};
		case 'preflight-redirect':
			return {
				title: '사전 요청(OPTIONS) 응답이 리다이렉트',
				detail: 'OPTIONS 는 리다이렉트를 따라가지 않습니다. http→https 이동, 끝 / 붙이기, 로그인 페이지로 보내기가 흔한 원인입니다.',
				fixes: ['요청 URL 을 최종 주소(https, 끝 / 포함 여부)로 바꾸세요.', '로그인 페이지로 보내는 것이라면 인증 필터가 OPTIONS 를 통과시키게 하세요.']
			};
		case 'private-network':
			return {
				title: '사설망 접근 제한 (Private Network Access)',
				detail: '공개 사이트(또는 http 페이지)에서 localhost·사설 IP 로 요청하면 Chrome 이 따로 막습니다. CORS 헤더만으로는 풀리지 않습니다.',
				fixes: ['페이지를 https 로 열고, 사전 요청 응답에 Access-Control-Allow-Private-Network: true 를 넣으세요.', '개발 중이라면 같은 출처로 프록시하세요 (Vite server.proxy, webpack devServer.proxy).']
			};
		case 'network':
			return {
				title: '네트워크 오류 (CORS 이전 단계)',
				detail: 'TypeError: Failed to fetch, net::ERR_FAILED 는 CORS 차단일 때도 함께 나오지만, 그것만 있으면 연결 거부·DNS·인증서 오류일 수 있습니다. 위쪽 CORS 문구를 같이 붙여 넣으세요.',
				fixes: ['개발자 도구 Network 탭에서 요청의 상태(blocked:cors, failed)를 보세요.']
			};
		default:
			return { title: 'CORS 오류', detail: '알려진 문구가 아닙니다. 아래 점검에 헤더를 넣어 확인하세요.', fixes: [] };
	}
}

const CHROME_HEAD = /Access to (?:fetch|XMLHttpRequest|font|script|image|resource) at '([^']+)'(?: \(redirected from '[^']+'\))? from origin '([^']+)' has been blocked by CORS policy: (.*)$/;

function chromeKind(rest: string): { kind: CorsKind; value?: string; preflight: boolean } {
	const preflight = /Response to preflight request|in preflight response|preflight request/i.test(rest);
	let m: RegExpExecArray | null;
	if (/Redirect is not allowed for a preflight request/.test(rest)) return { kind: 'preflight-redirect', preflight: true };
	if (/does not have HTTP ok status/.test(rest)) return { kind: 'preflight-status', preflight: true };
	if ((m = /Method (\S+) is not allowed by Access-Control-Allow-Methods/.exec(rest))) return { kind: 'method-not-allowed', value: m[1], preflight: true };
	if ((m = /Request header field (\S+) is not allowed by Access-Control-Allow-Headers/.exec(rest))) return { kind: 'header-not-allowed', value: m[1].toLowerCase(), preflight: true };
	if ((m = /'Access-Control-Allow-Origin' header contains multiple values '([^']*)'/.exec(rest))) return { kind: 'acao-multiple', value: m[1], preflight };
	if ((m = /'Access-Control-Allow-Origin' header has a value '([^']*)' that is not equal/.exec(rest))) return { kind: 'acao-mismatch', value: m[1], preflight };
	if (/must not be the wildcard '\*' when the request's credentials mode is 'include'/.test(rest)) return { kind: 'acao-wildcard-cred', preflight };
	if ((m = /'Access-Control-Allow-Credentials' header in the response is '([^']*)'/.exec(rest))) return { kind: 'acac-not-true', value: m[1], preflight };
	if (/No 'Access-Control-Allow-Origin' header is present/.test(rest)) return { kind: 'no-acao', preflight };
	if (/address space|Private-Network|private network|secure context/i.test(rest)) return { kind: 'private-network', preflight };
	return { kind: 'unknown', preflight };
}

/** Firefox "(Reason: …)" 와 Safari 문구 */
function otherKind(t: string): { browser: CorsMessage['browser']; kind: CorsKind; value?: string; preflight: boolean; url?: string; status?: string } | undefined {
	let m: RegExpExecArray | null;
	const ff = /Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at (\S+?)\.? \(Reason: (.*?)\)\.?(?:\s*Status code: (\d+))?/.exec(t);
	if (ff) {
		const [, url, r, status] = ff;
		const base = { browser: 'Firefox' as const, url, status };
		if (/CORS header 'Access-Control-Allow-Origin' missing/.test(r)) return { ...base, kind: 'no-acao', preflight: false };
		if ((m = /CORS header 'Access-Control-Allow-Origin' does not match '([^']*)'/.exec(r))) return { ...base, kind: 'acao-mismatch', value: m[1], preflight: false };
		if (/Multiple CORS header 'Access-Control-Allow-Origin' not allowed/.test(r)) return { ...base, kind: 'acao-multiple', preflight: false };
		if (/Credential is not supported if the CORS header 'Access-Control-Allow-Origin' is '\*'/.test(r)) return { ...base, kind: 'acao-wildcard-cred', preflight: false };
		if (/expected 'true' in CORS header 'Access-Control-Allow-Credentials'/.test(r)) return { ...base, kind: 'acac-not-true', preflight: false };
		if ((m = /Did not find method in CORS header 'Access-Control-Allow-Methods'/.exec(r))) return { ...base, kind: 'method-not-allowed', preflight: true };
		if ((m = /(?:missing token '([^']+)' in CORS header 'Access-Control-Allow-Headers'|header '([^']+)' is not allowed according to header 'Access-Control-Allow-Headers')/.exec(r))) return { ...base, kind: 'header-not-allowed', value: (m[1] ?? m[2]).toLowerCase(), preflight: true };
		if (/CORS preflight response did not succeed|CORS preflight channel did not succeed/.test(r)) return { ...base, kind: 'preflight-status', value: status, preflight: true };
		if (/CORS request did not succeed/.test(r)) return { ...base, kind: 'network', preflight: false };
		return { ...base, kind: 'unknown', preflight: false };
	}
	// Safari (WebKit)
	if ((m = /Origin (\S+) is not allowed by Access-Control-Allow-Origin\.?(?:\s*Status code: (\d+))?/.exec(t))) return { browser: 'Safari', kind: 'acao-mismatch', preflight: false, value: undefined, status: m[2] };
	if ((m = /Preflight response is not successful\.?(?:\s*Status code: (\d+))?/.exec(t))) return { browser: 'Safari', kind: 'preflight-status', value: m[1], preflight: true };
	if ((m = /Request header field (\S+) is not allowed by Access-Control-Allow-Headers\.?$/.exec(t))) return { browser: 'Safari', kind: 'header-not-allowed', value: m[1].toLowerCase(), preflight: true };
	if ((m = /Method (\S+) is not allowed by Access-Control-Allow-Methods\.?$/.exec(t))) return { browser: 'Safari', kind: 'method-not-allowed', value: m[1], preflight: true };
	if (/Credentials flag is true, but Access-Control-Allow-Credentials is not "true"/.test(t)) return { browser: 'Safari', kind: 'acac-not-true', preflight: false };
	if (/Cannot use wildcard in Access-Control-Allow-Origin when credentials flag is true/.test(t)) return { browser: 'Safari', kind: 'acao-wildcard-cred', preflight: false };
	if ((m = /(?:Fetch API|XMLHttpRequest) cannot load (\S+?)\.? due to access control checks/.exec(t))) return { browser: 'Safari', kind: 'unknown', preflight: false, url: m[1] };
}

export function parseCorsMessages(text: string): CorsMessage[] {
	const out: CorsMessage[] = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const t = raw.trim();
		const c = CHROME_HEAD.exec(t);
		if (c) {
			const k = chromeKind(c[3]);
			out.push({ browser: 'Chrome', line: i + 1, text: t, url: c[1], origin: c[2], ...k, ...explain(k.kind, k.value, k.preflight, c[2]) });
			return;
		}
		const o = otherKind(t);
		if (o) {
			const value = o.value ?? (o.kind === 'preflight-status' ? o.status : undefined);
			out.push({ browser: o.browser, line: i + 1, text: t, url: o.url, kind: o.kind, value, preflight: o.preflight, ...explain(o.kind, value, o.preflight, undefined) });
		}
	});
	// 앞 문구가 있으면 Failed to fetch 같은 뒤따르는 줄은 따로 보이지 않는다
	if (!out.length && /Failed to fetch|net::ERR_FAILED|NetworkError when attempting to fetch|Load failed/.test(text)) out.push({ browser: 'Chrome', line: 1, text: text.trim().split('\n')[0], kind: 'network', preflight: false, ...explain('network', undefined, false, undefined) });
	return out;
}

// ── 붙여 넣은 curl 출력·명령으로 점검 입력 채우기 ──

export type Fill = { patch: Partial<CorsInput> & { sameHeaders?: boolean }; notes: string[]; messages: CorsMessage[] };

const hdrText = (hs: [string, string][]) => hs.map(([k, v]) => `${k}: ${v}`).join('\n');
const isCors = (k: string) => /^access-control-|^vary$/i.test(k);
const SKIP_REQ = /^(origin|host|user-agent|accept-encoding|content-length|connection|cookie|referer|sec-.*|access-control-request-.*)$/i;

/** curl -i 출력처럼 "HTTP/1.1 200" 으로 시작하는 응답 덩어리 */
function rawResponses(text: string): { status: number; headers: [string, string][] }[] {
	const out: { status: number; headers: [string, string][] }[] = [];
	let cur: { status: number; headers: [string, string][] } | undefined;
	for (const raw of text.split(/\r?\n/)) {
		const l = raw.replace(/^<\s?/, '').trimEnd();
		const st = /^HTTP\/[\d.]+\s+(\d{3})/.exec(l);
		if (st) {
			cur = { status: +st[1], headers: [] };
			out.push(cur);
			continue;
		}
		if (!cur) continue;
		const h = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(l);
		if (h) cur.headers.push([h[1], h[2]]);
		else if (!l.trim()) cur = undefined;
	}
	return out;
}

export function fillFromPaste(text: string): Fill {
	const notes: string[] = [];
	const messages = parseCorsMessages(text);
	const patch: Fill['patch'] = {};
	const m0 = messages.find((m) => m.url || m.origin);
	if (m0?.origin) patch.pageOrigin = m0.origin;
	if (m0?.url) patch.url = m0.url;
	for (const m of messages) {
		if (m.kind === 'method-not-allowed' && m.value) patch.method = m.value;
		if (m.kind === 'header-not-allowed' && m.value) patch.headers = `${m.value.replace(/(^|-)([a-z])/g, (_, a, b) => a + b.toUpperCase())}: ${m.value === 'content-type' ? 'application/json' : '…'}`;
		if (m.kind === 'acao-wildcard-cred' || m.kind === 'acac-not-true') patch.credentials = 'include';
	}

	let pre: { status: number; headers: [string, string][] } | undefined;
	let actual: { status: number; headers: [string, string][] } | undefined;
	let reqHeaders: [string, string][] = [];
	let method: string | undefined;
	let url: string | undefined;
	if (isCurlVerbose(text)) {
		const a = analyzeCurl(text);
		for (const ex of a.exchanges) {
			if (ex.status === undefined) continue;
			if (ex.method.toUpperCase() === 'OPTIONS') {
				pre = { status: ex.status, headers: ex.respHeaders };
				const acrm = ex.reqHeaders.find(([k]) => /^access-control-request-method$/i.test(k))?.[1];
				const acrh = ex.reqHeaders.find(([k]) => /^access-control-request-headers$/i.test(k))?.[1];
				if (acrm) method = acrm;
				if (acrh) reqHeaders = acrh.split(',').map((x) => [x.trim(), x.trim().toLowerCase() === 'content-type' ? 'application/json' : '…'] as [string, string]);
			} else {
				actual = { status: ex.status, headers: ex.respHeaders };
				method = ex.method;
				reqHeaders = ex.reqHeaders.filter(([k]) => !SKIP_REQ.test(k) && !/^accept$/i.test(k));
			}
			const o = ex.reqHeaders.find(([k]) => /^origin$/i.test(k))?.[1];
			if (o) patch.pageOrigin = o;
			url ??= `${ex.scheme}://${ex.host}${ex.port && ex.port !== (ex.scheme === 'https' ? 443 : 80) ? ':' + ex.port : ''}${ex.path}`;
		}
		if (!a.exchanges.some((e) => e.reqHeaders.some(([k]) => /^origin$/i.test(k)))) notes.push('curl 요청에 Origin 헤더가 없어 서버가 CORS 헤더를 안 붙였을 수 있습니다. -H "Origin: https://내-페이지" 를 넣어 다시 보내세요.');
	} else {
		// curl 명령 줄 (Copy as cURL 포함)
		// 명령은 curl 로 시작하는 줄부터 \ 로 이어지는 줄까지, 그 뒤는 응답
		const lines = text.split(/\r?\n/);
		const start = lines.findIndex((l) => /^\s*curl\s/.test(l));
		let end = start;
		while (end >= 0 && end < lines.length - 1 && /\\\s*$/.test(lines[end])) end++;
		const cmdLine = start >= 0 ? lines.slice(start, end + 1).join('\n') : undefined;
		const after = start >= 0 ? lines.slice(end + 1).join('\n') : '';
		const cmd = cmdLine ? parseCommand(cmdLine) : undefined;
		if (cmd) {
			url = cmd.url;
			const hs = cmd.headers;
			const o = hs.find(([k]) => /^origin$/i.test(k))?.[1];
			if (o) patch.pageOrigin = o;
			const acrm = hs.find(([k]) => /^access-control-request-method$/i.test(k))?.[1];
			const acrh = hs.find(([k]) => /^access-control-request-headers$/i.test(k))?.[1];
			const m = cmd.method ?? (cmd.data ? 'POST' : 'GET');
			if (m.toUpperCase() === 'OPTIONS' && acrm) {
				method = acrm;
				if (acrh) reqHeaders = acrh.split(',').map((x) => [x.trim(), x.trim().toLowerCase() === 'content-type' ? 'application/json' : '…']);
			} else {
				method = m;
				reqHeaders = hs.filter(([k]) => !SKIP_REQ.test(k) && !/^accept$/i.test(k));
			}
			if (hs.some(([k]) => /^cookie$/i.test(k)) || /\s(-b|--cookie)\s/.test(cmdLine ?? '')) patch.credentials = 'include';
			const resps = rawResponses(after);
			if (resps.length) (m.toUpperCase() === 'OPTIONS' ? (r: (typeof resps)[0]) => (pre = r) : (r: (typeof resps)[0]) => (actual = r))(resps.at(-1)!);
		} else {
			// 응답 헤더만 (curl -i, 개발자 도구 Raw)
			const resps = rawResponses(text);
			for (const r of resps) {
				if (r.headers.some(([k]) => /^access-control-allow-(methods|headers)$/i.test(k)) || r.status === 204) pre = r;
				else actual = r;
			}
			if (!resps.length && /^\s*access-control-/im.test(text)) {
				const hs = text.split(/\r?\n/).map((l) => /^\s*([A-Za-z0-9-]+):\s*(.*)$/.exec(l)).filter((x): x is RegExpExecArray => !!x).map((x) => [x[1], x[2]] as [string, string]);
				if (hs.some(([k]) => /^access-control-allow-(methods|headers)$/i.test(k))) pre = { status: 200, headers: hs };
				else actual = { status: 200, headers: hs };
				notes.push('상태 줄(HTTP/1.1 …)이 없어 상태 코드는 200 으로 두었습니다.');
			}
		}
	}
	if (url) patch.url = url;
	if (method) patch.method = normalizeMethod(method);
	if (reqHeaders.length) patch.headers = hdrText(reqHeaders);
	if (pre) {
		patch.preflightStatus = pre.status;
		patch.preflightHeaders = hdrText(pre.headers.filter(([k]) => isCors(k) || /^location$/i.test(k)));
		if (/^(location)$/i.test(pre.headers.find(([k]) => /^location$/i.test(k))?.[0] ?? '')) notes.push(`사전 요청 응답이 ${pre.status} 리다이렉트입니다.`);
	}
	if (actual) {
		patch.responseHeaders = hdrText(actual.headers.filter(([k]) => isCors(k)));
		patch.sameHeaders = false;
	} else if (pre) patch.sameHeaders = true;
	if (pre && !actual) notes.push('사전 요청 응답만 있어 실제 응답 헤더도 같다고 보았습니다.');
	return { patch, notes, messages };
}

// ── nginx 에서 CORS 붙이기 ──

/** 입력에 맞춘 nginx 설정. 출처가 여럿이면 map 으로 맞는 것만 돌려준다 */
export function nginxCors(inp: CorsInput, opts: { origins?: string[]; upstream?: string; path?: string; methods?: string[]; headers?: string[]; expose?: string[] } = {}): string {
	let origin = inp.pageOrigin;
	try {
		origin = new URL(inp.pageOrigin).origin;
	} catch {
		/* 그대로 */
	}
	const origins = opts.origins?.length ? opts.origins : [origin];
	const cred = inp.credentials === 'include';
	const method = normalizeMethod(inp.method.trim() || 'GET').toUpperCase();
	const methods = opts.methods ?? [...new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', method])];
	const reqH = opts.headers ?? [...new Set(inp.headers.split('\n').map((l) => l.split(':')[0].trim()).filter((n) => n && !/^(accept|accept-language|content-language)$/i.test(n)))];
	const headers = reqH.length ? reqH : ['Authorization', 'Content-Type'];
	const expose = opts.expose ?? inp.readHeaders.split(/[,\n]/).map((x) => x.trim()).filter((x) => x && !/^(cache-control|content-language|content-length|content-type|expires|last-modified|pragma|set-cookie2?)$/i.test(x));
	const path = opts.path ?? '/api/';
	const up = opts.upstream ?? 'http://127.0.0.1:8080';
	const common = (indent: string) =>
		[
			`${indent}add_header Access-Control-Allow-Origin $cors_origin always;`,
			...(cred ? [`${indent}add_header Access-Control-Allow-Credentials true always;`] : []),
			`${indent}add_header Vary Origin always;`
		].join('\n');
	return [
		'# http { } 안 (server 밖): 허용한 출처면 그 값, 아니면 빈 값 → 빈 add_header 는 붙지 않음',
		'map $http_origin $cors_origin {',
		'    default "";',
		...origins.map((o) => `    "${o}" $http_origin;`),
		'}',
		'',
		'server {',
		'    # … listen, server_name',
		`    location ${path} {`,
		'        # 사전 요청은 nginx 가 바로 답함 (앱의 인증 필터까지 가지 않음)',
		"        if ($request_method = 'OPTIONS') {",
		common('            '),
		`            add_header Access-Control-Allow-Methods "${methods.join(', ')}" always;`,
		`            add_header Access-Control-Allow-Headers "${headers.join(', ')}" always;`,
		'            add_header Access-Control-Max-Age 3600 always;',
		'            return 204;',
		'        }',
		common('        '),
		...(expose.length ? [`        add_header Access-Control-Expose-Headers "${expose.join(', ')}" always;`] : []),
		'        # 앱도 CORS 헤더를 붙이면 값이 두 번 들어가 막히므로 앱 쪽 것을 숨김',
		'        proxy_hide_header Access-Control-Allow-Origin;',
		'        proxy_hide_header Access-Control-Allow-Credentials;',
		'        proxy_hide_header Access-Control-Expose-Headers;',
		`        proxy_pass ${up};`,
		'    }',
		'}'
	].join('\n');
}
