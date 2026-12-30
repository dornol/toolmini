// 붙여 넣은 글 → 어느 도구로 열지 추천. 홈 화면의 "아무거나 붙여 넣기" 칸이 쓴다.
// 도구 모듈을 불러오지 않는 가벼운 정규식만 쓴다 (홈 화면 번들을 키우지 않으려고). 앞부분 MAX_SCAN 글자만 본다.
// 점수: 90 이상 = 그 형식만의 표식, 60~80 = 꽤 확실, 30~50 = 그럴 수도.
// 민감정보 찾기(redact.ts)는 의존성 없는 정규식 모음이라 같이 불러도 가볍다.
import { findAll, KINDS, type Kind } from './redact.js';
import { MERMAID_START } from './mermaid.js';
import { parseRegexLiteral } from './regexlit.js';
import { parseToml } from './toml.js';
import { isOpensslText, PRIVATE_DUMP } from './x509text.js';
import { isKeytoolText, parseKeytoolText } from './keytooltext.js';
import { isShowSettings } from './showsettings.js';
import { isJstat } from './jstat.js';
import { isHeapInfo } from './heapinfo.js';
import { isNmt } from './nmt.js';
import { isJavaVersion } from './javaversion.js';
import { isVmstat } from './vmstat.js';
import { isTop } from './top.js';
import { isIostat } from './iostat.js';
import { isSockets, isSsSummary } from './sockets.js';
import { isOomKill } from './oomkill.js';
import { isSystemctlStatus } from './systemctl.js';
import { isDockerPs } from './dockerps.js';
import { isLsof } from './lsof.js';
import { isTcpStat } from './tcpstat.js';
import { isSysctl } from './sysctl.js';
import { isCgroup } from './cgroup.js';
import { isProcStatus } from './procstatus.js';
import { isNginxError } from './nginxerr.js';
import { isFree, isMeminfo } from './linuxmem.js';
import { isDf } from './linuxdisk.js';
import { isLimits } from './ulimit.js';
import { uaLines, isBrowserUA, isToolUA } from './useragent.js';

const SENSITIVE = new Set<Kind>(['privkey', 'jwt', 'apikey', 'auth', 'password', 'urlcred', 'rrn', 'card', 'phone', 'email']);

export type Candidate = {
	slug: string;
	/** 같은 도구 안의 탭·입력 칸 (handoff.ts 가 페이지에 넘긴다) */
	target?: string;
	score: number;
	/** 왜 이 도구인지 (근거) */
	reason: string;
	/** 도구 이름 뒤에 붙일 말 (예: "-v 분석 탭") */
	note?: string;
};

const MAX_SCAN = 64 * 1024;

type Ctx = { t: string; lines: string[]; one: string; json: unknown | undefined; jsonOk: boolean };

const count = (lines: string[], re: RegExp, limit = 400) => {
	let n = 0;
	for (let i = 0; i < lines.length && i < limit; i++) if (re.test(lines[i])) n++;
	return n;
};

