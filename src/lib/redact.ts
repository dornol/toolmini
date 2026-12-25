// 로그·설정·문서를 남에게 보이기 전에 민감정보 가리기.
// 같은 값은 같은 가짜 값으로 바꿔 가린 뒤에도 "어느 요청이 같은 사용자였나" 같은 문맥이 남게 한다.
// 탐지는 모두 한 번에 모아 겹치는 것을 정리한 뒤 한 번에 바꾼다 (앞의 치환이 뒤의 탐지를 깨지 않게).

export type Kind = 'privkey' | 'jwt' | 'apikey' | 'auth' | 'password' | 'urlcred' | 'rrn' | 'card' | 'phone' | 'email' | 'ipv4' | 'ipv6' | 'mac' | 'homeuser' | 'domain' | 'custom';
export const KINDS: { kind: Kind; label: string; on: boolean; hint: string }[] = [
	{ kind: 'privkey', label: '개인키 (PEM)', on: true, hint: '-----BEGIN … PRIVATE KEY----- 블록 전체' },
	{ kind: 'jwt', label: 'JWT', on: true, hint: 'eyJ… 로 시작하는 토큰' },
	{ kind: 'apikey', label: 'API 키', on: true, hint: 'AWS·GitHub·GitLab·Slack·Google·OpenAI·Anthropic·Stripe·SendGrid·npm·Hugging Face·Twilio·DigitalOcean·Shopify 등 형식이 정해진 키' },
	{ kind: 'auth', label: 'Authorization·쿠키', on: true, hint: 'Bearer·Basic 값, Cookie·Set-Cookie 값' },
	{ kind: 'password', label: '비밀번호·secret 값', on: true, hint: 'password=… secret: … "token": "…" 의 값' },
	{ kind: 'urlcred', label: 'URL 속 계정', on: true, hint: 'https://user:pass@host 의 비밀번호' },
	{ kind: 'rrn', label: '주민·외국인등록번호', on: true, hint: '생년월일·성별 자리가 맞는 13자리' },
	{ kind: 'card', label: '카드번호', on: true, hint: '13~19자리 중 Luhn 검사를 통과한 것' },
	{ kind: 'phone', label: '전화번호', on: true, hint: '010-…, 02-…, +82 …' },
	{ kind: 'email', label: '이메일', on: true, hint: '' },
	{ kind: 'ipv4', label: 'IPv4', on: true, hint: '127.0.0.1·0.0.0.0 은 둠' },
	{ kind: 'ipv6', label: 'IPv6', on: true, hint: '::1 은 둠' },
	{ kind: 'mac', label: 'MAC 주소', on: false, hint: '' },
	{ kind: 'homeuser', label: '홈 폴더 사용자 이름', on: true, hint: '/home/…, /Users/…, C:\\Users\\…' },
	{ kind: 'domain', label: '도메인·호스트 이름', on: false, hint: '공개 서비스(github.com 등)와 example 도메인은 둠' },
	{ kind: 'custom', label: '직접 넣은 말', on: true, hint: '회사·서버·사람 이름 등' }
];
const TAG: Record<Kind, string> = {
	privkey: '개인키',
	jwt: 'JWT',
	apikey: 'API키',
	auth: '인증값',
	password: '비밀번호',
	urlcred: 'URL비밀번호',
	rrn: '주민번호',
	card: '카드번호',
	phone: '전화번호',
	email: '이메일',
	ipv4: 'IP',
	ipv6: 'IPv6',
	mac: 'MAC',
	homeuser: '사용자',
	domain: '호스트',
	custom: '가림'
};

export type Hit = { kind: Kind; start: number; end: number; value: string; /** 값 앞뒤로 남길 부분 (키 이름 등) */ name?: string };
export type Options = { kinds: Set<Kind>; style: 'fake' | 'tag'; custom: string[]; keepDomains: string[] };
export type Result = { text: string; hits: (Hit & { replacement: string })[]; counts: Map<Kind, number>; map: Map<string, { kind: Kind; replacement: string; count: number }> };

