// User-Agent → 브라우저·OS·기기·종류 (/accesslog 요약). 이름은 uap-core(Python ua-parser) 와 같게 붙인다 (tests/fixtures/useragent).
// uap-core 가 Other 로 두는 것 중 서버 로그에 흔한 것(Daum 검색 로봇, kube-probe, ELB 상태 검사, Prometheus, zgrab 등)은 이름을 붙인다.

export type UaKind = 'browser' | 'bot' | 'tool' | 'monitor' | 'scanner' | 'unknown';
export type UaInfo = { browser: string; version?: string; major?: string; os: string; osVersion?: string; device: 'desktop' | 'mobile' | 'tablet' | 'other'; kind: UaKind; inApp?: string };

const BOTS: [RegExp, string][] = [
	[/Googlebot(?:-[A-Za-z]+)?\/(\d[\w.]*)/, 'Googlebot'],
	[/bingbot\/(\d[\w.]*)/i, 'bingbot'],
	[/Yeti\/(\d[\w.]*)/, 'Yeti'],
	[/\bDaum(?:OA)?\/(\d[\w.]*)/, 'Daum'],
	[/GPTBot\/(\d[\w.]*)/, 'GPTBot'],
	[/ClaudeBot\/(\d[\w.]*)/, 'ClaudeBot'],
	[/AhrefsBot\/(\d[\w.]*)/, 'AhrefsBot'],
	[/SemrushBot\/?(\d[\w.]*)?/, 'SemrushBot'],
	[/YandexBot\/(\d[\w.]*)/, 'YandexBot'],
	[/Baiduspider\/?(\d[\w.]*)?/, 'Baiduspider'],
	[/DuckDuckBot\/(\d[\w.]*)/, 'DuckDuckBot'],
	[/Applebot\/(\d[\w.]*)/, 'Applebot'],
	[/facebookexternalhit\/(\d[\w.]*)/, 'FacebookBot'],
	[/Slackbot-LinkExpanding (\d[\w.]*)/, 'Slackbot-LinkExpanding'],
	[/Twitterbot\/(\d[\w.]*)/, 'Twitterbot'],
	[/kakaotalk-scrap\/(\d[\w.]*)/, 'kakaotalk-scrap']
];
const TOOLS: [RegExp, string, UaKind?][] = [
	[/^curl\/(\d[\w.]*)/, 'curl'],
	[/^Wget\/(\d[\w.]*)/, 'Wget'],
	[/^python-requests\/(\d[\w.]*)/, 'Python Requests'],
	[/^Python-urllib\/(\d[\w.]*)/, 'Python-urllib'],
	[/^python-httpx\/(\d[\w.]*)/, 'httpx'],
	[/^aiohttp\/(\d[\w.]*)/i, 'aiohttp'],
	[/^Go-http-client\/(\d[\w.]*)/, 'Go-http-client'],
	[/^okhttp\/(\d[\w.]*)/, 'okhttp'],
	[/^Apache-HttpClient\/(\d[\w.]*)/, 'Apache-HttpClient'],
	[/^Java\/(\d[\w.]*)/, 'Java'],
	[/^Java-http-client\/(\d[\w.]*)/, 'Java-http-client'],
	[/^ReactorNetty\/(\d[\w.]*)/, 'ReactorNetty'],
	[/^axios\/(\d[\w.]*)/, 'axios'],
	[/^node-fetch\/?(\d[\w.]*)?/, 'node-fetch'],
	[/^undici/, 'undici'],
	[/^PostmanRuntime\/(\d[\w.]*)/, 'PostmanRuntime'],
	[/^insomnia\/(\d[\w.]*)/, 'Insomnia'],
	[/^ELB-HealthChecker\/(\d[\w.]*)/, 'ELB-HealthChecker', 'monitor'],
	[/^kube-probe\/(\d[\w.]*)/, 'kube-probe', 'monitor'],
	[/^Prometheus\/(\d[\w.]*)/, 'Prometheus', 'monitor'],
	[/^Blackbox Exporter\/(\d[\w.]*)/, 'Blackbox Exporter', 'monitor'],
	[/UptimeRobot\/(\d[\w.]*)/, 'UptimeRobot', 'monitor'],
	[/zgrab\/?([\w.]*)/, 'zgrab', 'scanner'],
	[/masscan\/?(\d[\w.]*)?/, 'masscan', 'scanner'],
	[/Nmap Scripting Engine|nmap/i, 'Nmap', 'scanner'],
	[/sqlmap\/(\d[\w.]*)/, 'sqlmap', 'scanner'],
	[/Nuclei/i, 'Nuclei', 'scanner'],
	[/Nikto/i, 'Nikto', 'scanner'],
	[/CensysInspect\/(\d[\w.]*)/, 'CensysInspect', 'scanner']
];
const WINDOWS: Record<string, string> = { '10.0': '10', '6.3': '8.1', '6.2': '8', '6.1': '7', '6.0': 'Vista', '5.2': 'XP', '5.1': 'XP' };