function tryJson(t: string): { ok: boolean; v?: unknown } {
	const s = t.trim();
	if (!/^[[{]/.test(s)) return { ok: false };
	try {
		return { ok: true, v: JSON.parse(s) };
	} catch {
		return { ok: false };
	}
}

type Rule = (c: Ctx, add: (x: Candidate) => void) => void;

const RULES: Rule[] = [
	// ── 한 줄 값 ──
	// RFC 7797 JWS: 내용을 떼어 낸 "헤더..서명" 또는 b64:false 라 가운데가 내용 그대로인 것. 헤더가 alg 를 가진 JSON 일 때만
	({ one }, add) => {
		const m = /^(eyJ[\w-]{5,})\.(.*)\.([\w-]+)$/.exec(one);
		if (!m || /^eyJ[\w-]*$/.test(m[2]) || m[2].includes('\n')) return;
		try {
			const h = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
			if (typeof h?.alg !== 'string') return;
			if (m[2] === '') add({ slug: 'jwt', score: 90, reason: '내용을 떼어 낸 JWS (헤더..서명, RFC 7797)' });
			else if (h.b64 === false) add({ slug: 'jwt', score: 90, reason: 'b64:false JWS (가운데가 내용 그대로, RFC 7797)' });
		} catch {
			/* 헤더가 JSON 이 아님 */
		}
	},
	({ one }, add) => {
		if (/^eyJ[\w-]{5,}\.eyJ[\w-]*\.[\w-]*$/.test(one) || /^(Bearer\s+)?eyJ[\w-]{5,}\.[\w-]+\.[\w-]*$/i.test(one)) {
			add({ slug: 'jwt', score: 95, reason: 'eyJ 로 시작하는 점 세 조각 (JWT)' });
			// OIDC id_token 이면 iss·aud·nonce·at_hash 검사로
			try {
				const b = one.replace(/^Bearer\s+/i, '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
				const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b + '='.repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0))));
				if (p && typeof p === 'object' && ('nonce' in p || 'at_hash' in p || 'auth_time' in p || p.typ === 'ID')) add({ slug: 'oauth', target: 'idt', score: 80, reason: 'OIDC id_token (nonce·at_hash·auth_time 클레임) 검사' });
			} catch {
				/* 페이로드가 JSON 이 아니면 넘어감 */
			}
		}
	},
	({ t }, add) => {
		if (/ENC\([A-Za-z0-9+/=_-]{8,}\)/.test(t)) add({ slug: 'jasypt', score: 92, reason: 'ENC(...) 로 감싼 값 (jasypt 암호문)' });
	},
	({ one, t }, add) => {
		// 이모지만 (몇 글자) → 이모지·글자 정보
		if (one && one.length <= 40 && /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u200d\ufe0f\u20e3#*0-9\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}\s])+$/u.test(one) && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(one)) add({ slug: 'emoji', score: 88, reason: '이모지 (코드 포인트·길이·utf8mb4·이스케이프)' });
		if (/Incorrect string value: '\\xF0\\x9F/i.test(t)) add({ slug: 'emoji', score: 86, reason: 'MySQL utf8mb3 에 4바이트 글자(이모지) — 어느 글자인지·utf8mb4 로' });
		// MAC 주소 하나 (mac.ts parseMac 의 꼴)
		if (/^([0-9a-f]{2}([:-])(?:[0-9a-f]{2}\2){4}[0-9a-f]{2}|[0-9a-f]{4}([.-])[0-9a-f]{4}\3[0-9a-f]{4})$/i.test(one)) add({ slug: 'ip', target: 'mac', score: 90, reason: 'MAC 주소 (표기 바꾸기·제조사·IPv6 링크 로컬)', note: 'MAC 주소 탭' });
		else if ((t.match(/(?<![0-9a-f:.-])[0-9a-f]{1,2}([:-])(?:[0-9a-f]{1,2}\1){4}[0-9a-f]{1,2}(?![0-9a-f:])|\b[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}\b/gi)?.length ?? 0) >= 2) add({ slug: 'ip', target: 'mac', score: 74, reason: 'MAC 주소 목록 (arp·ip neigh·스위치 표 — 제조사 찾기)', note: 'MAC 주소 탭' });
		// .htpasswd 줄 (이름:해시)
		if (/^[^:\s#][^:\s]*:(\$2[aby]\$\d\d\$|\$apr1\$|\{SHA\}|\$[156]\$|\{PLAIN\})\S+\s*$/m.test(t) && t.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).every((l) => /^[^:\s]+:\S/.test(l))) add({ slug: 'password-hash', target: 'htpasswd', score: 92, reason: '.htpasswd (이름:해시 — 약한 해시·겹친 이름 점검, 로그인 확인)', note: '.htpasswd 탭' });
		if (/^\$2[abxy]?\$\d\d\$[./A-Za-z0-9]{53}$/.test(one) || /^\{(bcrypt|argon2|pbkdf2|scrypt|noop|sha256)\}/.test(one) || /^\$argon2(id|i|d)\$/.test(one) || /^\$(scrypt|pbkdf2)/.test(one)) add({ slug: 'password-hash', target: 'verify', score: 93, reason: 'bcrypt·Argon2·Spring {id} 형식의 비밀번호 해시', note: '확인 탭' });
	},
	({ one }, add) => {
		if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(one)) add({ slug: 'uuid', score: 90, reason: 'UUID 형식 (버전·시각 확인)' });
		else if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(one)) add({ slug: 'uuid', score: 80, reason: 'ULID 형식 (26자 Crockford Base32)' });
	},
	({ one }, add) => {
		if (/^\d{10}(\d{3})?(\d{3})?(\d{3})?$/.test(one)) {
			const n = +one.slice(0, 10);
			if (n > 0 && n < 4102444800) add({ slug: 'timestamp', score: 85, reason: `${one.length}자리 숫자 (Unix 시각 ${one.length === 10 ? '초' : one.length === 13 ? '밀리초' : '마이크로·나노초'})` });
		} else if (/^\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/.test(one)) add({ slug: 'timestamp', score: 75, reason: '날짜·시각 (시간대 바꾸기·Unix 시각)' });
	},
	({ one }, add) => {
		const f = one.split(/\s+/);
		if (f.length >= 5 && f.length <= 7 && f.every((x) => /^([*?LW#\d,/-]|[A-Z]{3}|L-\d+)+$/i.test(x)) && f.some((x) => /[*?]/.test(x)) && !/^\d+$/.test(one.replace(/\s/g, ''))) add({ slug: 'cron', score: 88, reason: `칸 ${f.length}개의 cron 식 (${f.length === 5 ? 'Unix' : f.length === 6 ? 'Spring' : 'Quartz'})` });
		else if (/^@(yearly|annually|monthly|weekly|daily|midnight|hourly|reboot)$/.test(one)) add({ slug: 'cron', score: 88, reason: 'cron 단축 표현' });
	},
	({ one }, add) => {
		if (/^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(one) || /^[0-9a-f:]+:[0-9a-f:]*(\/\d{1,3})?$/i.test(one) && one.includes('::')) add({ slug: 'ip', score: 85, reason: one.includes('/') ? 'CIDR 대역' : 'IP 주소 (대역 계산·포함 확인)' });
	},
	({ lines }, add) => {
		const ips = lines.filter((l) => l.trim()).slice(0, 50);
		if (ips.length >= 2 && ips.every((l) => /^\s*((\d{1,3}\.){3}\d{1,3}|[0-9a-f:]+::?[0-9a-f:]*)(\/\d{1,3})?\s*$/i.test(l))) add({ slug: 'ip', score: 80, reason: `IP·CIDR ${ips.length}줄 (대역 병합·포함 확인)` });
	},
	({ one }, add) => {
		if (/^(?=.{4,253}$)(?!-)([a-z0-9-]{1,63}\.)+[a-z]{2,24}\.?$/i.test(one) && !/^\d+(\.\d+)+$/.test(one) && !/\.(js|ts|json|java|class|jar|log|txt|png|jpg|html|css|md|yml|yaml|xml|sql|sh|py|kt)$/i.test(one)) add({ slug: 'dns', score: 70, reason: '도메인 이름 (DNS 레코드 조회)' });
	},
	({ one }, add) => {
		if (/^https?:\/\/\S+$/i.test(one) || /^[\w.+-]+:\/\/?\S+[?#]\S*(code|error)=/.test(one)) {
			const q = one.replace(/^[^?#]*/, '');
			if (/[?&]response_type=/.test(q) && /[?&]client_id=/.test(q)) add({ slug: 'oauth', score: 94, reason: 'OAuth 인가 요청 URL (파라미터 풀이·PKCE 확인)' });
			else if (/[?#&]error=[a-z_]+/.test(q) && /[?#&](state|error_description|iss)=/.test(q)) add({ slug: 'oauth', score: 94, reason: 'OAuth 콜백 오류 (error 코드 풀이)' });
			else if (/[?#&]code=[^&]{8,}/.test(q) && /[?#&]state=/.test(q)) add({ slug: 'oauth', score: 92, reason: 'OAuth 콜백 (code·state 확인, 토큰 요청 curl)' });
		}
		if (/^https?:\/\/\S+$/i.test(one)) add({ slug: 'url', target: 'parse', score: /[?#%]/.test(one) ? 80 : 55, reason: 'URL (조각내기·쿼리 표)', note: '파서 탭' });
		else if (/%[0-9A-F]{2}/i.test(one) && !/\s/.test(one) && (one.match(/%[0-9A-F]{2}/gi)?.length ?? 0) >= 2) add({ slug: 'url', target: 'codec', score: 82, reason: '%XX 퍼센트 인코딩 (풀기)' });
		else if (/^[?]?[\w.%-]+=[^\s&]*(&[\w.%-]+=[^\s&]*)+$/.test(one)) add({ slug: 'url', target: 'parse', score: 70, reason: 'a=1&b=2 쿼리 문자열', note: '파서 탭' });
	},
	({ one }, add) => {
		if (/^otpauth:\/\/(totp|hotp)\//i.test(one)) add({ slug: 'otp', score: 97, reason: 'OTP 등록 주소 (지금 코드·QR)' });
		// OTP 비밀키: Base32(A-Z 2-7) 16·26·32자 무렵, 4자씩 띄어 쓴 것도. 평범한 대문자 낱말과 가르려고 숫자 2-7 을 하나 이상 요구 (그래도 낮은 점수)
		const b32 = one.replace(/[\s-]/g, '');
		if (/^[A-Z2-7]{16,128}=*$/i.test(b32) && /[2-7]/.test(b32) && /[A-Z]/i.test(b32) && (b32 === b32.toUpperCase() || b32 === b32.toLowerCase())) add({ slug: 'otp', score: 45, reason: 'Base32 문자열 (OTP 비밀키라면 지금 코드)' });
	},
	({ t }, add) => {
		// User-Agent 한 줄 또는 여러 줄 (Mozilla/5.0 (…) 또는 curl/8.5 같은 도구 이름/버전)
		const ua = uaLines(t);
		if (!ua) return;
		if (ua.some(isBrowserUA)) add({ slug: 'accesslog', score: 90, reason: ua.length > 1 ? `User-Agent ${ua.length}줄 (브라우저·OS·기기 해석)` : 'User-Agent (브라우저·OS·기기 해석)', note: 'User-Agent 해석' });
		else if (isToolUA(ua[0])) add({ slug: 'accesslog', score: 70, reason: 'HTTP 도구 User-Agent (이름·버전 해석)', note: 'User-Agent 해석' });
		else add({ slug: 'accesslog', score: 45, reason: '이름/버전 꼴 (User-Agent 라면 봇·도구 해석)', note: 'User-Agent 해석' });
	},
	({ one }, add) => {
		// 0x·0o·0b 접두어가 붙은 정수 → 진수 변환 (긴 16진수는 바이트 쪽 규칙이 본다)
		if (/^[+-]?0[bB][01][01_]*$/.test(one) || /^[+-]?0[oO][0-7][0-7_]*$/.test(one)) add({ slug: 'bytes', target: 'radix', score: 90, reason: `${/^[+-]?0[bB]/.test(one) ? '2' : '8'}진수 정수 (10·16진수·2의 보수로)`, note: '진수 변환' });
		else if (/^[+-]?0[xX][0-9a-fA-F][0-9a-fA-F_]*$/.test(one) && one.replace(/^[+-]?0[xX]|_/g, '').length <= 40) add({ slug: 'bytes', target: 'radix', score: 86, reason: '16진수 정수 (10·2진수·2의 보수로)', note: '진수 변환' });
	},
	({ one }, add) => {
		// MIME 형식·Content-Type 헤더 → HTTP 도구 MIME 탭
		const v = one.replace(/^content-type\s*:\s*/i, '');
		if (/^(application|text|image|audio|video|font|multipart|message|model)\/[\w.+-]+(\s*;\s*[\w-]+=("[^"]*"|[^\s;]+))*\s*;?$/i.test(v)) add({ slug: 'http', target: 'mime', score: 88, reason: 'MIME 형식 (확장자·nginx·Tomcat·Spring 값 비교)', note: 'MIME 탭' });
	},
	({ lines }, add) => {
		// 줄 목록에 같은 줄이 되풀이되면 → 목록 비교(중복·정렬). 평범한 글과 가르려고 짧은 줄만, 낮은 점수
		const ne = lines.map((l) => l.trim()).filter(Boolean);
		if (ne.length < 3 || ne.length > 20000 || ne.some((l) => l.length > 120)) return;
		const dup = ne.length - new Set(ne).size;
		if (dup >= 1 && dup / ne.length <= 0.9) add({ slug: 'text', target: 'list', score: 40, reason: `줄 ${ne.length}개 중 겹치는 줄 ${dup}개 (중복 제거·목록 비교)`, note: '목록 탭' });
	},
	({ one, lines }, add) => {
		// 버전 범위: npm ^1.2.3·~1.2·>=1 <2·1.x, Maven [1.0,2.0)·(,1.0], Gradle 1.+ (첫 줄이 범위, 다음 줄부터 버전 목록이어도)
		const first = (lines[0] ?? '').trim();
		const rest = lines.slice(1).map((l) => l.trim()).filter(Boolean);
		const vers = rest.length > 0 && rest.length <= 500 && rest.every((l) => /^v?\d+(\.\w+)*([-.+_][\w.]+)*$/.test(l));
		if (one || vers) {
			const r = vers ? first : one;
			if (/^\[\s*\d[\w.-]*\s*\]$/.test(r)) add({ slug: 'version', target: 'maven', score: 90, reason: 'Maven 고정 버전 [1.0] (맞는 버전 고르기)' });
			else if (/^[[(\]]\s*[\w.-]*\s*,\s*[\w.-]*\s*[\])[](\s*,\s*[[(][^\]\)]*[\])])*$/.test(r) && /\d/.test(r)) add({ slug: 'version', target: /\[$|^\]/.test(r) ? 'gradle' : 'maven', score: 90, reason: 'Maven·Gradle 버전 범위 (맞는 버전 고르기)' });
			else if (/^\d+(\.\d+)*\.\+$/.test(r) || r === 'latest.release' || r === 'latest.integration') add({ slug: 'version', target: 'gradle', score: 88, reason: 'Gradle 동적 버전 (맞는 버전 고르기)' });
			else if (/^(\^|~>?|[<>]=?|=)\s*v?\d+(\.(\d+|[xX*]))*(-[\w.]+)?(\s+[<>]=?\s*v?\d+(\.\d+)*(-[\w.]+)?)?(\s*\|\|\s*\S.*)?$/.test(r) || /^\d+(\.\d+)?\.[xX*]$/.test(r) || /^\d+\.\d+\.\d+\s+-\s+\d+\.\d+\.\d+$/.test(r))
				add({ slug: 'version', target: 'npm', score: 88, reason: 'npm 버전 범위 (맞는 버전 고르기)' });
		}
	},
	({ one }, add) => {
		if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(one) || /^(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|hwb)\(.*\)$/i.test(one)) add({ slug: 'color', score: 92, reason: '색상 값' });
	},
	({ one, t }, add) => {
		// gzip·zlib 을 Base64·16진수로 적은 것 (H4sI = 1F 8B 08, eJ = 78 9C/DA/01), Basic 인증 헤더
		const z = t.trim().replace(/\s+/g, '');
		if (/^H4sI[A-Za-z0-9+/_-]{8,}={0,2}$/.test(z)) add({ slug: 'base64', target: 'gzip', score: 94, reason: 'gzip 을 Base64 로 적은 것 (H4sI…, 풀어 보기)', note: 'gzip 칸' });
		else if (/^eJ[xyzwz-][A-Za-z0-9+/_-]{8,}={0,2}$/.test(z) || /^(0x)?1f8b08[0-9a-f]{14,}$/i.test(z)) add({ slug: 'base64', target: 'gzip', score: 90, reason: /^eJ/.test(z) ? 'zlib 을 Base64 로 적은 것 (eJ…, 풀어 보기)' : 'gzip 바이트 (1f 8b, 풀어 보기)', note: 'gzip 칸' });
		if (/^\s*((proxy-)?authorization\s*:\s*)?basic\s+[A-Za-z0-9+/]+={0,2}\s*$/i.test(one)) add({ slug: 'base64', target: 'basic', score: 93, reason: 'HTTP Basic 인증 헤더 (아이디·비밀번호 풀기)', note: 'Basic 인증 칸' });
		const s = one.replace(/\s+/g, '');
		if (s.length < 16 || /^[0-9]+$/.test(s)) return;
		if (/^[A-Za-z0-9+/]+={0,2}$/.test(s) && s.length % 4 === 0 && /[A-Z]/.test(s) && /[a-z]/.test(s) && /\d|[+/]/.test(s)) {
			add({ slug: 'base64', score: 65, reason: 'Base64 글자만 있고 길이가 4의 배수' });
			add({ slug: 'protobuf', score: 35, reason: 'Base64 로 된 바이너리라면 Protobuf 일 수도' });
		} else if (/^[A-Za-z0-9_-]+$/.test(s) && /[_-]/.test(s) && s.length >= 20 && /[A-Z]/.test(s) && /[a-z]/.test(s)) add({ slug: 'base64', score: 50, reason: 'URL-safe Base64 로 보임' });
		else if (/^(0x)?([0-9a-f]{2}[\s:]?){8,}$/i.test(t.trim().replace(/\n/g, ' ')) && !/^[0-9a-f]{32}$|^[0-9a-f]{40}$|^[0-9a-f]{64}$|^[0-9a-f]{128}$/i.test(s)) {
			add({ slug: 'protobuf', score: 55, reason: '16진수 바이트 (Protobuf 메시지 풀기)' });
			add({ slug: 'bytes', target: 'bytes', score: 50, reason: '16진수 바이트 (문자열·정수로 해석)', note: '바이트 해석' });
		}
		if (/^[0-9a-f]{32}$|^[0-9a-f]{40}$|^[0-9a-f]{64}$|^[0-9a-f]{128}$/i.test(s)) add({ slug: 'hash', score: 55, reason: `16진수 ${s.length}자 (${s.length === 32 ? 'MD5' : s.length === 40 ? 'SHA-1' : s.length === 64 ? 'SHA-256' : 'SHA-512'} 해시와 비교)` });
	},
	({ t }, add) => {
		const m = t.slice(0, 4000).match(/[ÃÂìíëêä][\u0080-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g);
		const k = t.slice(0, 4000).match(/[¾¿À-ÞÇ][À-þ¡-¿]/g);
		if ((m?.length ?? 0) >= 3) add({ slug: 'mojibake', score: 85, reason: 'ì•ˆë…• 처럼 UTF-8 을 다른 인코딩으로 읽은 흔적' });
		else if ((k?.length ?? 0) >= 4 && !/[가-힣]/.test(t.slice(0, 4000))) add({ slug: 'mojibake', score: 60, reason: '¾È³ç 처럼 EUC-KR 을 잘못 읽은 흔적' });
	},

	// ── 인증서·키 ──
	({ t }, add) => {
		const cert = /-----BEGIN (CERTIFICATE|TRUSTED CERTIFICATE)-----/.test(t);
		if (/-----BEGIN (CERTIFICATE|TRUSTED CERTIFICATE|CERTIFICATE REQUEST|NEW CERTIFICATE REQUEST|PKCS7)-----/.test(t)) add({ slug: 'x509', score: 96, reason: 'PEM 인증서·CSR' });
		// keytool -list [-v] · -printcert 출력 (영어·한국어): /keystore 의 keytool 출력 읽기
		if (isKeytoolText(t)) {
			const k = parseKeytoolText(t);
			const n = k.entries.length + k.certs.length;
			if (!n && k.errors.length) add({ slug: 'keystore', target: 'keytool', score: 80, reason: `keytool 오류 출력 (${k.errors[0].slice(0, 60)}) — 원인과 다시 찍는 법` });
			else if (n) add({ slug: 'keystore', target: 'keytool', score: 93, reason: `keytool ${k.certs.length && !k.entries.length ? '-printcert' : k.verbose ? '-list -v' : '-list'} 출력 (${k.entries.length ? `항목 ${k.entries.length}개` : `인증서 ${k.certs.length}개`}, 만료일·체인 보기)` });
		}
		// PEM 없이 openssl x509|req -text 출력만 (-noout): 글로 적힌 항목을 읽는다
		else if (isOpensslText(t)) add({ slug: 'x509', score: 92, reason: /^Certificate Request:/m.test(t) ? 'openssl req -text 출력 (CSR 내용)' : 'openssl x509 -text 출력 (인증서 내용)', note: 'PEM 이 없으면 서명·지문은 못 봄' });
		// 개인 키 숫자 출력 (openssl rsa|ec|pkey -text): 남에게 보내지 말 것
		if (PRIVATE_DUMP.test(t) && /^(?:privateExponent|priv):/m.test(t)) add({ slug: 'mask', score: 90, reason: '개인 키를 숫자로 풀어 쓴 출력 (openssl rsa·ec·pkey -text): 이 숫자로 키를 다시 만들 수 있음, 보내기 전에 가리기' });
		// 개인키 + 인증서 묶음 (cert.pem + key.pem, 암호 걸린 키 포함): Spring Boot·Tomcat 용 PKCS12·JKS 로 묶는 것이 흔한 일
		if (cert && /-----BEGIN ((RSA |EC |ENCRYPTED )?PRIVATE KEY)-----/.test(t)) add({ slug: 'keystore', score: 92, reason: '개인키 + 인증서 (PKCS12·JKS 로 묶기)', note: 'PEM 에서 추가' });
		else if (cert) {
			/* 인증서만: x509 */
		} else if (/-----BEGIN ((RSA |EC |ENCRYPTED )?PRIVATE KEY|PUBLIC KEY)-----/.test(t)) {
			// OpenSSH 형식(-----BEGIN OPENSSH PRIVATE KEY-----)은 키스토어가 읽지 못한다: /ssh 가 먼저, JWT 서명은 둘째로 (아래 규칙)
			add({ slug: 'keystore', score: 60, reason: 'PEM 키 (키스토어에 넣기)' });
			add({ slug: 'jwt', target: 'sign', score: 40, reason: 'PEM 키 (JWT 서명·검증)', note: '서명 탭' });
		}
	},
	({ t, lines }, add) => {
		// SSH 키·authorized_keys·known_hosts·config
		const keyLines = count(lines, /^(\S+\s+)?(ssh-(ed25519|rsa|dss)|ecdsa-sha2-nistp\d+|sk-[\w-]+@openssh\.com) AAAA[A-Za-z0-9+/]/, 500);
		if (/-----BEGIN OPENSSH PRIVATE KEY-----|^PuTTY-User-Key-File-\d+:/m.test(t)) add({ slug: 'ssh', target: 'key', score: 95, reason: /PuTTY/.test(t) ? 'PuTTY .ppk 키' : 'OpenSSH 개인키', note: '키 탭' });
		else if (/-----BEGIN (RSA|EC) PRIVATE KEY-----/.test(t)) add({ slug: 'ssh', target: 'key', score: 65, reason: 'PEM 개인키 (SSH 키 형식·지문)', note: '키 탭' });
		else if (/-----BEGIN (ENCRYPTED )?PRIVATE KEY-----/.test(t) && !/-----BEGIN CERTIFICATE-----/.test(t)) add({ slug: 'ssh', target: 'key', score: 45, reason: /ENCRYPTED/.test(t) ? '암호 걸린 PKCS#8 개인키 (SSH 키로 쓰는 경우, 비밀번호로 풀어 지문)' : 'PKCS#8 개인키 (SSH 키로 쓰는 경우)', note: '키 탭' });
		// /jwt 서명 탭도 OpenSSH 개인키(id_ed25519·id_ecdsa·id_rsa)와 PuTTY .ppk 로 서명한다 (openssh-jwk.ts)
		if (/-----BEGIN OPENSSH PRIVATE KEY-----|^PuTTY-User-Key-File-[23]:/m.test(t)) add({ slug: 'jwt', target: 'sign', score: 40, reason: /PuTTY/.test(t) ? 'PuTTY .ppk 키 (JWT 서명)' : 'OpenSSH 개인키 (JWT 서명)', note: '서명 탭' });
		if (/---- BEGIN SSH2 PUBLIC KEY ----/.test(t)) add({ slug: 'ssh', target: 'key', score: 93, reason: 'SSH2(RFC4716) 공개키', note: '키 탭' });
		else if (keyLines) add({ slug: 'ssh', target: 'key', score: 94, reason: /^\|1\||^@(cert-authority|revoked)/m.test(t) ? 'known_hosts' : keyLines > 1 ? `SSH 공개키 ${keyLines}줄 (authorized_keys)` : 'SSH 공개키', note: '키 탭' });
		const cfgKeys = count(lines, /^\s+(HostName|User|Port|IdentityFile|ProxyJump|ProxyCommand|IdentitiesOnly|ForwardAgent|ServerAliveInterval)\s/i, 500);
		if (/^\s*(Host|Match)\s+\S/im.test(t) && cfgKeys >= 1) add({ slug: 'ssh', target: 'config', score: 92, reason: `ssh config (Host 블록, 옵션 ${cfgKeys}줄)`, note: 'config 탭' });
		// 서버 sshd_config (head 로 조각까지 뽑은 것, sshd -T 출력 포함): 서버에만 있는 옵션
		const sshdKeys = count(lines, /^\s*(PermitRootLogin|UsePAM|Subsystem|AuthorizedKeysFile|AllowUsers|AllowGroups|DenyUsers|ChallengeResponseAuthentication|X11Forwarding|AcceptEnv|ListenAddress|HostKey|PrintMotd|PermitEmptyPasswords|MaxAuthTries|ClientAliveInterval|UseDNS|StrictModes|AllowTcpForwarding|PermitOpen|UsePrivilegeSeparation|LoginGraceTime|ForceCommand|ChrootDirectory|PermitTTY)\s/i, 500);
		const serverish = !/^\s*Host\s/im.test(t) && /^(Match\s+(User|Group|Address)\s|(PasswordAuthentication|PubkeyAuthentication|KbdInteractiveAuthentication)\s+(yes|no)\s*$)/im.test(t);
		if (sshdKeys >= 2 || (sshdKeys >= 1 && serverish) || /^==> \/etc\/ssh\/sshd_config/m.test(t)) add({ slug: 'ssh', target: 'sshd', score: 93, reason: `sshd_config (서버 설정, 서버 전용 옵션 ${sshdKeys}줄)`, note: 'sshd_config 탭' });
	},

	// ── 명령·설정 ──
	({ t }, add) => {
		if (/^\s*(\$\s*)?curl\s+/m.test(t.slice(0, 2000)) && !/^\* |\d\* [A-Z]|^curl: \(\d+\)/m.test(t) && !/^[<>] /m.test(t)) add({ slug: 'curl', target: 'convert', score: 93, reason: 'curl 명령 (fetch·Java·Python 코드로 바꾸기)' });
		else if (/^\s*fetch\(\s*["'`]https?:/m.test(t)) add({ slug: 'curl', target: 'convert', score: 85, reason: 'fetch(...) 호출 (curl 로 바꾸기)' });
		else if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \S+ HTTP\/[\d.]+\r?\n([\w-]+: .*\r?\n?)+/.test(t.trimStart())) add({ slug: 'curl', target: 'convert', score: 80, reason: 'HTTP 요청 원문' });
	},
	({ t, lines }, add) => {
		const star = count(lines, /^\* |[\d-]\* [A-Z]/), gt = count(lines, /^> /), lt = count(lines, /^< /), data = count(lines, /^[{}] \[\d+ bytes data\]/);
		const cmdV = /^(\$ )?curl\b.*(\s-[a-zA-Z]*v|--verbose)\b/m.test(t.slice(0, 3000)) && /^curl: \(\d+\)|\* (Trying|Connected|Could not resolve|Host )/m.test(t);
		if (!cmdV && (star + gt + lt + data < 4 || !(gt || lt || /\* (Trying|Connected|connect to|Could not resolve|Host )/.test(t)))) return;
		const tlsish = /SSL certificate problem|SSL: no alternative|certificate (has )?expired|unable to get local issuer|TLS alert|SSL_connect|schannel|handshake failure|wrong version number|SSL routines/i.test(t);
		add({ slug: 'curl', target: 'verbose', score: tlsish ? 78 : 92, reason: `curl -v 출력 (* ${star}줄, > ${gt}줄, < ${lt}줄)`, note: '-v 분석 탭' });
		if (tlsish) add({ slug: 'tls', score: 90, reason: 'curl -v 출력에 TLS·인증서 오류' });
		else if (/^\* (SSL connection using|TLSv1\.[0-3] \()/m.test(t)) add({ slug: 'tls', score: 40, reason: 'curl -v 출력에 TLS 핸드셰이크' });
		else if (/curl\b.*https:\/\//.test(t.slice(0, 3000))) add({ slug: 'tls', score: 35, reason: 'https 주소로 보낸 curl -v (TLS 단계 보기)' });
	},
	({ t }, add) => {
		if (/^CONNECTED\(0/m.test(t) || /^(\$ )?openssl s_client/m.test(t) || (/^Certificate chain$/m.test(t) && /^SSL handshake has read/m.test(t))) add({ slug: 'tls', score: 96, reason: 'openssl s_client 출력' });
	},
	({ t, lines }, add) => {
		const d = count(lines, /^debug[123]: /);
		let sl = 0;
		if (d >= 3 || /^OpenSSH_[\d.]+p?\d*,/m.test(t)) add({ slug: 'ssh', score: d >= 3 ? 96 : 70, reason: `ssh -v 출력 (debug 줄 ${d}개)` });
		else if (lines.length <= 8 && /^\s*(\$\s*)?(sudo\s+)?(ssh|autossh)\s/.test(t) && /\s-[a-zA-Z]*[LRD]\s*\S|\b(Local|Remote|Dynamic)Forward[= ]/.test(t)) add({ slug: 'ssh', target: 'tunnel', score: 90, reason: 'ssh 터널 명령 (-L·-R·-D 풀어 보기)', note: '터널 탭' });
		// sshd 서버 로그 (journalctl -u ssh, auth.log, secure): ssh -v 출력이 아닌데 sshd 프로세스 줄이 있음
		else if ((sl = count(lines, /^(\S+:)?(\d{4}-\d\d-\d\dT\S+|[A-Z][a-z]{2}\s+\d+ [\d:.]+)\s+\S+\s+(\w+\.\w+\s+)?sshd(-session|-auth)?(\[\d+\])?: /, 2000)) >= 1) add({ slug: 'ssh', target: 'slog', score: 94, reason: `sshd 서버 로그 (sshd 줄 ${sl}개)`, note: '서버 로그 탭' });
		else if (count(lines, /^(Accepted \S+ for \S+ from|Failed (password|publickey) for|Invalid user \S* ?from|Connection closed by (authenticating|invalid) user|Authentication refused: |User \S+ (from \S+ )?not allowed because|Server listening on \S+ port)/, 2000) >= 1) add({ slug: 'ssh', target: 'slog', score: 88, reason: 'sshd 로그 (sshd -D -e·docker logs)', note: '서버 로그 탭' });
		else if (/Permission denied \((publickey|password|keyboard-interactive)|Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|^ssh: connect to host|^ssh: Could not resolve hostname|kex_exchange_identification/m.test(t)) add({ slug: 'ssh', score: 80, reason: 'ssh 오류 메시지 (ssh -vvv 로 다시 실행하면 단계별로 봄)' });
	},
	({ t }, add) => {
		const s = t.slice(0, 8000);
		if (/^\s*FROM\s+[\w./:@${}-]+(\s+AS\s+\w+)?\s*$/im.test(s) && /^\s*(RUN|COPY|CMD|ENTRYPOINT|WORKDIR|ADD|ENV|EXPOSE|ARG)\s/im.test(s)) add({ slug: 'docker', target: 'dockerfile', score: 94, reason: 'Dockerfile (FROM·RUN·COPY)', note: 'Dockerfile 점검' });
		else if (/^\s*(CONTAINER( ID)?|NAME|ID)\s+.*\bMEM USAGE \/ LIMIT\b/m.test(s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')) || /^\{.*"MemUsage":".*"(Name|Container)":/m.test(s)) add({ slug: 'docker', target: 'stats', score: 95, reason: 'docker stats 출력 (컨테이너 메모리 사용·한도)', note: 'docker stats 탭' });
		else if (isDockerPs(s)) add({ slug: 'docker', target: 'ps', score: 95, reason: 'docker ps -a · docker inspect (컨테이너가 왜 죽었나: 종료 코드·OOMKilled·재시작)', note: '컨테이너 상태 탭' });
		else if (/^TYPE\s+TOTAL\s+ACTIVE\s+SIZE\s+RECLAIMABLE\s*$/m.test(s) || /^Images space usage:\s*$/m.test(s) || /^\{.*"Reclaimable":.*"Type":"Images"/m.test(s)) add({ slug: 'docker', target: 'df', score: 95, reason: 'docker system df 출력 (디스크 정리)', note: '디스크 탭' });
		else if (isShowSettings(s)) add({ slug: 'docker', target: 'jvm', score: 93, reason: 'java -XshowSettings 출력 (컨테이너 한도·JVM 이 잡은 최대 힙을 계산과 맞추기)', note: 'JVM 메모리 탭' });
		else if (/^(NAMESPACE\s+)?(POD\s+)?NAME\s+CPU\(cores\)\s+MEMORY\(bytes\)/m.test(s)) add({ slug: 'docker', target: 'stats', score: 93, reason: 'kubectl top pods 출력 (파드 메모리 사용·한도)', note: 'docker stats 탭' });
		else if (/^\s*(\$\s*)?(sudo\s+)?docker\s+(container\s+)?(run|create)\s/m.test(s)) add({ slug: 'docker', target: 'run', score: 93, reason: 'docker run 명령 (compose 로 바꾸기)' });
		else if (/^services:\s*$/m.test(s) && /^\s{2,}image:|^\s{2,}build:/m.test(s)) add({ slug: 'docker', target: 'compose', score: 90, reason: 'docker compose 파일 (services:)', note: 'compose → run' });
		else if (/^apiVersion:\s*\S+/m.test(s) && /^kind:\s*\S+/m.test(s)) add({ slug: 'yaml', score: 55, reason: 'Kubernetes 매니페스트 (YAML 변환)' });
	},
	({ t }, add) => {
		const s = t.slice(0, 20000);
		if (/^services:\s*$/m.test(s) && /^\s{2,}(image|build):/m.test(s)) {
			const n = (s.match(/^\s{2,}(image|build):/gm) ?? []).length;
			add({ slug: 'docker', target: 'topology', score: n > 1 ? 91 : 75, reason: `compose 서비스 ${n}개 구조 그림·끊긴 연결`, note: '구조 그림 탭' });
		} else if (/^apiVersion:\s*\S+/m.test(s) && /^kind:\s*(Deployment|StatefulSet|DaemonSet|Service|Ingress|ConfigMap|Secret|PersistentVolumeClaim|HorizontalPodAutoscaler|Pod|CronJob|Job)\s*$/m.test(s)) {
			const n = (s.match(/^kind:/gm) ?? []).length;
			add({ slug: 'docker', target: 'topology', score: n > 1 ? 92 : 70, reason: `Kubernetes 리소스 ${n}개 (Ingress → Service → 파드 연결 확인)`, note: '구조 그림 탭' });
		}
	},
	({ t }, add) => {
		// nginxconf.ts 의 looksLikeNginx 와 같은 판정
		if (/^\s*(server|location\s+\S+|http|upstream\s+\S+)\s*\{/m.test(t) && /;\s*$/m.test(t) && /\b(listen|proxy_pass|server_name|root|location)\b/.test(t)) add({ slug: 'nginx', target: 'read', score: 90, reason: 'nginx 설정 (요청이 어느 server·location 으로 가는지, proxy_pass 뒤 주소 따라가기)', note: '설정 읽기 탭' });
		if (isNginxError(t)) add({ slug: 'nginx', target: 'errlog', score: 95, reason: 'nginx error.log · nginx -t (502·504·413·403 이 왜 났나)', note: '오류 로그 탭' });
	},

	// ── 메트릭·락·CORS·업그레이드·날짜 패턴 ──
	({ t, jsonOk, json, lines }, add) => {
		const s = t.slice(0, 30000);
		// Prometheus·OpenMetrics (metrics.ts looksLikeMetrics 와 같은 판정)
		const typed = (s.match(/^# (TYPE|HELP) [a-zA-Z_:][\w:]* /gm) ?? []).length;
		const samples = (s.match(/^[a-zA-Z_:][\w:]*(\{[^}]*\})? [-+]?(\d[\d.eE+-]*|NaN|\+?Inf)( \d+)?$/gm) ?? []).length;
		if (typed >= 2 || samples >= 5) add({ slug: 'metrics', score: /\b(jvm_|http_server_requests|hikaricp_|tomcat_|process_uptime)/.test(s) ? 95 : 88, reason: `Prometheus 메트릭 (${samples}줄, 풀·스레드·힙·느린 URI)` });
		else if (jsonOk && json && typeof json === 'object' && ((('name' in json) && 'measurements' in json) || (Array.isArray((json as { names?: unknown }).names) && /"jvm\.|"http\.server/.test(s)))) add({ slug: 'metrics', score: 93, reason: '/actuator/metrics 응답' });
		else if (/^\s*\{"name":"[\w.]+".*"measurements":/m.test(s)) add({ slug: 'metrics', score: 90, reason: '/actuator/metrics 응답 여러 개' });
		// 데드락·락 대기 (locks.ts looksLikeLocks 와 같은 판정)
		if (/LATEST DETECTED DEADLOCK|\*\*\* \(\d\) TRANSACTION:|RECORD LOCKS space id \d+/.test(s)) add({ slug: 'locks', score: 96, reason: 'InnoDB 데드락 기록 (SHOW ENGINE INNODB STATUS)' });
		else if (/deadlock detected/i.test(s) && /Process \d+ waits for/.test(s)) add({ slug: 'locks', score: 96, reason: 'PostgreSQL 데드락 로그' });
		else if (/\b(waiting_pid|blocking_pid|waiting_trx_id|blocking_trx_id)\b/.test(s) || (/\bENGINE_LOCK_ID\b|\bLOCK_MODE\b.*\bLOCK_DATA\b/.test(s)) || (/\blocktype\b.*\bgranted\b/.test(s))) add({ slug: 'locks', score: 90, reason: '락 대기 조회 결과 (data_locks·sys.innodb_lock_waits·pg_locks)' });
		else if (/Deadlock found when trying to get lock|Lock wait timeout exceeded|DeadlockLoserDataAccessException|CannotAcquireLockException|canceling statement due to lock timeout/.test(s)) add({ slug: 'locks', score: 72, reason: '데드락·락 대기 오류 메시지' });
		// CORS: 브라우저 콘솔 문구
		if (/has been blocked by CORS policy|Cross-Origin Request Blocked|due to access control checks|is not allowed by Access-Control-Allow-(Origin|Headers|Methods)|Preflight response is not successful/.test(s)) add({ slug: 'http', target: 'cors', score: 96, reason: '브라우저 CORS 오류 (왜 막혔는지, Spring·nginx 설정)', note: 'CORS 점검 탭' });
		else if (/^[<>]?\s*access-control-allow-origin:/im.test(s) || (/^>\s*OPTIONS /m.test(s) && /^>\s*Origin:/im.test(s))) add({ slug: 'http', target: 'cors', score: 60, reason: 'CORS 응답 헤더 (통과 여부 점검)', note: 'CORS 점검 탭' });
		// 보안 헤더: 응답 헤더 속 CSP·HSTS·X-Frame-Options… 또는 CSP 값만
		const sec = s.match(/^<?\s*(content-security-policy(-report-only)?|strict-transport-security|x-frame-options|referrer-policy|permissions-policy|x-content-type-options)\s*:/gim)?.length ?? 0;
		if (sec >= 2) add({ slug: 'http', target: 'security', score: 84, reason: `보안 헤더 ${sec}개 (CSP·HSTS·쿠키 속성 점검, Spring Security·nginx 설정)`, note: '보안 헤더 탭' });
		else if (sec === 1) add({ slug: 'http', target: 'security', score: 70, reason: '보안 헤더 (CSP·HSTS 등 점검)', note: '보안 헤더 탭' });
		else if (lines.length <= 3 && /^\s*(default-src|script-src|frame-ancestors|object-src)\s+[^;]+(;\s*[a-z-]+(\s+[^;]*)?)*;?\s*$/i.test(s.trim())) add({ slug: 'http', target: 'security', score: 80, reason: 'Content-Security-Policy 값 (지시어마다 점검)', note: '보안 헤더 탭' });
	},
	({ t, one }, add) => {
		const s = t.slice(0, 30000);
		// Boot 업그레이드: 옛 설정 키·javax·옛 Security API·Boot 2 빌드
		const oldKeys = s.match(/^\s*(spring\.redis\.|management\.metrics\.export\.|server\.max-http-header-size|spring\.jpa\.hibernate\.use-new-id-generator-mappings|spring\.datasource\.initialization-mode|spring\.mvc\.throw-exception-if-no-handler-found)/gm)?.length ?? 0;
		// YAML 은 중첩이라 spring: 아래 redis:, 들여 쓴 initialization-mode·max-http-header-size 같은 키도 본다
		const nested = (/^spring:\s*$/m.test(s) && /^ {2}redis:\s*$/m.test(s) ? 1 : 0) + (s.match(/^\s+(initialization-mode|max-http-header-size|use-new-id-generator-mappings|throw-exception-if-no-handler-found):/gm)?.length ?? 0);
		if (oldKeys + nested) add({ slug: 'boot-upgrade', score: 82, reason: `Boot 3·4 에서 바뀐 설정 키 ${oldKeys + nested}개` });
		else if (/\bWebSecurityConfigurerAdapter\b|\.antMatchers\(|\.authorizeRequests\(\)/.test(s)) add({ slug: 'boot-upgrade', score: 80, reason: 'Spring Security 5 코드 (Boot 3·4 로 올리기)' });
		else if (/^import javax\.(persistence|servlet|validation|annotation\.PostConstruct)\b/m.test(s) && /org\.springframework/.test(s)) add({ slug: 'boot-upgrade', score: 78, reason: 'javax.* 를 쓰는 Spring 코드 (jakarta 로)' });
		else if (/<artifactId>spring-boot-starter-parent<\/artifactId>\s*<version>2\./.test(s) || /org\.springframework\.boot['"]?\)?\s*version\s*['"]2\./.test(s)) add({ slug: 'boot-upgrade', score: 70, reason: 'Spring Boot 2 빌드 파일 (3·4 로 올릴 때 바뀌는 것)' });
		else if (/^org\.springframework\.boot\.autoconfigure\.EnableAutoConfiguration\s*=/m.test(s)) add({ slug: 'boot-upgrade', score: 80, reason: 'spring.factories 자동 설정 등록 (Boot 3 에서 바뀜)' });
		// 날짜 포맷 패턴 한 줄 (숫자 없음, 날짜 글자 둘 이상)
		if (one && one.length <= 80 && !/\d{2}|https?:/.test(one.replace(/HH(12|24)/g, ''))) {
			const n = (one.match(/yyyy|yy|YYYY|MM|dd|DD|HH24|HH|hh|mm|MI|ss|SS|SSS|%[YymdHIMSijfpbBaAe]|'T'|\[T\]|EEE/g) ?? []).length;
			if (n >= 2 && /^[\w%:'"., /\-\[\]+()年月日시분초년월일]+$/.test(one)) add({ slug: 'date-format', score: 86, reason: '날짜 포맷 패턴 (풀어 보기·함정·다른 언어로)' });
		}
	},

	// ── 로그 ──
	// 애플리케이션 로그: 시각 + 레벨 줄이 여럿 (logback·log4j2 패턴, JSON 로그). 무거운 applog.ts 는 부르지 않는다
	({ t, lines }, add) => {
		const head = count(lines, /^(\S+\s+){0,2}\[?\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d[.,]?\d*\S*\]?\s+(.{0,60}\s)?\[?(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\]?\s/, 3000);
		const json = count(lines, /^\{.*"(@timestamp|timestamp|time|instant)"\s*:/, 3000) && count(lines, /^\{.*"(level|log\.level|severity)"\s*:\s*"[A-Za-z]+"/, 3000);
		const n = Math.max(head, json);
		if (n < 3) return;
		const BAD = /\b(ERROR|WARN|FATAL)\b|"(ERROR|WARN)"/;
		const failed = /APPLICATION FAILED TO START|Application run failed/.test(t);
		// 기동 로그로 시작해도 Started … 뒤에 WARN·ERROR 가 이어지면 운영 중 로그로 본다 (기동 분석은 둘째로)
		const m = /Started \S+ in [\d.]+ seconds/.exec(t);
		const after = m ? t.slice(m.index) : '';
		const running = !!m && (/\bERROR\b|"ERROR"/.test(after) || (after.match(/\bWARN\b|"WARN"/g)?.length ?? 0) >= 3);
		const startupOnly = /:: Spring Boot ::|Starting \S+ (v[\w.-]+ )?using Java|Started \S+ in [\d.]+ seconds/.test(t) && !running;
		const score = failed ? 60 : running ? 95 : startupOnly ? 60 : BAD.test(t) ? 91 : 78;
		add({ slug: 'applog', score, reason: `${json >= head ? 'JSON' : '애플리케이션'} 로그 ${n}줄 (예외 묶기·요청별 traceId·시간대 그래프)` });
	},
	({ t, lines }, add) => {
		const banner = /:: Spring Boot ::/.test(t);
		const failed = /APPLICATION FAILED TO START/.test(t);
		const started = /Started \S+ in [\d.]+ seconds/.test(t);
		const starting = /Starting \S+ (v[\w.-]+ )?using Java/.test(t);
		const springLines = count(lines, /\s(INFO|WARN|ERROR|DEBUG)\s+\d+\s+---\s+\[/, 2000);
		const runFailed = /SpringApplication\s*(--|:)\s*Application run failed/.test(t);
		if (/UnsupportedClassVersionError/.test(t)) add({ slug: 'jar', score: 70, reason: 'UnsupportedClassVersionError (class 버전 ↔ Java 버전 풀이)' });
		if (runFailed && !(banner || failed)) add({ slug: 'spring-startup', score: 93, reason: 'SpringApplication: Application run failed' });
		else if (banner || failed || started || starting) add({ slug: 'spring-startup', score: failed ? 97 : 92, reason: failed ? 'APPLICATION FAILED TO START 보고' : banner ? 'Spring Boot 배너' : started ? 'Started … in N seconds' : 'Starting … using Java' });
		else if (springLines >= 3) add({ slug: 'spring-startup', score: 55, reason: `Spring Boot 형식 로그 ${springLines}줄` });
	},
	({ t }, add) => {
		if (/^\s*\{\s*"springBootVersion"\s*:/.test(t) || (/"timeline"\s*:/.test(t) && /"startupStep"\s*:/.test(t))) add({ slug: 'spring-startup', score: 96, reason: '/actuator/startup JSON' });
	},
	({ t, lines }, add) => {
		const at = count(lines, /^\s+at [\w$.<>/]+\(.*\)\s*$/, 3000);
		const dump = /^Full thread dump/m.test(t) || count(lines, /^"[^"]+" #?\d*.*(prio|tid|nid)=/, 3000) >= 2;
		const jcmdFile = /^\s*\d+\n\d{4}-\d\d-\d\dT[\d:.]+Z\n[^\n]+\n\n#\d+ "/.test(t) || (/"threadDump"\s*:/.test(t) && /"threadContainers"\s*:/.test(t));
		if (jcmdFile) add({ slug: 'stacktrace', target: 'dump', score: 95, reason: '스레드 덤프 (jcmd Thread.dump_to_file, 가상 스레드)', note: '스레드 덤프 탭' });
		else if (dump) add({ slug: 'stacktrace', target: 'dump', score: 95, reason: '스레드 덤프 (jstack·jcmd Thread.print)', note: '스레드 덤프 탭' });
		else if (at >= 2) {
			const spring = /APPLICATION FAILED TO START|:: Spring Boot ::/.test(t);
			add({ slug: 'stacktrace', target: 'trace', score: spring ? 70 : 92, reason: `Java 예외 스택 (at … 줄 ${at}개${/^Caused by: /m.test(t) ? ', Caused by' : ''})` });
		} else if (/^Traceback \(most recent call last\):/m.test(t)) add({ slug: 'stacktrace', target: 'trace', score: 50, reason: 'Python Traceback (Java 중심 도구)' });
	},
	({ t, lines }, add) => {
		const ul = count(lines, /^\[[^\]]+\](\[[^\]]+\])*\[(info|debug|trace|warning)\s*\]\[gc[\w,]*\s*\]/, 500);
		const j8 = count(lines, /\[(GC|Full GC) \(|\[GC pause|\[ParNew|\[PSYoungGen|\[CMS-|^\d+\.\d+: \[GC/, 500);
		const ul2 = count(lines, /\bGC\(\d+\) (Pause|Concurrent|Garbage Collection)/, 500);
		if (isJstat(t)) add({ slug: 'gclog', score: 94, reason: 'jstat -gcutil · -gc 출력 (Old 사용률·Full GC·GC 시간 비율)' });
		else if (isHeapInfo(t)) add({ slug: 'gclog', score: 94, reason: 'jcmd GC.heap_info 출력 (세대별 사용량·최대 힙·Metaspace)' });
		else if (isNmt(t)) add({ slug: 'gclog', score: 94, reason: 'jcmd VM.native_memory 출력 (힙 밖 메모리: 스레드·Code·GC·direct buffer)' });
		if (ul + j8 + ul2 >= 2) add({ slug: 'gclog', score: 95, reason: ul ? '-Xlog:gc 통합 로그' : j8 ? 'JDK 8 GC 로그' : 'GC(n) Pause 줄' });
	},
	({ t, lines }, add) => {
		const g = count(lines, /^([|+\\ ] {4})*[+\\]--- [\w.-]+:[\w.-]+/, 2000);
		const m = count(lines, /^(\[INFO\] )?([|+\\ ] {2})*[+\\]- [\w.-]+:[\w.-]+:[\w-]+:/, 2000);
		if (g >= 2) add({ slug: 'deps', score: 95, reason: `gradle dependencies 트리 (${g}줄)` });
		else if (m >= 2) add({ slug: 'deps', score: 95, reason: `mvn dependency:tree (${m}줄)` });
		if (g >= 2 || m >= 2) add({ slug: 'vuln', score: 70, reason: '트리의 라이브러리 버전에 걸린 취약점(CVE) 검사' });
		else if (/^\s*(\w+Classpath|compileClasspath|runtimeClasspath) - /m.test(t)) add({ slug: 'deps', score: 70, reason: 'Gradle 구성 이름' });
	},
	({ lines }, add) => {
		const ne = lines.filter((l) => l.trim()).slice(0, 100);
		if (!ne.length) return;
		const clf = ne.filter((l) => /^\S+ \S+ \S+ \[\d{1,2}\/\w{3}\/\d{4}:\d\d:\d\d:\d\d [+-]\d{4}\] "[^"]*" \d{3} /.test(l)).length;
		const alb = ne.filter((l) => /^(http|https|h2|grpcs|ws|wss) \d{4}-\d\d-\d\dT\S+ \S+ [\d.:a-f]+:\d+ \S+ (-1|[\d.]+) /.test(l)).length;
		const json = ne.filter((l) => /^\{.*"(status|status_code)"\s*:\s*"?\d{3}.*"(request|uri|path|request_uri|url)"/.test(l) || /^\{.*"(request|uri|path|request_uri)"\s*:.*"(status|status_code)"\s*:\s*"?\d{3}/.test(l)).length;
		// Envoy 기본 형식: [시각] "요청" 코드 플래그 … (docker logs 에 섞인 Envoy 자체 로그 줄은 세지 않음)
		const self = ne.filter((l) => /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+\]\[\d+\]\[\w+\]/.test(l)).length;
		const envoy = ne.filter((l) => /^\[\d{4}-\d\d-\d\dT[^\]]+\] "[^"]*" \d+ \S+ \d+ \d+ (\d+|-) (\d+|-) "/.test(l)).length;
		const best = Math.max(clf, alb, json, envoy);
		const all = envoy >= best ? ne.length - self : ne.length;
		if (best >= Math.min(2, all) && best / all >= 0.5) add({ slug: 'accesslog', score: 94, reason: envoy >= best ? `Envoy access log (${envoy}줄, 응답 플래그)` : alb >= best ? 'AWS ALB access log' : clf >= best ? `access log (combined·common, ${clf}줄)` : 'JSON access log' });
	},

	({ t, lines }, add) => {
		const describe = /^Name:\s+\S+/m.test(t) && /^Namespace:\s+\S+/m.test(t) && /^(Containers|Init Containers):\s*$/m.test(t);
		const table = /^(NAMESPACE\s+)?NAME\s+READY\s+STATUS\s+RESTARTS\s+AGE/m.test(t);
		const events = /^(NAMESPACE\s+)?LAST SEEN\s+TYPE\s+REASON\s+OBJECT\s+MESSAGE/m.test(t);
		const states = count(lines, /\b(CrashLoopBackOff|ImagePullBackOff|ErrImagePull|CreateContainerConfigError|OOMKilled|FailedScheduling|Back-off restarting failed container)\b/, 3000);
		if (describe) add({ slug: 'k8s', score: 98, reason: 'kubectl describe pod 출력' });
		else if (table) add({ slug: 'k8s', score: 95, reason: 'kubectl get pods 표' });
		else if (events) add({ slug: 'k8s', score: 93, reason: 'kubectl get events 표' });
		else if (states >= 1) add({ slug: 'k8s', score: 60, reason: `쿠버네티스 상태 이름 (${states}줄)` });
	},
	({ t }, add) => {
		const gFail = /^\* What went wrong:/m.test(t) || /^BUILD FAILED in /m.test(t) || /^FAILURE: Build failed/m.test(t);
		const mFail = /\[ERROR\] Failed to execute goal|\[INFO\] BUILD FAILURE|^\[ERROR\] .*COMPILATION ERROR|\[ERROR\]\s+Non-parseable POM|^\[FATAL\]/m.test(t);
		const ok = /^BUILD SUCCESSFUL in |^\[INFO\] BUILD SUCCESS\s*$/m.test(t);
		if (gFail || mFail) add({ slug: 'build', score: 96, reason: gFail ? 'Gradle 빌드 실패 (What went wrong · BUILD FAILED)' : 'Maven 빌드 실패 (Failed to execute goal · BUILD FAILURE)' });
		else if (/Gradle requires JVM \d+ or later/.test(t)) add({ slug: 'build', score: 92, reason: 'Gradle 실행 JVM 오류' });
		else if (ok) add({ slug: 'build', score: 50, reason: '빌드 성공 출력' });
	},
	({ t, lines }, add) => {
		if (/^\s*num\s+#instances\s+#bytes\s+class name/m.test(t)) add({ slug: 'heap-histo', score: 97, reason: '힙 히스토그램 (jmap -histo · jcmd GC.class_histogram)' });
		else if (count(lines, /^\s*\d+:\s+\d+\s+\d+\s+[\w$.[;]+/, 500) >= 5) add({ slug: 'heap-histo', score: 85, reason: '힙 히스토그램 형식의 줄' });
	},
	({ t, lines }, add) => {
		// JVM 실행 옵션 (java … · JAVA_OPTS · ENTRYPOINT): 짧은 글에 -XX:·-Xmx 같은 옵션이 여럿. 긴 로그(GC 로그의 CommandLine flags 줄)는 제 도구로
		if (lines.length > 40) return;
		const n = (t.match(/(?:^|[\s"'\[,=])-(?:XX:[+-]?[A-Z]\w+|Xm[xsn]\d+[kmgtKMGT]?\b|Xss\d+[kmKM]?\b|Xloggc:|Xlog:gc|verbose:gc\b)/g) ?? []).length;
		if (n < 2) return;
		// 로그 줄(시각으로 시작)은 GC 로그 등 제 도구로. Dockerfile·compose·K8s·docker run 전체는 그 도구가 먼저, JVM 옵션 점검은 다음 후보
		const log = /^\s*(?:\[?\d{4}-\d\d-\d\dT|\[\d+\.\d+s\])/m.test(t);
		const config = /^\s*(?:FROM\s+\S|services:|apiVersion:|kind:\s*\w)|^\s*(?:sudo\s+)?(?:docker|podman|nerdctl)\s+(?:run|create)\b|^\s*kubectl\s/m.test(t);
		add({ slug: 'jvm-flags', score: log ? 40 : config ? 65 : 90, reason: config ? `컨테이너 설정 안의 JVM 옵션 ${n}개` : `JVM 옵션 ${n}개` });
	},
	({ t }, add) => {
		// JVM 크래시 로그 (hs_err_pid*.log)
		if (/^#\s+(A fatal error has been detected by the Java Runtime Environment|There is insufficient memory for the Java Runtime Environment to continue)/m.test(t)) add({ slug: 'hserr', score: 98, reason: 'JVM 크래시 로그 (hs_err_pid)' });
		// Windows 크래시 기록 (.dmp 파일은 도구 화면에서 직접 넣는다)
		if (/(Faulting application name|오류 있는 응용 프로그램 이름|오류 응용 프로그램 이름)\s*:/i.test(t) && /(Exception code|예외 코드)\s*:/i.test(t)) add({ slug: 'dmp', target: 'text', score: 97, reason: '이벤트 뷰어 Application Error (1000)', note: '크래시 기록 풀기' });
		else if (/^(Application|응용 프로그램)\s*:\s*\S+/m.test(t) && /^(Exception Info|예외 정보)\s*:/m.test(t)) add({ slug: 'dmp', target: 'text', score: 97, reason: '이벤트 뷰어 .NET Runtime (1026)', note: '크래시 기록 풀기' });
		else if (/^(Fault bucket|오류 버킷)[\s,]/m.test(t) && /^(Event Name|이벤트 이름)\s*:/m.test(t) && /^P1\s*:/m.test(t)) add({ slug: 'dmp', target: 'text', score: 97, reason: '이벤트 뷰어 Windows Error Reporting (1001)', note: '크래시 기록 풀기' });
		else if (/^EventType=(APPCRASH|BEX64|BEX|CLR20r3|MoAppCrash)\s*$/m.test(t) && /^Sig\[\d+\]\.Value=/m.test(t)) add({ slug: 'dmp', target: 'text', score: 97, reason: 'WER 보고서 (Report.wer)', note: '크래시 기록 풀기' });
	},

	({ t }, add) => {
		// 라틴 단어 안에 키릴·그리스 글자가 섞임 → 유니코드 검사
		if (/(?=[\p{L}\p{N}_-]*\p{Script=Latin})(?=[\p{L}\p{N}_-]*[\p{Script=Cyrillic}\p{Script=Greek}])[\p{L}\p{N}_-]+/u.test(t.slice(0, 20000)) || /\bxn--[a-z0-9-]+/i.test(t))
			add({ slug: 'text', target: 'unicode', score: 70, reason: '라틴 단어에 키릴·그리스 글자가 섞였거나 xn-- 도메인 (homoglyph)', note: '유니코드 검사 탭' });
		else if (/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff\u3164]/.test(t)) add({ slug: 'text', target: 'unicode', score: 55, reason: '보이지 않는 문자·방향 제어 문자', note: '유니코드 검사 탭' });
	},

	// ── 서버: 권한·.gitignore·systemd ──
	({ t, lines, one }, add) => {
		const ls = count(lines, /^[-dlcbps][r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-][.@+]?\s+\d+\s/, 400);
		// ls -l /proc/<pid>/fd 는 권한이 아니라 열린 파일 (아래 열린 파일 탭)
		if (ls >= 1 && !isLsof(t)) add({ slug: 'server-tools', score: 86, reason: `ls -l 출력 ${ls}줄 (권한 → 8진수·설명)` });
		else if (/^[-dl]?[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(one) || /^0[0-7]{3}$/.test(one)) add({ slug: 'server-tools', score: 88, reason: '파일 권한 (8진수 ↔ rwx)' });
		else if (/^\s*(sudo\s+)?chmod\s+(-\w+\s+)*([0-7]{3,4}|[ugoa]*[-+=][rwxXst]*)\s/m.test(t.slice(0, 2000))) add({ slug: 'server-tools', score: 85, reason: 'chmod 명령 (권한 풀이)' });
		if (isProcStatus(t)) add({ slug: 'server-tools', target: 'procstatus', score: 93, reason: '/proc/<pid>/status (스레드 수·RSS 구성·스왑·좀비·CPU 묶임)', note: '프로세스 상세 탭' });
		else if (isMeminfo(t)) add({ slug: 'server-tools', target: 'mem', score: 92, reason: '/proc/meminfo (쓸 수 있는 메모리·캐시·스왑)', note: '메모리 탭' });
		else if (isFree(t)) add({ slug: 'server-tools', target: 'mem', score: 92, reason: 'free 출력 (available·buff/cache·스왑 풀이)', note: '메모리 탭' });
		else if (isDf(t)) add({ slug: 'server-tools', target: 'disk', score: 92, reason: 'df 출력 (찬 디스크·inode 짚기)', note: '디스크 탭' });
		else if (isLimits(t)) add({ slug: 'server-tools', target: 'limits', score: 92, reason: 'ulimit -a · /proc/<pid>/limits (열린 파일·스레드 한도)', note: '한도 탭' });
		else if (isVmstat(t)) add({ slug: 'server-tools', target: 'vmstat', score: 92, reason: 'vmstat 출력 (CPU 대기·스왑 입출력·I/O 대기·steal)', note: 'CPU·I/O 탭' });
		else if (isTop(t)) add({ slug: 'server-tools', target: 'top', score: 92, reason: 'top -b 출력 (load average·좀비·바쁜 프로세스·메모리)', note: '프로세스 탭' });
		else if (isIostat(t)) add({ slug: 'server-tools', target: 'iostat', score: 92, reason: 'iostat -x 출력 (장치별 응답 시간·처리량·%util)', note: '디스크 I/O 탭' });
		else if (isCgroup(t)) add({ slug: 'server-tools', target: 'cgroup', score: 93, reason: '/sys/fs/cgroup (cgroup v2: CPU 쓰로틀링·OOM kill·pids 한도·JVM 기본 힙)', note: '컨테이너 한도 탭' });
		else if (isSysctl(t)) add({ slug: 'server-tools', target: 'sysctl', score: 93, reason: 'sysctl -a · sysctl.conf (somaxconn·나가는 포트 범위·keepalive·overcommit)', note: '커널 설정 탭' });
		else if (isTcpStat(t)) add({ slug: 'server-tools', target: 'tcpstat', score: 93, reason: 'netstat -s · nstat · /proc/net/netstat (accept 대기열 넘침·재전송·RST)', note: 'TCP 통계 탭' });
		else if (isSockets(t) || isSsSummary(t)) add({ slug: 'server-tools', target: 'sockets', score: 92, reason: 'ss·netstat·/proc/net/tcp 출력 (CLOSE_WAIT·TIME_WAIT·accept 대기)', note: '소켓 탭' });
		else if (isOomKill(t)) add({ slug: 'server-tools', target: 'oom', score: 94, reason: '커널 OOM killer 로그 (누가 죽었고 한도가 얼마였나)', note: 'OOM 탭' });
		else if (isSystemctlStatus(t)) add({ slug: 'server-tools', target: 'svc', score: 94, reason: 'systemctl status 출력 (서비스가 왜 멈췄나)', note: '서비스 상태 탭' });
		else if (isLsof(t)) add({ slug: 'server-tools', target: 'lsof', score: 93, reason: 'lsof · /proc/<pid>/fd (열린 파일 누수·지웠는데 열린 파일)', note: '열린 파일 탭' });
		if (/^\[Unit\]\s*$/m.test(t) && /^\[(Service|Install|Timer|Socket)\]\s*$/m.test(t)) add({ slug: 'server-tools', target: 'systemd', score: 55, reason: 'systemd 유닛 (새 서비스 유닛 만들기 도구)', note: 'systemd 탭' });
		const ne = lines.map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).slice(0, 200);
		if (ne.length >= 3 && ne.filter((l) => /^!?[\w.*?/[\]{}~$@\\-]+\/?$/.test(l)).length >= ne.length * 0.9 && ne.filter((l) => /[*]|\/$|^!|^\./.test(l)).length >= Math.max(2, ne.length * 0.4) && !ne.every((l) => /^[\w.-]+$/.test(l)))
			add({ slug: 'server-tools', target: 'gitignore', score: 74, reason: `.gitignore 패턴 ${ne.length}줄 (어떤 파일이 무시되나 검사)`, note: '.gitignore 탭' });
	},

	// ── Mermaid 다이어그램 코드 ──
	({ t }, add) => {
		if (MERMAID_START.test(t)) add({ slug: 'md-to-pdf', target: 'mermaid', score: 92, reason: `Mermaid 다이어그램 (${/\w+/.exec(t.replace(/^\s*(%%\{[\s\S]*?\}%%|---\n[\s\S]*?\n---)\s*/, ''))?.[0]})` });
	},

	// ── Spring DataSource: JDBC URL 한 줄, postgres://·mysql:// URL, spring.datasource.url 이 든 설정 ──
	({ t, one }, add) => {
		if (/^["']?jdbc:[a-z0-9]+:\S+$/i.test(one)) add({ slug: 'spring-config', target: 'datasource', score: 92, reason: 'JDBC URL (조각내기·흔한 실수·Spring 설정 만들기)' });
		else if (/^rediss?:\/\/\S+$/i.test(one)) add({ slug: 'spring-config', target: 'redis', score: 88, reason: `${one.split(':')[0]}:// URL (Spring Redis 설정·흔한 실수)`, note: 'Redis 탭' });
		else if (/^(postgres(ql)?|mysql|mariadb):\/\/\S+\/\S*$/i.test(one)) add({ slug: 'spring-config', target: 'datasource', score: 88, reason: `${one.split(':')[0]}:// URL (jdbc: URL 과 username·password 로 바꾸기)` });
		else if (/^\s*(spring\.datasource\.url\s*[=:]|SPRING_DATASOURCE_URL\s*[=:])\s*\S/m.test(t.slice(0, 20000)) || (/^\s+url:\s*["']?jdbc:/m.test(t.slice(0, 20000)) && /^\s*datasource:\s*$/m.test(t.slice(0, 20000))))
			add({ slug: 'spring-config', target: 'datasource', score: 58, reason: 'spring.datasource.url 이 든 설정 (JDBC URL 점검)' });
	},
	// ── 암호문·바이트·패치·정규식 ──
	({ t }, add) => {
		// openssl enc -a 결과는 "Salted__" 가 Base64 로 U2FsdGVkX1 이 된다 (64자마다 줄바꿈)
		const s = t.replace(/\s+/g, '');
		if (s.length >= 32 && /^U2FsdGVkX1[A-Za-z0-9+/]+={0,2}$/.test(s)) add({ slug: 'aes', target: 'openssl', score: 95, reason: 'U2FsdGVkX1 로 시작하는 Base64 (openssl enc 암호문, Salted__ 헤더)', note: 'openssl 복호화' });
	},
	({ t, one }, add) => {
		const s = (one || t).trim();
		if (s.length > 20000) return;
		if (/^((private|public|protected|static|final)\s+)*byte\s*\[\s*\]\s*\w+\s*=\s*(new\s+byte\s*\[\s*\]\s*)?\{[^}]*\}\s*;?$/.test(s) || /^new\s+byte\s*\[\s*\]\s*\{[^}]*\}\s*;?$/.test(s)) {
			add({ slug: 'bytes', target: 'bytes', score: 93, reason: 'Java byte[] 리터럴 (글자·정수로 해석)', note: '바이트 해석' });
			return;
		}
		if (/^(\\x[0-9a-f]{2}){4,}$/i.test(s)) {
			add({ slug: 'bytes', target: 'bytes', score: 90, reason: '\\x.. 로 이스케이프한 바이트', note: '바이트 해석' });
			return;
		}
		const list = /^[[{(]\s*(-?\d{1,3}(\s*,\s*-?\d{1,3}){3,})\s*,?\s*[\]})]$/.exec(s);
		if (!list) return;
		const nums = list[1].split(',').map(Number);
		if (!nums.every((n) => n >= -128 && n <= 255)) return;
		if (nums.some((n) => n < 0)) add({ slug: 'bytes', target: 'bytes', score: 85, reason: `음수가 섞인 바이트 목록 ${nums.length}개 (Java byte·부호 있는 값)`, note: '바이트 해석' });
		else add({ slug: 'bytes', target: 'bytes', score: 50, reason: `0~255 숫자 목록 ${nums.length}개 (바이트로 해석)`, note: '바이트 해석' });
	},
	({ t, lines }, add) => {
		const hunks = count(lines, /^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/, 5000);
		if (!hunks) return;
		const git = /^diff --git /m.test(t);
		if (git || (/^--- \S/m.test(t) && /^\+\+\+ \S/m.test(t))) add({ slug: 'diff', target: 'patch', score: 95, reason: `${git ? 'git diff' : 'unified diff'} (hunk ${hunks}개, 옛·새 나란히 보기)`, note: '나란히 보기' });
	},
	({ one }, add) => {
		const r = one && parseRegexLiteral(one);
		if (r) add({ slug: 'regex', score: r.from === 'js' ? 85 : 88, reason: r.from === 'js' ? '/…/플래그 정규식 리터럴 (테스트)' : r.from === 'java' ? 'Pattern.compile("…") (Java 문자열 escape 풀어 테스트)' : "re.…(r'…') Python 정규식 (테스트)" });
	},

	// ── 민감정보: 다른 도구 추천과 함께 낮은 점수로 "보내기 전에 가리기"를 덧붙인다 ──
	({ t }, add) => {
		if (t.length > 300_000) return;
		const hits = findAll(t, { kinds: SENSITIVE, custom: [], keepDomains: [] });
		if (!hits.length) return;
		const kinds = [...new Set(hits.map((h) => h.kind))];
		const strong = kinds.some((k) => ['privkey', 'jwt', 'apikey', 'password', 'urlcred', 'rrn', 'card'].includes(k));
		if (!strong && hits.length < 3) return;
		add({ slug: 'mask', score: strong ? 40 : 25, reason: `민감정보로 보이는 값 ${hits.length}곳 (${kinds.map((k) => KINDS.find((x) => x.kind === k)!.label).join(', ')}) — 남에게 보내기 전에 가리기` });
	},

	// ── 표 (CSV·엑셀에서 복사한 탭 구분) ──
	({ t, jsonOk }, add) => {
		if (jsonOk) return;
		// 따옴표 값(줄바꿈 포함)은 "" 로 접고 센다
		const ls = t.slice(0, 20000).replace(/"(?:[^"]|"")*"/g, '""').split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
		if (ls.length < 3) return;
		for (const [d, name] of [['\t', '탭'], [',', '쉼표'], [';', '세미콜론']] as const) {
			const counts = ls.map((l) => l.split(d).length - 1);
			const n = counts[0];
			if (n < (d === '\t' ? 1 : 2) || counts.filter((c) => c === n).length < ls.length * 0.9) continue;
			// 쉼표: 문장·로그·SQL 은 빼고 (칸마다 공백이 거의 없고 한 줄이 짧은 것)
			if (d !== '\t' && ls.some((l) => /^\s*(SELECT|INSERT|at |\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}.*\b(INFO|WARN|ERROR|DEBUG)\b)/i.test(l))) continue;
			add({ slug: 'csv', score: t.startsWith('\ufeff') ? 80 : d === '\t' ? 66 : 62, reason: `${name}로 나눈 표 ${ls.length}줄 × ${n + 1}칸 (CSV·엑셀)` });
			return;
		}
	},

	// ── DB ──
	({ t }, add) => {
		const s = t.slice(0, 20000);
		if (/^\s*QUERY PLAN\s*$/m.test(s) || /(Seq Scan|Index Scan|Index Only Scan|Bitmap Heap Scan|Hash Join|Nested Loop|Merge Join) on |\(cost=[\d.]+\.\.[\d.]+ rows=\d+/.test(s) || /"Node Type"\s*:/.test(s)) add({ slug: 'explain', score: 95, reason: 'PostgreSQL 실행 계획' });
		else if (/\|\s*id\s*\|\s*select_type\s*\|\s*table\s*\|/.test(s) || /^\s*(\|\s*)?-> .*\((cost=[\d.e+-]+ rows=|actual time=)/m.test(s) || /"query_block"\s*:|"access_type"\s*:\s*"/.test(s) || /^\d+\s+(SIMPLE|PRIMARY|SUBQUERY|DEPENDENT SUBQUERY|DERIVED|UNION|MATERIALIZED|UNCACHEABLE \w+)\s/m.test(s) || /^\s*id\s+select_type\s+table\s/m.test(s) || /^\s*\*+ 1\. row \*+\s*$/m.test(s) && /select_type:/.test(s)) add({ slug: 'explain', score: 95, reason: 'MySQL·MariaDB 실행 계획' });
	},
	({ t }, add) => {
		const s = t.slice(0, 20000);
		const p6 = /\bp6spy\b|\belapsed=\d+ms\b.*\bsql=|\|statement\|/.test(s);
		const mb = /==>\s+Preparing: /.test(s) && /==>\s+Parameters: /.test(s);
		const hb = /binding parameter \[\d+\]|binding parameter \(\d+:/.test(s);
		if (mb || hb || p6) add({ slug: 'sql', score: 94, reason: mb ? 'MyBatis Preparing·Parameters 로그' : hb ? 'Hibernate binding parameter 로그' : 'p6spy 로그' });
		else if (/^\s*(\/\*[\s\S]*?\*\/\s*)?(select|insert\s+into|update\s+\w|delete\s+from|with\s+\w+\s+as\s*\(|merge\s+into|create\s+(table|index|view)|alter\s+table)\b/i.test(s)) add({ slug: 'sql', score: 85, reason: 'SQL 문 (정렬·한 줄로)' });
	},

	// ── 문서 형식 ──
	({ t }, add) => {
		const s = t.trimStart().slice(0, 3000);
		if (/^\{[\s\S]{0,400}"(openapi|swagger)"\s*:/.test(s) || /^(#[^\n]*\n|\s*\n)*(openapi|swagger)\s*:\s*["']?\d/.test(s)) {
			add({ slug: 'requests', score: 93, reason: 'OpenAPI·Swagger 문서 (요청 모음으로 가져오기)' });
			add({ slug: 'openapi-diff', score: 60, reason: 'OpenAPI 문서 두 버전 비교 (breaking change)' });
		}
		else if (/"_postman_id"|"schema"\s*:\s*"https:\/\/schema\.getpostman\.com/.test(s) || /"_type"\s*:\s*"export"[\s\S]*"__export_format"|"__export_format"\s*:\s*4/.test(s)) add({ slug: 'requests', score: 95, reason: 'Postman·Insomnia 내보내기' });
		else if (/^\{\s*"log"\s*:\s*\{[\s\S]{0,300}"(version|creator)"/.test(s)) add({ slug: 'requests', score: 92, reason: 'HAR (브라우저 네트워크 기록)' });
		else if (/"_postman_variable_scope"\s*:\s*"environment"/.test(t)) add({ slug: 'requests', score: 92, reason: 'Postman 환경' });
	},
	({ t }, add) => {
		const s = t.trimStart().slice(0, 20000);
		if (/^\{[\s\S]*"issuer"\s*:/.test(s) && /"(authorization_endpoint|token_endpoint|jwks_uri)"\s*:/.test(s)) add({ slug: 'oauth', target: 'disco', score: 94, reason: 'OIDC·OAuth discovery 문서 (.well-known 점검)' });
		// buildconv.ts 의 detectBuildKind 와 같은 판정 (홈 번들에 변환기를 싣지 않으려고 복사)
		if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<project[\s>]/.test(s) && /<artifactId>/.test(s)) add({ slug: 'buildconv', score: 93, reason: 'Maven pom.xml (build.gradle.kts 로 바꾸기)' });
		else if (/(^|\n)\s*(plugins|dependencies)\s*\{/.test(s) && /\b(implementation|testImplementation|id|kotlin)\s*\(\s*"/.test(s)) add({ slug: 'buildconv', score: 93, reason: 'Gradle Kotlin DSL (pom.xml 로 바꾸기)' });
		// 그 밖의 XML: < 로 시작해 닫는 태그로 끝나는 문서 (HTML 은 빼고). 정확한 판정은 xmldoc.ts 의 looksLikeXml (홈 번들에 싣지 않으려고 가볍게)
		const xs = t.trim();
		if (/^(\uFEFF)?(<\?xml[\s\S]*?\?>\s*)?(<!--[\s\S]*?-->\s*|<\?[\s\S]*?\?>\s*|<!DOCTYPE[\s\S]*?>\s*)*<[^\s<>/!?\d-][^\s<>/]*[\s>/]/.test(xs) && /(<\/[^\s<>/]+\s*>|\/>)(\s*(<!--[\s\S]*?-->|<\?[\s\S]*?\?>))*\s*$/.test(xs) && !/^(<!DOCTYPE html|<html[\s>])/i.test(xs))
			add({ slug: 'xml', score: 78, reason: /^(<\?xml[^>]*>\s*)?<([\w-]+:)?Envelope[\s>]/.test(xs) ? 'SOAP 메시지 (XML 정렬·XPath)' : 'XML 문서 (정렬·검사·XPath·JSON 으로)' });
		// HTML·SVG → 웹 자산 (SVG 줄이기, 페이지면 OG 미리보기, 조각이면 Markdown 으로)
		if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(xs) && /<\/svg>\s*$/i.test(xs)) add({ slug: 'web', target: 'svg', score: 86, reason: 'SVG (줄이기·data URI·파비콘)', note: 'SVG 줄이기 탭' });
		else if (/^(<!DOCTYPE html|<html[\s>]|<head[\s>])/i.test(xs) || /<meta\s[^>]*(property|name)\s*=\s*["']?(og|twitter):/i.test(s)) {
			add({ slug: 'web', target: 'meta', score: /<meta\s[^>]*(property|name)\s*=\s*["']?(og|twitter):/i.test(s) ? 88 : 76, reason: '웹 페이지 HTML (공유 미리보기 카드·OG 메타 점검)', note: 'OG 탭' });
			add({ slug: 'web', target: 'md', score: 62, reason: 'HTML → Markdown', note: 'HTML → Markdown 탭' });
		} else if (/^<(p|div|h[1-6]|ul|ol|table|blockquote|pre|section|article|span|b|strong|a)[\s>]/i.test(xs) && /<\/(p|div|h[1-6]|ul|ol|li|table|blockquote|pre|section|article|span|b|strong|a)>/i.test(xs))
			add({ slug: 'web', target: 'md', score: 80, reason: 'HTML 조각 (Markdown 으로)', note: 'HTML → Markdown 탭' });
		// DDL → JPA Entity
		const tables = s.match(/\bcreate\s+table\s+(if\s+not\s+exists\s+)?[\w."`[\]]+\s*\(/gi)?.length ?? 0;
		if (tables) add({ slug: 'codegen', target: 'ddl', score: 87, reason: `CREATE TABLE ${tables}개 (JPA Entity 로)`, note: 'DDL 탭' });
		if (tables >= 2 && /\breferences\b/i.test(s)) add({ slug: 'codegen', target: 'erd', score: 84, reason: `외래 키가 있는 테이블 ${tables}개 (ERD 그림)`, note: 'ERD 탭' });
	},
	// 취약점 검사 (vuln.ts·vuln-files.ts 의 판정을 가볍게 흉내: 홈 번들에 싣지 않으려고)
	({ t, lines, jsonOk, json }, add) => {
		const ne = lines.map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).slice(0, 300);
		const ids = t.match(/\b(CVE-\d{4}-\d{4,}|GHSA(-[23456789cfghjmpqrvwx]{4}){3})\b/gi) ?? [];
		if (isJavaVersion(t)) add({ slug: 'vuln', score: 93, reason: 'java -version 출력 (그 JDK 버전의 취약점·지원 종료)' });
		if (ids.length && ne.length && ne.every((l) => /^(CVE-\d{4}-\d{4,}|GHSA(-[23456789cfghjmpqrvwx]{4}){3})[\s,]*$/i.test(l))) add({ slug: 'vuln', score: 94, reason: `취약점 번호 ${new Set(ids.map((x) => x.toUpperCase())).size}개 (걸리는 패키지·고쳐진 버전·실제 공격 여부)` });
		else if (ids.length && t.length < 20000) add({ slug: 'vuln', score: 55, reason: `글 안의 CVE 번호 ${new Set(ids.map((x) => x.toUpperCase())).size}개 찾아보기 (한 줄에 하나씩 넣기)` });
		if (jsonOk && json && typeof json === 'object') {
			const j = json as Record<string, unknown>;
			if ('lockfileVersion' in j && ('packages' in j || 'dependencies' in j)) add({ slug: 'vuln', score: 92, reason: 'package-lock.json (npm 패키지 취약점 검사)' });
			else if (j.bomFormat === 'CycloneDX' || typeof j.spdxVersion === 'string') add({ slug: 'vuln', score: 93, reason: `SBOM (${j.bomFormat === 'CycloneDX' ? 'CycloneDX' : 'SPDX'}) 의 패키지 취약점 검사` });
			else if (j._meta && typeof j._meta === 'object' && ('default' in j || 'develop' in j)) add({ slug: 'vuln', score: 92, reason: 'Pipfile.lock (Python 패키지 취약점 검사)' });
			else if (Array.isArray(j.packages) && ('content-hash' in j || 'packages-dev' in j)) add({ slug: 'vuln', score: 92, reason: 'composer.lock (PHP 패키지 취약점 검사)' });
			else if (typeof j.version === 'number' && j.dependencies && typeof j.dependencies === 'object' && /"resolved"\s*:/.test(t) && /"type"\s*:\s*"(Direct|Transitive)"/.test(t)) add({ slug: 'vuln', score: 92, reason: 'NuGet packages.lock.json (.NET 패키지 취약점 검사)' });
		}
		if (/^# yarn lockfile v1/m.test(t) || (/^__metadata:/m.test(t) && /^\s+version:/m.test(t))) add({ slug: 'vuln', score: 92, reason: 'yarn.lock (npm 패키지 취약점 검사)' });
		else if (/^lockfileVersion:/m.test(t) && /^packages:/m.test(t)) add({ slug: 'vuln', score: 92, reason: 'pnpm-lock.yaml (npm 패키지 취약점 검사)' });
		else if (/^\[\[package\]\]\s*$/m.test(t) && /^source\s*=\s*"registry\+/m.test(t)) add({ slug: 'vuln', score: 92, reason: 'Cargo.lock (Rust 크레이트 취약점 검사)' });
		else if (/^\[\[package\]\]\s*$/m.test(t) && (/^# This file is automatically @generated by Poetry/m.test(t) || /^python-versions\s*=/m.test(t))) add({ slug: 'vuln', score: 92, reason: 'poetry.lock (Python 패키지 취약점 검사)' });
		else if (/^\[\[package\]\]\s*$/m.test(t) && /^source\s*=\s*\{\s*registry\s*=/m.test(t)) add({ slug: 'vuln', score: 92, reason: 'uv.lock (Python 패키지 취약점 검사)' });
		else if (/^GEM\s*$/m.test(t) && /^ {2}specs:\s*$/m.test(t)) add({ slug: 'vuln', score: 92, reason: 'Gemfile.lock (Ruby gem 취약점 검사)' });
		else if (count(lines, /^[\w~/-]+(?:\.[\w~/-]+)+ v\S+ h1:\S+=\s*$/, 400) >= 2) add({ slug: 'vuln', score: 92, reason: 'go.sum (Go 모듈 취약점 검사)' });
		else if (/^\[(libraries|versions)\]\s*$/m.test(t) && /^\[libraries\]\s*$/m.test(t)) add({ slug: 'vuln', score: 85, reason: 'Gradle 버전 카탈로그 (적힌 버전의 취약점 검사)' });
		// pom.xml·build.gradle.kts 는 변환기·Boot 업그레이드 검사가 먼저, 취약점 검사는 그 뒤로
		const s0 = t.trimStart();
		if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<project[\s>]/.test(s0) && /<dependency>/.test(s0)) add({ slug: 'vuln', score: 50, reason: 'pom.xml 의존성 버전의 취약점 검사' });
		else if (/(^|\n)\s*dependencies\s*\{/.test(s0) && /\b(implementation|api|runtimeOnly)\s*\(?\s*["'][\w.-]+:[\w.-]+:/.test(s0)) add({ slug: 'vuln', score: 48, reason: 'build.gradle 의존성 버전의 취약점 검사' });
		// 운영체제 패키지 목록 (dpkg·apk·rpm), os-release 와 함께면 더 확실
		const osRel = /^ID="?[a-z]+"?\s*$/m.test(t) && /^VERSION_ID=/m.test(t);
		const dpkgL = count(lines, /^(ii|hi)\s+\S+\s+\S+\s+\S+/, 400);
		const apkL = count(lines, /^\S+-\d\S*-r\d+ \S+ \{[^}]+\} \(.*\) \[installed\]/, 400);
		const rpmL = count(lines, /^[\w.+-]+-\d[\w.+~^]*-[\w.+~^]+\.(x86_64|aarch64|noarch|i686|ppc64le|s390x)$/, 400);
		const pairL = count(lines, /^[a-z0-9][\w.+-]*\s+(\d+:)?\d[\w.+~:-]*$/, 400);
		const apkV = count(lines, /^[a-z0-9][\w.+-]*-\d[\w.]*(_[a-z]+\d*)*-r\d+$/, 400);
		if (dpkgL >= 3 || apkL >= 2 || rpmL >= 3 || (osRel && (pairL >= 3 || apkV >= 3)))
			add({ slug: 'vuln', score: osRel ? 93 : 88, reason: `설치된 운영체제 패키지 ${Math.max(dpkgL, apkL, rpmL, pairL, apkV)}개 (배포판 보안 공지로 취약점 검사)` });
		// requirements.txt (== 고정), 이름 + 버전 목록 (tomcat 9.0.80)
		if (ne.length && ne.every((l) => /^[A-Za-z0-9][\w.-]*(\[[^\]]*\])?\s*==\s*[\w.+!-]+(\s*;.*)?(\s*\\)?$|^--hash=/.test(l))) add({ slug: 'vuln', score: 85, reason: `requirements.txt 고정 버전 ${ne.length}줄 (취약점 검사)` });
		else if (ne.length && ne.length <= 50 && ne.every((l) => /^[A-Za-z가-힣][\w가-힣 .\-/]{0,30}?(\s*버전)?\s*[:=]?\s+v?\d+(\.\d+)+[\w.+-]*$/.test(l) || /^[\w-]+(?:\.[\w-]+)+:[\w.-]+:v?\d[\w.+-]*$/.test(l) || /^pkg:[a-z]+\/\S+@\S+$/.test(l)))
			add({ slug: 'vuln', score: 60, reason: `이름과 버전 ${ne.length}줄 (그 버전에 걸린 취약점)` });
	},
	({ jsonOk, json, t }, add) => {
		if (!jsonOk) {
			// JSON 줄 여러 개 (NDJSON)
			const ls = t.trim().split('\n').slice(0, 20);
			if (ls.length >= 2 && ls.every((l) => /^\{.*\}\s*$/.test(l))) add({ slug: 'json', target: 'jq', score: 45, reason: 'JSON 줄 여러 개 (NDJSON, jq -s)', note: 'jq 탭' });
			else if (/^\s*[[{]/.test(t) && /"\s*:/.test(t.slice(0, 500))) add({ slug: 'json', score: 60, reason: 'JSON 처럼 보이지만 문법 오류 (위치 표시·고치기)' });
			return;
		}
		const big = t.length > 300 || (typeof json === 'object' && json !== null && Object.keys(json).length > 5);
		const obj = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length > 0;
		add({ slug: 'json', score: 62, reason: '올바른 JSON (정렬·접기·검증)' });
		add({ slug: 'json', target: 'jq', score: big ? 50 : 40, reason: 'JSON 에서 값 뽑기 (jq·JSONPath)', note: 'jq 탭' });
		const sch = typeof json === 'object' && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
		if (sch && (/json-schema\.org/.test(String(sch.$schema ?? '')) || ('$defs' in sch && 'type' in sch) || (sch.type === 'object' && typeof sch.properties === 'object')))
			add({ slug: 'json', target: 'schema', score: 88, reason: 'JSON Schema 문서 (값 검사하기)', note: '스키마 탭' });
		else if (obj(json) || Array.isArray(json)) add({ slug: 'json', target: 'schema', score: 34, reason: '이 예시로 JSON Schema 만들기', note: '스키마 탭' });
		if (obj(json) || (Array.isArray(json) && obj(json[0]))) add({ slug: 'codegen', score: big ? 47 : 38, reason: 'JSON → Kotlin·Java·TypeScript 클래스' });
		add({ slug: 'yaml', score: 30, reason: 'JSON → YAML·properties' });
	},
	({ t, jsonOk, lines }, add) => {
		if (jsonOk) return;
		const ne = lines.filter((l) => l.trim() && !/^\s*#/.test(l)).slice(0, 200);
		if (ne.length < 2) return;
		const props = ne.filter((l) => /^[\w.[\]-]+\s*[=:]\s*\S?/.test(l) && !/^\w+:\s*$/.test(l) && /^[\w-]+\.[\w.[\]-]+\s*=/.test(l)).length;
		const yaml = ne.filter((l) => /^\s*[\w.-]+:(\s|$)/.test(l) || /^\s*- /.test(l)).length;
		// TOML: [표] 머리와 키 = 값 (따옴표 문자열·배열·true 등), 실제로 읽혀야
		const tomlHead = ne.filter((l) => /^\s*\[\[?[\w."' -]+\]\]?\s*(#.*)?$/.test(l)).length;
		const tomlKv = ne.filter((l) => /^\s*[\w."'-]+\s*=\s*("|'|\[|\{|true\b|false\b|[+-]?\d)/.test(l)).length;
		if (tomlHead && tomlKv >= 1 && (tomlHead + tomlKv) / ne.length >= 0.6)
			try {
				parseToml(t);
				add({ slug: 'yaml', score: 82, reason: 'TOML 설정 (JSON·YAML·properties 로 바꾸기)' });
				return;
			} catch {
				/* TOML 아님 */
			}
		if (props / ne.length >= 0.6) add({ slug: 'yaml', score: 80, reason: 'properties 파일 (YAML 로 바꾸기)' });
		else if (yaml / ne.length >= 0.7 && /^\S[\w.-]*:\s*$/m.test(t)) add({ slug: 'yaml', score: 72, reason: 'YAML (properties·JSON 으로 바꾸기)' });
	},
	({ t, lines }, add) => {
		const h = count(lines, /^#{1,6} \S/, 400), code = (t.match(/^```/gm)?.length ?? 0), list = count(lines, /^\s*[-*] \S|^\s*\d+\. \S/, 400);
		if (h >= 2 || (h >= 1 && (code >= 2 || list >= 3))) add({ slug: 'md-to-pdf', score: 55, reason: 'Markdown 문서 (PDF 로)' });
	},
	// 이스케이프된 문자열 (로그에 찍힌 JSON 문자열·HTML 엔티티). escape.ts 의 guessEscaped 를 가볍게 흉내
	({ t, lines, jsonOk }, add) => {
		if (t.length > 200000 || lines.length > 50) return;
		const esc = (t.match(/\\["nrt\\/]|\\u[0-9a-fA-F]{4}/g) ?? []).length;
		const ent = (t.match(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi) ?? []).length;
		if (esc >= 3 && (/\\"/.test(t) || /\\u[0-9a-fA-F]{4}/.test(t)) && !(jsonOk && !/^\s*"/.test(t))) add({ slug: 'text', target: 'escape', score: 74, reason: `이스케이프된 문자열 (\\" \\n \\u… ${esc}개 풀기)`, note: '이스케이프 탭' });
		else if (ent >= 3 && !/<\/?[a-z][\w-]*[\s>]/i.test(t)) add({ slug: 'text', target: 'escape', score: 72, reason: `HTML 엔티티 ${ent}개 (&lt; &amp; 풀기)`, note: '이스케이프 탭' });
	}
];

/** 붙여 넣은 글 → 도구 후보 (점수 높은 순, 같은 도구는 한 번) */
export function detect(text: string, max = 4): Candidate[] {
	const t = text.length > MAX_SCAN ? text.slice(0, MAX_SCAN) : text;
	if (!t.trim()) return [];
	const lines = t.replace(/\r\n?/g, '\n').split('\n');
	const nonEmpty = lines.filter((l) => l.trim());
	const one = nonEmpty.length === 1 ? nonEmpty[0].trim() : '';
	const j = text.length <= 2 * 1024 * 1024 ? tryJson(text) : { ok: false };
	const ctx: Ctx = { t, lines, one, json: j.v, jsonOk: j.ok };
	const out: Candidate[] = [];
	for (const r of RULES) {
		try {
			r(ctx, (c) => out.push(c));
		} catch {
			/* 규칙 하나가 실패해도 나머지는 본다 */
		}
	}
	// 강한 표식이 있으면 일반 JSON·YAML 후보는 내린다 (예: OpenAPI JSON 을 JSON 포매터보다 먼저)
	const top = Math.max(0, ...out.map((c) => c.score));
	for (const c of out) if (top >= 90 && (c.slug === 'json' || c.slug === 'yaml' || c.slug === 'xml' || c.slug === 'md-to-pdf' || (c.slug === 'codegen' && !c.target)) && c.score < 80) c.score = Math.min(c.score, 45);
	// 목록 탭 제안은 다른 형식이 짚이지 않을 때만 (로그·출력에도 겹치는 줄은 흔하다)
	if (top >= 60) for (let i = out.length - 1; i >= 0; i--) if (out[i].slug === 'text' && out[i].target === 'list') out.splice(i, 1);
	const tls = out.find((c) => c.slug === 'tls');
	const x509 = out.find((c) => c.slug === 'x509');
	if (tls && x509 && tls.score >= 90) {
		x509.score = 60;
		x509.reason = 's_client 출력 안의 인증서 (따로 자세히 보기)';
	}
	out.sort((a, b) => b.score - a.score);
	// 같은 도구라도 탭이 다르면 따로 (JSON 포매터 / jq 탭)
	const seen = new Set<string>();
	const uniq = out.filter((c) => {
		const k = `${c.slug}#${c.target ?? ''}`;
		return !seen.has(k) && seen.add(k);
	});
	if (!uniq.length && one && one.length <= 200) uniq.push({ slug: 'text', score: 25, reason: '짧은 글 (대소문자·바이트 수·보이지 않는 문자)' });
	return uniq.slice(0, max);
}