// ── 검사 함수 ──
export function luhn(d: string): boolean {
	let sum = 0;
	for (let i = 0; i < d.length; i++) {
		let x = +d[d.length - 1 - i];
		if (i % 2) x = x * 2 > 9 ? x * 2 - 9 : x * 2;
		sum += x;
	}
	return sum % 10 === 0;
}
/** 주민·외국인등록번호 모양: 생년월일이 있는 날이고 7번째 자리가 1~8 */
export function rrnShape(s: string): boolean {
	const d = s.replace('-', '');
	if (!/^\d{13}$/.test(d)) return false;
	const mm = +d.slice(2, 4),
		dd = +d.slice(4, 6),
		g = +d[6];
	return mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && g >= 1 && g <= 8;
}
function ipv6Norm(s: string): string | null {
	try {
		return new URL(`http://[${s}]/`).hostname.slice(1, -1);
	} catch {
		return null;
	}
}
const PUBLIC_DOMAINS =
	/(^|\.)(example\.(com|org|net)|[\w-]+\.example|[\w-]+\.test|localhost|github\.com|githubusercontent\.com|gitlab\.com|google\.com|googleapis\.com|gstatic\.com|apache\.org|spring\.io|maven\.org|gradle\.org|npmjs\.(com|org)|pypi\.org|docker\.(io|com)|k8s\.io|kubernetes\.io|oracle\.com|microsoft\.com|amazonaws\.com|cloudflare\.com|w3\.org|mozilla\.org|java\.(com|net)|openjdk\.org|jetbrains\.com|stackoverflow\.com|slf4j\.org|logback\.qos\.ch|hibernate\.org|jboss\.org|eclipse\.org|naver\.com|kakao\.com|daum\.net)$/i;
/** 파일 이름·자바 패키지·버전처럼 보이는 a.b 는 호스트가 아님 */
/** 키 이름이 비밀 값을 뜻하나: db.password, client_secret, API_KEY, accessToken */
const SECRET_NAME = /^(?:[\w.-]*[._-])?(?:password|passwd|pwd|passphrase|secret|secret[_-]?key|client[_-]?secret|api[_-]?key|apikey|access[_-]?key|private[_-]?key|token|access[_-]?token|refresh[_-]?token|auth[_-]?token|credentials?)$/i;
const CAMEL_SECRET = /^[a-z][a-zA-Z0-9]*(?:Password|Passwd|Secret|Token|ApiKey|AccessKey|PrivateKey|SecretKey)$/;
/** 카드 회사 번호 앞자리(IIN)와 길이 */
const CARD_IIN = /^(4\d{12}(?:\d{3}){0,2}|5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12}|3[47]\d{13}|35(?:2[89]|[3-8]\d)\d{12}|3(?:0[0-5]|[689]\d)\d{11}|6(?:011|5\d\d|4[4-9]\d|2\d\d)\d{12,15}|9\d{15})$/;
/** 호스트로 볼 최상위 도메인 (코드의 a.b 를 거르려고 목록으로) */
const HOST_TLD = /\.(com|net|org|io|co|kr|dev|app|cloud|ai|me|info|biz|xyz|jp|cn|us|uk|de|eu|fr|in|sg|hk|tw|vn|au|ca|ru|br|site|online|tech|internal|local|corp|lan|intra|intranet|priv|private)$/;
const NOT_HOST_TLD = /\.(java|kt|class|jar|war|xml|yml|yaml|json|properties|log|txt|md|html?|css|js|ts|py|sh|conf|sql|csv|png|jpe?g|gif|svg|pdf|zip|gz|tar|exe|dll|so|lock|gradle|kts|pem|crt|key|pub|bak|tmp)$/i;

// ── 탐지 ──
/** 개인 키 숫자 출력 덩어리: 머리 줄 (RSA Private-Key: (2048 bit) · Private-Key: (256 bit, 2 primes) · ED25519 Private-Key:) 다음에 「이름: …」 줄과 들여쓴 16진 줄 */
const PRIVATE_DUMP_BLOCK = /^(?:RSA |ED25519 |ED448 |X25519 |X448 |DSA |)Private-Key:(?: \(\d+ bit(?:, \d+ primes)?\))?[ \t]*\n(?:(?:[ \t]+[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2})*:?|[A-Za-z][\w -]*:[^\n]*)[ \t]*(?:\n|$))*/gm;