function osOf(ua: string): Pick<UaInfo, 'os' | 'osVersion'> {
	let m;
	if ((m = /Windows NT (\d+\.\d+)/.exec(ua))) return { os: 'Windows', osVersion: WINDOWS[m[1]] ?? m[1] };
	if ((m = /(?:iPhone|iPad|iPod)(?:;.*?)? (?:CPU )?(?:iPhone )?OS (\d+)(?:_(\d+))?/.exec(ua))) return { os: 'iOS', osVersion: m[1] + (m[2] ? '.' + m[2] : '') };
	if ((m = /Android[ /](\d+(?:\.\d+)*)/.exec(ua))) return { os: 'Android', osVersion: m[1] };
	if ((m = /Mac OS X (\d+)[_.](\d+)/.exec(ua))) return { os: 'Mac OS X', osVersion: `${m[1]}.${m[2]}` };
	if (/CrOS/.test(ua)) return { os: 'Chrome OS' };
	if (/Ubuntu/.test(ua)) return { os: 'Ubuntu' };
	if (/Linux|X11/.test(ua)) return { os: 'Linux' };
	return { os: 'Other' };
}
function deviceOf(ua: string, os: string): UaInfo['device'] {
	if (/iPad|Tablet/.test(ua)) return 'tablet';
	if (/iPhone|iPod|Mobile|Windows Phone/.test(ua)) return 'mobile';
	if (os === 'Android') return 'tablet';
	if (os === 'Windows' || os === 'Mac OS X' || os === 'Linux' || os === 'Ubuntu' || os === 'Chrome OS') return 'desktop';
	return 'other';
}
const ver = (v: string | undefined) => (v ? { version: v, major: v.split('.')[0] } : {});