export function findAll(text: string, o: Pick<Options, 'kinds' | 'custom' | 'keepDomains'>): Hit[] {
	const hits: Hit[] = [];
	const on = (k: Kind) => o.kinds.has(k);
	const push = (kind: Kind, start: number, value: string, name?: string) => hits.push({ kind, start, end: start + value.length, value, name });
	const each = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
		for (const m of text.matchAll(re)) fn(m);
	};
	/**
	 * each 와 같은 결과를, 글 전체가 아니라 anchor(@·://)가 있는 자리 둘레에서만 찾는다. 「\b[문자류]+@」 꼴은 @ 가 없는 긴 낱말에서
	 * 자리마다 끝까지 훑어 글 길이의 제곱만큼 걸린다 (점·글자 10만 자 한 줄에 2초). 왼쪽은 left 에 드는 글자까지, 오른쪽은 right 가 참인 동안.
	 * 앞 결과가 끝난 곳보다 앞에서는 시작하지 않아 (matchAll 처럼 겹치지 않음) 결과가 같다. 창 끝 바깥 글자는 \w 가 아니라 끝의 \b 도 같다
	 */
	const around = (anchor: string, left: RegExp, right: (c: string) => boolean, re: RegExp, fn: (m: RegExpMatchArray) => void) => {
		let lastEnd = 0;
		for (let i = text.indexOf(anchor); i >= 0; i = text.indexOf(anchor, i + anchor.length)) {
			let l = i;
			while (l > lastEnd && left.test(text[l - 1])) l--;
			let r = i + anchor.length;
			while (r < text.length && right(text[r])) r++;
			if (r < text.length && text[r] === '@' && anchor !== '@') r++;
			// 앞 글자 하나를 창에 넣고 그 뒤부터 찾는다: \b 가 앞 글자를 보게 (matchAll 이 lastIndex 에서 이어 찾는 것과 같게)
			const l0 = l > 0 ? l - 1 : 0;
			const g = new RegExp(re.source, re.flags);
			const w = text.slice(l0, r);
			g.lastIndex = l - l0;
			for (let m = g.exec(w); m; m = g.exec(w)) {
				if (!m[0]) g.lastIndex++;
				m.index += l0;
				lastEnd = m.index + m[0].length;
				fn(m);
			}
		}
	};

	if (on('privkey')) {
		each(/-----BEGIN ((?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY)-----[\s\S]*?-----END \1-----/g, (m) => push('privkey', m.index!, m[0]));
		// openssl rsa|ec|pkey -text 가 개인 키를 숫자로 풀어 쓴 것: 머리 줄부터 「이름:」 줄·들여쓴 16진 줄이 이어지는 데까지 통째로 (숫자만으로 키를 다시 만들 수 있다).
		// 개인 값 줄(privateExponent·priv 등)이 있는 것만: 공개 키 출력(openssl pkey -pubin -text)은 둔다
		each(PRIVATE_DUMP_BLOCK, (m) => /^(?:privateExponent|priv|prime1|private-key|x):/m.test(m[0]) && push('privkey', m.index!, m[0].replace(/\n$/, '')));
	}
	if (on('jwt')) each(/\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]*/g, (m) => push('jwt', m.index!, m[0]));
	if (on('apikey'))
		each(
			// 끝은 \b 가 아니라 (?![\w-]): - 로 끝나는 키(OpenAI·Anthropic 등)도 끝까지 가린다
			/(?<![\w-])(AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{60,}|glpat-[\w-]{20}|xox[abposr]-[\w-]{10,}|AIza[\w-]{35}|sk-ant-[\w-]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,}|[sr]k_(?:live|test)_[A-Za-z0-9]{20,}|SG\.[\w-]{22}\.[\w-]{43}|npm_[A-Za-z0-9]{36}|hf_[A-Za-z]{34}|dop_v1_[a-f0-9]{64}|shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}|SK[0-9a-fA-F]{32})(?![\w-])/g,
			(m) => push('apikey', m.index!, m[0])
		);
	if (on('auth')) {
		each(/\b(Authorization|Proxy-Authorization)(["']?\s*[:=]\s*["']?)(Bearer|Basic|Token|Digest)\s+([^\s"',\]]+)/gi, (m) => push('auth', m.index! + m[0].length - m[4].length, m[4]));
		// Cookie: a=b; c=d  /  Set-Cookie: a=b; Path=/
		each(/^(?:[<>]\s*)?(Cookie|Set-Cookie)\s*:\s*(.+)$/gim, (m) => {
			const base = m.index! + m[0].length - m[2].length;
			for (const c of m[2].matchAll(/(?:^|;\s*)([^=;\s]+)=([^;]*)/g)) {
				if (m[1].toLowerCase() === 'set-cookie' && /^(path|domain|expires|max-age|samesite|secure|httponly|priority|partitioned)$/i.test(c[1])) continue;
				if (c[2]) push('auth', base + c.index! + c[0].length - c[2].length, c[2]);
			}
		});
	}
	if (on('password'))
		each(
			/(["']?)\b([\w.-]{0,60}?)\1([ \t]*[:=][ \t]*)(["']?)([^\s"',;}{)\]<>]{1,200})\4/g,
			(m) => {
				const v = m[5];
				if (!SECRET_NAME.test(m[2]) && !CAMEL_SECRET.test(m[2])) return;
				// YAML·JSON 의 a: b 는 콜론 뒤에 공백이나 따옴표가 있다 (group:artifact:1.0 같은 좌표는 빼고)
				if (m[3].trim() === ':' && !m[4] && !/:[ \t]/.test(m[3])) return;
				if (/^[[{]|:$/.test(v)) return;
				// 이미 가린 값·빈 값·변수 참조는 둔다
				if (/^(\*+|x+|null|none|true|false|yes|no|on|off|enabled?|disabled?|required|optional|<.*>|\[.*\]|%s|\?|changeme)$/i.test(v) || v.startsWith('$')) return;
				push('password', m.index! + m[0].length - m[4].length - v.length, v, m[2]);
			}
		);
	if (on('urlcred'))
		around('://', /[\w+.-]/, (c) => !/[\s/@]/.test(c), /\b[a-z][\w+.-]*:\/\/([^\s:@/]+):([^\s@/]+)@/gi, (m) => push('urlcred', m.index! + m[0].length - 1 - m[2].length, m[2]));
	if (on('rrn')) each(/(?<![\d-])\d{6}-?[1-8]\d{6}(?![\d-])/g, (m) => rrnShape(m[0]) && push('rrn', m.index!, m[0]));
	if (on('card'))
		each(/(?<![\d-])(?:\d{4}[ -]?){3}\d{1,7}(?![\d-])/g, (m) => {
			const d = m[0].replace(/[ -]/g, '');
			if (CARD_IIN.test(d) && luhn(d) && !/0{5}/.test(d)) push('card', m.index!, m[0]);
		});
	if (on('phone'))
		each(/(?<![\d.+-])(?:\+82[ -]?(?:\(0\))?(?:1[016789]|[2-6]\d?)[ -]?\d{3,4}[ -]?\d{4}|01[016789][ -]?\d{3,4}[ -]?\d{4}|0(?:2|[3-6][1-5])-\d{3,4}-\d{4}|1[5-9]\d{2}-\d{4})(?![\d-])/g, (m) => push('phone', m.index!, m[0]));
	if (on('email')) around('@', /[\w.+-]/, (c) => /[\w.-]/.test(c), /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g, (m) => !/@(example\.(com|org|net)|[\w-]+\.example)$/i.test(m[0]) && push('email', m.index!, m[0]));
	if (on('ipv4'))
		each(/(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.]|\.\d)/g, (m) => {
			if (/^(127\.0\.0\.1|0\.0\.0\.0|255\.255\.255\.\d+|192\.0\.2\.\d+|198\.51\.100\.\d+|203\.0\.113\.\d+)$/.test(m[0])) return;
			// 버전 번호 (v1.2.3.4, version 1.2.3.4) 는 둔다
			if (/\b(?:v|version|ver\.?|java|jdk|jre|openjdk|node|python|release|build)\s*$/i.test(text.slice(Math.max(0, m.index! - 9), m.index!))) return;
			push('ipv4', m.index!, m[0]);
		});
	if (on('ipv6'))
		// 끝에 IPv4 가 붙은 꼴(::ffff:10.1.2.3)도 한 주소로 잡는다
		// [0-9a-f:]* 를 세 번 이어 쓰면 콜론 16진 줄(openssl x509 -text 의 공개키·서명 값 등)이 끝에서 맞지 않을 때 쪼개는 방법마다 다시 해 본다 (3만 자에 수 초).
		// 같은 뜻을 되짚지 않는 꼴로: 콜론이 둘 이상 (앞보기) · 「16진…:」 조각을 모두 가져간 뒤 IPv4 · 아니면 16진·콜론을 끝까지 (둘 다 (?=(…))\N 으로 되짚지 않음)
		each(/(?<![\w:.])(?=[0-9a-f]*:[0-9a-f]*:)(?:(?=((?:[0-9a-f]*:)+))\1\d{1,3}(?:\.\d{1,3}){3}|(?=([0-9a-f:]+))\2)(?:%\w+)?(?![\w:]|\.\d)/gi, (m) => {
			const v = m[0].replace(/%\w+$/, '');
			const norm = ipv6Norm(v);
			// 값이 있는 칸이 둘 이상 (1::, ::2 같은 것은 빼고)
			if (!norm || norm === '::1' || norm === '::' || v.split(':').filter(Boolean).length < 2 || /^2001:db8:/i.test(norm)) return;
			// 문서용 IPv4 를 품은 것(::ffff:192.0.2.1)은 둔다
			if (/(?:^|:)(?:127\.0\.0\.1|0\.0\.0\.0|192\.0\.2\.\d+|198\.51\.100\.\d+|203\.0\.113\.\d+)$/.test(v)) return;
			push('ipv6', m.index!, m[0]);
		});
	if (on('mac')) each(/(?<![\w:-])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![\w:-])/gi, (m) => push('mac', m.index!, m[0]));
	if (on('homeuser')) each(/(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)([\w.-]+)/g, (m) => !/^(Shared|Public|Default|runner|ubuntu|root)$/i.test(m[1]) && push('homeuser', m.index! + m[0].length - m[1].length, m[1]));
	if (on('domain'))
		each(/(?<![\w@.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?![\w-]|\.\w)/gi, (m) => {
			const v = m[0];
			if (!HOST_TLD.test(v) || v !== v.toLowerCase() || PUBLIC_DOMAINS.test(v) || NOT_HOST_TLD.test(v) || o.keepDomains.some((d) => v === d || v.endsWith('.' + d))) return;
			// 자바 패키지(org.springframework.boot)·클래스 이름은 둔다
			if (/^(java|javax|jakarta|org|com|net|io|kotlin|sun|jdk)\.[a-z]+\.[a-z]/.test(v) && !/\.(com|net|org|io|kr|co\.kr)$/i.test(v)) return;
			if (/^(com|org|net|io)\.[a-z0-9]+(\.[a-z0-9]+)+$/.test(v)) return;
			push('domain', m.index!, v);
		});
	if (on('custom')) {
		// 낱말마다 정규식을 따로 돌리면 낱말 수 × 원문 길이라 (2만 개 × 2만 줄) 한 정규식으로: 같은 자리에서는 긴 낱말이 먼저
		const ws = [...new Set(o.custom.map((x) => x.trim()).filter((x) => x.length >= 2))].sort((a, b) => b.length - a.length);
		// 정규식 하나가 너무 크면 V8 이 만들지 못한다(2만 줄 ≈ 2MB 에서 Invalid regular expression): 10만 글자씩 나눠 돌리고, 겹침은 아래에서 정리
		let alt: string[] = [];
		let size = 0;
		const flush = () => {
			if (alt.length) each(new RegExp(alt.join('|'), 'gi'), (m) => push('custom', m.index!, m[0]));
			alt = [];
			size = 0;
		};
		for (const w of ws) {
			const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			const one = /^\w/.test(w) ? `(?<![\\w])${esc}(?![\\w])` : esc;
			if (size + one.length > 100000) flush();
			alt.push(one);
			size += one.length + 1;
		}
		flush();
	}

	// 겹치면 먼저 놓인 종류(위 순서)·더 긴 것을 남긴다
	const order = new Map(KINDS.map((k, i) => [k.kind, i]));
	hits.sort((a, b) => a.start - b.start || order.get(a.kind)! - order.get(b.kind)! || b.end - a.end);
	const out: Hit[] = [];
	for (const h of hits) {
		const last = out[out.length - 1];
		if (last && h.start < last.end) {
			// 뒤의 것이 더 넓고 우선순위가 같거나 높으면 바꾼다 (예: 이메일 안의 도메인 → 이메일)
			if (h.end > last.end && order.get(h.kind)! < order.get(last.kind)!) out[out.length - 1] = h;
			continue;
		}
		out.push(h);
	}
	return out;
}