export function parseUA(raw: string): UaInfo {
	const ua = raw.trim();
	const { os, osVersion } = osOf(ua);
	const device = deviceOf(ua, os);
	const inApp = /KAKAOTALK/i.test(ua) ? 'KakaoTalk' : /NAVER\(inapp/.test(ua) ? 'NAVER' : /Instagram/.test(ua) ? 'Instagram' : /FBAN|FBAV/.test(ua) ? 'Facebook' : /\bLine\//.test(ua) ? 'LINE' : undefined;
	const base = { os, ...(osVersion ? { osVersion } : {}), ...(inApp ? { inApp } : {}) };
	for (const [re, name] of BOTS) {
		const m = re.exec(ua);
		if (m) return { browser: name, ...ver(m[1]), ...base, device: 'other', kind: 'bot' };
	}
	for (const [re, name, kind] of TOOLS) {
		const m = re.exec(ua);
		if (m) return { browser: name, ...ver(m[1] || undefined), ...base, device: 'other', kind: kind ?? 'tool' };
	}
	const b = (browser: string, v?: string): UaInfo => ({ browser, ...ver(v), ...base, device, kind: 'browser' });
	let m;
	if ((m = /HeadlessChrome\/(\d[\w.]*)/.exec(ua))) return { ...b('HeadlessChrome', m[1]), kind: 'tool' };
	if ((m = /Edg(?:e|A|iOS)?\/(\d[\w.]*)/.exec(ua))) return b('Edge', m[1]);
	if ((m = /OPR\/(\d[\w.]*)/.exec(ua))) return b('Opera', m[1]);
	if ((m = /Whale\/(\d[\w.]*)/.exec(ua))) return b('Whale', m[1]);
	if ((m = /SamsungBrowser\/(\d[\w.]*)/.exec(ua))) return b('Samsung Internet', m[1]);
	if ((m = /CriOS\/(\d[\w.]*)/.exec(ua))) return b('Chrome Mobile iOS', m[1]);
	if ((m = /FxiOS\/(\d[\w.]*)/.exec(ua))) return b('Firefox iOS', m[1]);
	if ((m = /Chrome\/(\d[\w.]*)/.exec(ua))) {
		if (/; wv\)/.test(ua)) return b('Chrome Mobile WebView', m[1]);
		return b(/Mobile/.test(ua) ? 'Chrome Mobile' : 'Chrome', m[1]);
	}
	if ((m = /Firefox\/(\d[\w.]*)/.exec(ua))) return b(/Android|Mobile/.test(ua) ? 'Firefox Mobile' : 'Firefox', m[1]);
	if ((m = /MSIE (\d[\w.]*)/.exec(ua)) || (/Trident\//.test(ua) && (m = /rv:(\d[\w.]*)/.exec(ua)))) return b('IE', m[1]);
	if (os === 'iOS') {
		if ((m = /Version\/(\d[\w.]*).*Safari/.exec(ua))) return b('Mobile Safari', m[1]);
		if (/AppleWebKit/.test(ua)) return b('Mobile Safari UI/WKWebView');
	}
	if ((m = /Version\/(\d[\w.]*).*Safari/.exec(ua))) return b('Safari', m[1]);
	// 그 밖: 봇처럼 보이는 이름
	if ((m = /(?<![\w-])([A-Za-z][\w-]*(?:bot|spider|crawler))\/?(\d[\w.]*)?/i.exec(ua))) return { browser: m[1], ...ver(m[2]), ...base, device: 'other', kind: 'bot' };
	return { browser: 'Other', ...base, device, kind: 'unknown' };
}

export const KIND_LABEL: Record<UaKind, string> = { browser: '사람(브라우저)', bot: '검색·미리보기 봇', tool: 'HTTP 도구·라이브러리', monitor: '상태 검사·모니터링', scanner: '스캐너', unknown: '알 수 없음' };

export type UaSummary = { kinds: [UaKind, number][]; browsers: [string, number][]; oses: [string, number][]; devices: [string, number][]; inApps: [string, number][] };
/** UA 별 건수 → 종류·브라우저·OS·기기별 건수 (많은 순) */
export function summarize(counts: Iterable<[string, number]>): UaSummary {
	const k = new Map<UaKind, number>(), br = new Map<string, number>(), os = new Map<string, number>(), dev = new Map<string, number>(), app = new Map<string, number>();
	const inc = <K>(m: Map<K, number>, key: K, n: number) => m.set(key, (m.get(key) ?? 0) + n);
	for (const [ua, n] of counts) {
		const p = parseUA(ua);
		inc(k, p.kind, n);
		inc(br, p.major ? `${p.browser} ${p.major}` : p.browser, n);
		if (p.kind === 'browser') {
			inc(os, p.osVersion ? `${p.os} ${p.osVersion.split('.')[0]}` : p.os, n);
			inc(dev, { desktop: 'PC', mobile: '휴대폰', tablet: '태블릿', other: '기타' }[p.device], n);
		}
		if (p.inApp) inc(app, p.inApp, n);
	}
	const sorted = <K>(m: Map<K, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
	return { kinds: sorted(k), browsers: sorted(br), oses: sorted(os), devices: sorted(dev), inApps: sorted(app) };
}

// ── User-Agent 만 붙여 넣었을 때 (홈 감지·access log 페이지가 같이 쓴다) ──
const UA_BROWSER = /^Mozilla\/[45]\.0 \S/;
const UA_TOOL = /^(curl|Wget|okhttp|python-requests|python-urllib3|Python-urllib|Apache-HttpClient|Go-http-client|axios|node-fetch|undici|PostmanRuntime|insomnia|Java|ReactorNetty|Dalvik|kube-probe|ELB-HealthChecker|Googlebot|bingbot)\/\d[\w.]*( \(.*\))?$/i;
/** 로그 한 줄(상태 코드·[날짜])이 아닌, Mozilla/5.0 (…) 로 시작하는 브라우저 UA */
export const isBrowserUA = (l: string) => UA_BROWSER.test(l) && !/"\s*\d{3}\s/.test(l) && !/\[\d\d\/\w{3}\/\d{4}/.test(l);
/** curl/8.5.0 같은 잘 알려진 도구 UA */
export const isToolUA = (l: string) => UA_TOOL.test(l);
/** 이름/버전 (설명) 꼴이면 무엇이든 (Prometheus/2.53.0, Slackbot-LinkExpanding 1.0 (+https://…)) — 한 줄일 때만 쓴다 */
const isNamedUA = (l: string) => /^[A-Za-z][\w.-]{1,40}\/\d[\w.]*( \(.*\))?$/.test(l) || /^[A-Za-z][\w.-]{1,40} \d[\d.]* \(\+?https?:\/\/[^)]*\)$/.test(l);

/** 줄마다 User-Agent 하나씩이면 그 줄들 (앞의 "User-Agent:" 는 떼고), 아니면 null. 여러 줄이면 브라우저 UA 가 하나는 있어야 한다 (이름/버전 목록과 가르려고) */
export function uaLines(text: string): string[] | null {
	const ne = text.split(/\r?\n/).map((l) => l.trim().replace(/^user-agent\s*:\s*/i, '')).filter(Boolean);
	if (ne.length === 1) return isBrowserUA(ne[0]) || isToolUA(ne[0]) || isNamedUA(ne[0]) ? ne : null;
	if (!ne.length || ne.length > 2000 || !ne.every((l) => isBrowserUA(l) || isToolUA(l) || isNamedUA(l))) return null;
	return ne.some(isBrowserUA) ? ne : null;
}