// ── 바꾸기 ──
const pad = (n: number, w: number) => String(n).padStart(w, '0');
/** 원래 값의 구분자(공백·하이픈) 자리는 두고 숫자만 바꾼다 */
function keepShape(orig: string, digits: string): string {
	let i = 0;
	return orig.replace(/\d/g, () => digits[i++] ?? '0');
}
function fake(kind: Kind, v: string, n: number): string {
	switch (kind) {
		case 'rrn':
			return keepShape(v, '000000' + pad(n, 7));
		case 'card': {
			const len = v.replace(/\D/g, '').length;
			return keepShape(v, '0'.repeat(len - 4) + pad(n, 4));
		}
		case 'phone': {
			if (v.startsWith('+82')) return `+82-10-0000-${pad(n, 4)}`;
			const len = v.replace(/\D/g, '').length;
			return keepShape(v, (v.startsWith('01') ? '010' : '0').padEnd(len - 4, '0') + pad(n, 4));
		}
		case 'email':
			return `user${n}@example.com`;
		case 'ipv4':
			return n <= 254 ? `192.0.2.${n}` : n <= 508 ? `198.51.100.${n - 254}` : `203.0.113.${((n - 509) % 254) + 1}`;
		case 'ipv6':
			return `2001:db8::${n.toString(16)}`;
		case 'mac':
			return `00:00:5e:00:53:${pad(n % 256, 2)}`;
		case 'homeuser':
			return `user${n}`;
		case 'domain':
			return `host${n}.example`;
		case 'privkey':
			return v.replace(/(-----BEGIN [^-]+-----)[\s\S]*?(-----END [^-]+-----)/, `$1\n(가림 ${n})\n$2`);
		case 'jwt':
			return `<JWT-${n}>`;
		case 'apikey':
			return `${/^(AKIA|ASIA|gh[pousr]_|github_pat_|glpat-|xox[abposr]-|AIza|sk-ant-|sk-proj-|sk-|[sr]k_(?:live|test)_|SG\.|npm_|hf_|dop_v1_|shp(?:at|ca|pa|ss)_|SK)/.exec(v)?.[0] ?? ''}<가림-${n}>`;
		case 'auth':
		case 'password':
		case 'urlcred':
			return `****${n}`;
		default:
			return `[가림${n}]`;
	}
}

export function redact(text: string, o: Options): Result {
	const hits = findAll(text, o);
	const map = new Map<string, { kind: Kind; replacement: string; count: number }>();
	const seq = new Map<Kind, number>();
	const counts = new Map<Kind, number>();
	const outHits: Result['hits'] = [];
	let out = '',
		pos = 0;
	for (const h of hits) {
		// 같은 사람·서버는 대소문자가 달라도 같은 가짜 값으로
		// 비밀 값은 어디서 찾았든(쿠키·password=·URL) 같은 값이면 같은 가짜 값, 번호도 한 줄로
		const group: Kind = h.kind === 'auth' || h.kind === 'urlcred' ? 'password' : h.kind;
		const key = `${group}\u0000${['email', 'domain', 'custom', 'ipv6', 'mac'].includes(h.kind) ? h.value.toLowerCase() : h.kind === 'phone' || h.kind === 'card' || h.kind === 'rrn' ? h.value.replace(/\D/g, '') : h.value}`;
		let e = map.get(key);
		if (!e) {
			const n = (seq.get(group) ?? 0) + 1;
			seq.set(group, n);
			e = { kind: h.kind, replacement: o.style === 'tag' && h.kind !== 'privkey' ? `[${TAG[h.kind]}${n}]` : fake(h.kind, h.value, n), count: 0 };
			map.set(key, e);
		}
		e.count++;
		counts.set(h.kind, (counts.get(h.kind) ?? 0) + 1);
		out += text.slice(pos, h.start) + e.replacement;
		pos = h.end;
		outHits.push({ ...h, replacement: e.replacement });
	}
	out += text.slice(pos);
	return { text: out, hits: outHits, counts, map: new Map([...map].map(([k, v]) => [k.split('\u0000')[1], v])) };
}

export const defaultKinds = () => new Set(KINDS.filter((k) => k.on).map((k) => k.kind));
