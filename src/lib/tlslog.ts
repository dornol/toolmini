// openssl s_client · curl -v 출력 → TLS 연결 단계(TCP → 버전·암호 협상 → 인증서 받기 → 체인 신뢰·유효기간 → 호스트 이름 → 클라이언트 인증서 → 응용 계층)별 판정.
// 로그에서 확인한 사실(facts)과 추정한 원인(causes)을 나눠 돌려준다. -showcerts 로 PEM 이 들어 있으면 인증서를 직접 해석해(x509.ts)
// 도구가 확인하지 않은 것(s_client 의 호스트 이름 등)도 따로 짚는다.
import * as X from './x509';

export type StageId = 'connect' | 'hello' | 'cert' | 'chain' | 'hostname' | 'clientauth' | 'app';
/** warn: 도구는 통과시켰지만 문제가 있음, skipped: 이 도구·옵션으로는 확인하지 않음 */
export type Status = 'ok' | 'fail' | 'warn' | 'skipped' | 'stopped' | 'unreached';

export const STAGES: { id: StageId; label: string; desc: string }[] = [
	{ id: 'connect', label: 'TCP 연결', desc: '이름 풀기와 서버 포트로 TCP 연결' },
	{ id: 'hello', label: '버전·암호 협상', desc: 'ClientHello/ServerHello: TLS 버전·암호 스위트·키 교환 그룹' },
	{ id: 'cert', label: '서버 인증서 받기', desc: '서버가 보낸 인증서 체인' },
	{ id: 'chain', label: '체인 신뢰·유효기간', desc: '신뢰하는 루트까지 이어지는지, 기간·키 강도' },
	{ id: 'hostname', label: '호스트 이름 확인', desc: '접속한 이름이 인증서 SAN 에 있는지' },
	{ id: 'clientauth', label: '클라이언트 인증서', desc: '서버가 요청한 경우에만 (mTLS)' },
	{ id: 'app', label: '응용 계층', desc: 'ALPN 결과와 HTTP 응답' }
];
const ORDER: Record<StageId, number> = { connect: 0, hello: 1, cert: 2, chain: 3, hostname: 4, clientauth: 5, app: 6 };

export type Line = { n: number; text: string; stage?: StageId; key?: boolean };

export type ChainCert = {
	depth: number;
	subject: string;
	issuer?: string;
	key?: string;
	sigalg?: string;
	notBefore?: Date;
	notAfter?: Date;
	/** -showcerts PEM 을 해석한 것 */
	cert?: X.Certificate;
	lines: number[];
};

export type StageState = { id: StageId; status: Status; inferred?: boolean; summary?: string; lines: number[] };

export type FailKind =
	| 'dns' | 'refused' | 'timeout' | 'connect-other'
	| 'not-tls' | 'protocol-version' | 'handshake-failure' | 'unrecognized-name' | 'insufficient-security' | 'reset' | 'no-alpn' | 'hello-other'
	| 'verify' | 'hostname'
	| 'client-cert-required' | 'client-cert-rejected' | 'client-cert-load'
	| 'cafile' | 'http-error';

export type Finding = {
	level: 'error' | 'warning' | 'info' | 'success';
	stage?: StageId;
	title: string;
	facts: string[];
	causes: string[];
	checks: { label: string; cmd: string }[];
	lines: number[];
};

export type Cmd = { raw: string; tool: 'openssl' | 'curl'; host?: string; port?: number; sni?: string; noSni?: boolean; caFile?: string; verifyHostname?: string; alpn?: string; insecure?: boolean; clientCert?: boolean; versionFlags: string[]; cipher?: string; showcerts?: boolean; brief?: boolean };

export type Analysis = {
	lines: Line[];
	tool: 'openssl' | 'curl';
	format: 's_client' | 's_client-brief' | 'curl';
	command?: Cmd;
	host?: string;
	port?: number;
	ip?: string;
	sni?: string;
	protocol?: string;
	cipher?: string;
	group?: string;
	alpnOffered?: string;
	alpn?: string;
	chain: ChainCert[];
	/** PEM 을 해석했는가 */
	pem: boolean;
	verifyCode?: number;
	verifyText?: string;
	verifyErrors: { depth?: number; code: number; text: string; line: number }[];
	/** 도구가 호스트 이름을 확인했는가 (curl 은 항상, s_client 는 -verify_hostname 때만) */
	hostnameChecked: boolean;
	hostnameMatch?: { ok: boolean; by?: string; line?: number };
	clientCertRequested: boolean;
	clientCaNames: string[];
	clientCertSent?: boolean;
	httpStatus?: number;
	httpVersion?: string;
	/** 인증서 기간을 판단할 기준 시각 (s_client Start Time, HTTP Date, 없으면 지금) */
	refTime: Date;
	refFrom: 'log' | 'now';
	errors: { line: number; reason: string; alert?: number; dir?: 'in' | 'out' }[];
	stages: StageState[];
	fail?: { stage: StageId; kind: FailKind; reason: string; line: number };
	findings: Finding[];
	outcome: 'success' | 'fail' | 'stopped' | 'warn';
	where?: StageId;
};

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

export const ALERTS: Record<number, [string, string]> = {
	0: ['close_notify', '정상 종료'],
	10: ['unexpected_message', '예상하지 못한 메시지'],
	20: ['bad_record_mac', '레코드 MAC 오류'],
	40: ['handshake_failure', '핸드셰이크 실패 (공통 암호·서명 알고리즘 없음 등)'],
	42: ['bad_certificate', '인증서 불량'],
	43: ['unsupported_certificate', '지원하지 않는 인증서'],
	44: ['certificate_revoked', '인증서 폐기됨'],
	45: ['certificate_expired', '인증서 만료'],
	46: ['certificate_unknown', '인증서 문제 (기타)'],
	47: ['illegal_parameter', '잘못된 매개변수'],
	48: ['unknown_ca', '알 수 없는 CA'],
	49: ['access_denied', '접근 거부'],
	50: ['decode_error', '해석 오류'],
	51: ['decrypt_error', '복호화·서명 확인 오류'],
	70: ['protocol_version', '지원하지 않는 TLS 버전'],
	71: ['insufficient_security', '보안 수준 부족'],
	80: ['internal_error', '내부 오류'],
	86: ['inappropriate_fallback', '부적절한 버전 낮추기'],
	90: ['user_canceled', '사용자 취소'],
	109: ['missing_extension', '필수 확장 없음'],
	110: ['unsupported_extension', '지원하지 않는 확장'],
	112: ['unrecognized_name', 'SNI 이름을 모름'],
	116: ['certificate_required', '클라이언트 인증서 필요'],
	120: ['no_application_protocol', 'ALPN 공통 프로토콜 없음']
};

/** OpenSSL X509_V_ERR 코드: [설명, 원인 후보] */
const VERIFY: Record<number, [string, string[]]> = {
	2: ['발급자 인증서를 찾지 못함', ['서버가 중간 인증서를 보내지 않음', '클라이언트 신뢰 저장소에 루트가 없음']],
	7: ['인증서 서명이 맞지 않음', ['체인 순서·인증서가 섞임', '중간자 장비가 인증서를 바꿈']],
	9: ['인증서가 아직 유효하지 않음 (notBefore 이전)', ['클라이언트·서버 시계가 틀림', '방금 발급해 시계 차이가 있음']],
	10: ['인증서 만료', ['인증서 갱신을 하지 않음 (Let\'s Encrypt 자동 갱신 실패 등)', '갱신했지만 서버가 새 인증서를 다시 읽지 않음 (nginx reload 필요)', '로드밸런서·CDN 등 다른 곳에 옛 인증서가 남음', '클라이언트 시계가 틀림']],
	18: ['자체 서명 인증서 (말단)', ['시험용 자체 서명 인증서를 그대로 씀', '클라이언트에 그 인증서를 신뢰하도록 등록하지 않음']],
	19: ['체인에 자체 서명 루트가 있지만 신뢰하지 않음', ['사설 CA(사내 CA)의 루트를 클라이언트 신뢰 저장소에 넣지 않음', '회사 프록시·보안 장비가 TLS 를 가로채 자기 인증서로 바꿈']],
	20: ['발급자(로컬) 인증서를 찾지 못함', ['서버가 중간 인증서를 보내지 않음 (fullchain 이 아닌 cert 만 설정)', '사설 CA 루트를 신뢰 저장소에 넣지 않음 (-CAfile/--cacert)', '회사 프록시가 TLS 를 가로챔']],
	21: ['첫 인증서를 검증하지 못함', ['서버가 중간 인증서를 보내지 않음 (fullchain 이 아닌 cert 만 설정)']],
	24: ['CA 가 아닌 인증서로 발급됨', ['체인에 CA 가 아닌 인증서가 섞임']],
	26: ['용도가 맞지 않음', ['서버 인증(serverAuth) 용도가 없는 인증서']],
	62: ['호스트 이름 불일치', ['인증서 SAN 에 접속한 이름이 없음']],
	64: ['IP 주소 불일치', ['IP 로 접속했는데 인증서에 그 IP SAN 이 없음']],
	66: ['말단 인증서 키가 너무 약함', ['RSA 1024 등 오래된 키: OpenSSL 3 기본 보안 수준(2)은 RSA 2048 미만을 거부']],
	67: ['CA 인증서 키가 너무 약함', ['오래된 CA']],
	68: ['CA 서명 해시가 너무 약함 (SHA-1·MD5)', ['오래된 CA·인증서']],
	79: ['인증서가 아직 유효하지 않음', []]
};

const VERIFY_BY_TEXT: [RegExp, number][] = [
	[/certificate has expired/i, 10],
	[/certificate is not yet valid/i, 9],
	[/self[- ]signed certificate in certificate chain/i, 19],
	[/self[- ]signed certificate/i, 18],
	[/unable to get local issuer certificate/i, 20],
	[/unable to verify the first certificate/i, 21],
	[/unable to get issuer certificate/i, 2],
	[/EE certificate key too weak/i, 66],
	[/CA certificate key too weak/i, 67],
	[/CA signature digest algorithm too weak/i, 68],
	[/hostname mismatch/i, 62],
	[/unsupported certificate purpose/i, 26],
	[/certificate signature failure/i, 7]
];

export function parseCommand(raw: string): Cmd | undefined {
	const toks = [...raw.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
	const io = toks.findIndex((t) => /(^|\/)openssl$/.test(t));
	const ic = toks.findIndex((t) => /(^|\/)curl$/.test(t));
	if (io >= 0 && toks[io + 1] === 's_client') {
		const c: Cmd = { raw, tool: 'openssl', versionFlags: [] };
		for (let i = io + 2; i < toks.length; i++) {
			const t = toks[i], v = toks[i + 1];
			if (t === '-connect') { const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(v ?? ''); if (m) { c.host = m[1]; c.port = m[2] ? Number(m[2]) : 443; } i++; }
			else if (t === '-servername') { c.sni = v; i++; }
			else if (t === '-noservername') c.noSni = true;
			else if (t === '-CAfile' || t === '-CApath' || t === '-CAstore') { c.caFile = v; i++; }
			else if (t === '-verify_hostname' || t === '-verify_name') { c.verifyHostname = v; i++; }
			else if (t === '-alpn') { c.alpn = v; i++; }
			else if (t === '-cert') { c.clientCert = true; i++; }
			else if (t === '-cipher' || t === '-ciphersuites') { c.cipher = v; i++; }
			else if (/^-(tls1(_[0-3])?|ssl3|no_tls1(_[0-3])?|dtls.*)$/.test(t)) c.versionFlags.push(t);
			else if (t === '-showcerts') c.showcerts = true;
			else if (t === '-brief') c.brief = true;
			else if (!t.startsWith('-') && !c.host && /\./.test(t)) { const m = /^([^:]+)(?::(\d+))?$/.exec(t); if (m) { c.host = m[1]; c.port = m[2] ? Number(m[2]) : 443; } }
		}
		return c;
	}
	if (ic >= 0) {
		const c: Cmd = { raw, tool: 'curl', versionFlags: [] };
		const withArg = new Set(['--cacert', '--capath', '--cert', '--key', '--resolve', '-H', '--header', '-o', '--output', '-X', '--request', '-d', '--data', '--connect-to', '--ciphers', '--tls13-ciphers', '--tls-max', '-u', '--user', '-A', '--user-agent', '-x', '--proxy', '-E', '-m', '--max-time', '--connect-timeout']);
		for (let i = ic + 1; i < toks.length; i++) {
			const t = toks[i], v = toks[i + 1];
			if (t === '--cacert' || t === '--capath') c.caFile = v;
			else if (t === '--cert' || t === '-E') c.clientCert = true;
			else if (t === '-k' || t === '--insecure' || (/^-[a-zA-Z]+$/.test(t) && t.includes('k') && !t.startsWith('--'))) c.insecure = true;
			else if (t === '--tls-max') c.versionFlags.push(`--tls-max ${v}`);
			else if (/^--tlsv1(\.[0-3])?$|^--ssl/.test(t)) c.versionFlags.push(t);
			else if (t === '--ciphers' || t === '--tls13-ciphers') c.cipher = v;
			if (withArg.has(t)) { i++; continue; }
			if (!t.startsWith('-')) {
				const m = /^(?:(https?):\/\/)?(?:[^@/]+@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?/.exec(t);
				if (m && (m[1] || /\./.test(m[2]))) { c.host = m[2].replace(/^\[|\]$/g, ''); c.port = m[3] ? Number(m[3]) : m[1] === 'http' ? 80 : 443; }
			}
		}
		return c;
	}
	return undefined;
}

/** 여러 번 실행한 출력은 명령 줄(프롬프트)마다 나눈다 */
export function splitRuns(text: string): string[] {
	const lines = text.replace(ANSI, '').replace(/\r\n?/g, '\n').split('\n');
	const runs: string[][] = [];
	let cur: string[] = [];
	for (const l of lines) {
		if (/(?:^|[$#%❯>»]\s+)(?:\S*\/)?(?:openssl\s+s_client\s|curl\s+(?:-|https?:|['"]?\w[\w.-]*\.\w))/.test(l) && !/^[*<>{}]/.test(l) && cur.some((x) => x.trim() && !/^\s*$/.test(x)) && cur.some((x) => /CONNECTED|Connected to|Trying|error|curl: \(|CONNECTION ESTABLISHED|Could not resolve/.test(x))) {
			runs.push(cur);
			cur = [];
		}
		cur.push(l);
	}
	if (cur.some((l) => l.trim())) runs.push(cur);
	return runs.map((r) => r.join('\n').replace(/\n+$/, ''));
}

type Mark = { started: boolean; ok: boolean; fail: boolean; warn: boolean; lines: number[]; summary?: string };

function parseDate(s: string): Date | undefined {
	const d = new Date(s.replace(/\s+GMT$/, ' GMT'));
	return isNaN(+d) ? undefined : d;
}

export function analyze(text: string): Analysis {
	const raw = text.replace(ANSI, '').replace(/\r\n?/g, '\n').split('\n');
	while (raw.length && !raw[raw.length - 1].trim()) raw.pop();
	// curl 진행 표시가 앞에 붙은 줄: "  0     0 ...     0* Host ..." → "* Host ..."
	const lines: Line[] = raw.map((t, i) => {
		let s = t.replace(CTRL, '');
		const pm = /^\s*\d+\s+[\d.]+[kMG]?\s+\d+\s+[\d.]+[kMG]?\s+\d+\s+[\d.]+[kMG]?\s+[\d.]+[kMG]?\s+[\d.]+[kMG]?\s+(?:--:--:--|\d+:\d+:\d+)\s+(?:--:--:--|\d+:\d+:\d+)\s+(?:--:--:--|\d+:\d+:\d+)\s+[\d.]+[kMG]?(\*.*)$/.exec(s);
		if (pm) s = pm[1];
		return { n: i + 1, text: s };
	});
	const isCurl = lines.some((l) => /^\* (Connected to|Trying|Host .* was resolved|ALPN|SSL connection using|Could not resolve)|^curl: \(\d+\)|^\*\s+Trying/.test(l.text));
	const isBrief = !isCurl && lines.some((l) => /^CONNECTION ESTABLISHED$|^Protocol version: /.test(l.text));
	let command: Cmd | undefined;
	for (const l of lines.slice(0, 5)) {
		const m = /(?:^|[$#%❯>»]\s*)((?:\S*\/)?(?:openssl\s+s_client|curl)\s.*)$/.exec(l.text);
		if (m && !/^[*<>]/.test(l.text)) { command = parseCommand(m[1]); if (command) break; }
	}
	const a: Analysis = {
		lines, tool: isCurl ? 'curl' : 'openssl', format: isCurl ? 'curl' : isBrief ? 's_client-brief' : 's_client', command,
		host: command?.host, port: command?.port, sni: command?.noSni ? undefined : (command?.sni ?? (command?.tool === 'curl' ? command.host : command?.host)),
		chain: [], pem: false, verifyErrors: [], hostnameChecked: isCurl ? !command?.insecure : !!command?.verifyHostname,
		clientCertRequested: false, clientCaNames: [], refTime: new Date(), refFrom: 'now', errors: [], stages: [], findings: [], outcome: 'success'
	};
	const ms: Mark[] = STAGES.map(() => ({ started: false, ok: false, fail: false, warn: false, lines: [] }));
	const mark = (st: StageId, ln: Line, what: 'start' | 'ok' | 'fail' | 'warn' | 'info' = 'start', summary?: string) => {
		const m = ms[ORDER[st]];
		if (what !== 'info') m.started = true;
		if (what === 'ok') m.ok = true;
		if (what === 'fail') m.fail = true;
		if (what === 'warn') m.warn = true;
		if (summary) m.summary = summary;
		m.lines.push(ln.n);
		ln.stage = st;
		ln.key = true;
	};
	const fail = (st: StageId, kind: FailKind, reason: string, ln: Line) => {
		mark(st, ln, 'fail');
		if (!a.fail || ORDER[st] < ORDER[a.fail.stage]) a.fail = { stage: st, kind, reason, line: ln.n };
	};
	const failByAlert = (alert: number, reason: string, ln: Line) => {
		if (alert === 70) fail('hello', 'protocol-version', reason, ln);
		else if (alert === 40) fail(a.clientCertRequested && a.protocol === 'TLSv1.2' ? 'clientauth' : 'hello', a.clientCertRequested && a.protocol === 'TLSv1.2' ? 'client-cert-required' : 'handshake-failure', reason, ln);
		else if (alert === 112) fail('hello', 'unrecognized-name', reason, ln);
		else if (alert === 71) fail('hello', 'insufficient-security', reason, ln);
		else if (alert === 120) fail('app', 'no-alpn', reason, ln);
		else if (alert === 116) fail('clientauth', 'client-cert-required', reason, ln);
		else if ((alert === 42 || alert === 48 || alert === 46 || alert === 44 || alert === 45) && (a.clientCertRequested || a.clientCertSent)) fail('clientauth', 'client-cert-rejected', reason, ln);
		else fail(ms[ORDER.cert].started ? 'chain' : 'hello', 'hello-other', reason, ln);
	};

	let inChain = false;
	let inClientCa = false;
	let curDepth: ChainCert | undefined;
	let pemStart = -1;
	let pemBuf: string[] = [];
	let httpBody: string[] = [];

	for (const ln of lines) {
		const t = ln.text;
		let m: RegExpExecArray | null;
		// PEM (-showcerts)
		if (/^-----BEGIN CERTIFICATE-----$/.test(t)) { pemStart = ln.n; pemBuf = [t]; ln.stage = 'cert'; continue; }
		if (pemStart > 0) {
			pemBuf.push(t);
			ln.stage = 'cert';
			if (/^-----END CERTIFICATE-----$/.test(t)) {
				try {
					const items = X.parseInputText(pemBuf.join('\n')).items;
					const it = items[0];
					if (it?.kind === 'certificate' && curDepth) { curDepth.cert = it.cert; a.pem = true; curDepth.lines.push(pemStart, ln.n); }
				} catch { /* 깨진 PEM 은 건너뜀 */ }
				pemStart = -1;
			}
			continue;
		}
		if (a.tool === 'curl') {
			const b = t.replace(/^\*\s+/, '');
			if ((m = /^\* Host (\S+?):(\d+) was resolved/.exec(t))) { a.host ??= m[1]; a.port ??= Number(m[2]); mark('connect', ln); }
			else if ((m = /^\* IPv4: (\S+)/.exec(t)) && m[1] !== '(none)') { a.ip ??= m[1].split(',')[0]; ln.stage = 'connect'; }
			else if (/^\*\s+Trying /.test(t)) mark('connect', ln);
			else if ((m = /^\* Connected to (\S+) \(([^)]+)\) port (\d+)/.exec(t))) { a.host ??= m[1]; a.ip = m[2]; a.port = Number(m[3]); mark('connect', ln, 'ok', `${m[1]} → ${m[2]}:${m[3]}`); }
			else if ((m = /^\* ALPN(?::|,) (?:curl offers|offering) (.+)/.exec(t))) { a.alpnOffered = a.alpnOffered ? `${a.alpnOffered},${m[1]}` : m[1]; mark('hello', ln); }
			else if ((m = /^\* (?:TLSv[\d.]+|SSLv3|\(\d+\)) \((OUT|IN)\), TLS handshake, (.+?) \((\d+)\):/.exec(t))) {
				const msg = Number(m[3]);
				if (msg === 1) mark('hello', ln);
				else if (msg === 2) mark('hello', ln);
				else if (msg === 11 && m[1] === 'IN') mark('cert', ln, 'ok');
				else if (msg === 11 && m[1] === 'OUT') { a.clientCertSent = command ? !!command.clientCert : true; mark('clientauth', ln); } // TLS 1.3 에서 curl 은 인증서가 없어도 빈 Certificate 를 보낸다
				else if (msg === 13) { a.clientCertRequested = true; mark('clientauth', ln); }
				else ln.stage = ms[ORDER.cert].started ? 'chain' : 'hello';
			} else if ((m = /^\* (?:TLSv[\d.]+|SSLv3|\(\d+\)) \((OUT|IN)\), TLS alert, (.+?) \((\d+)\):/.exec(t))) {
				const al = Number(m[3]) & 0xff;
				a.errors.push({ line: ln.n, reason: m[2], alert: al, dir: m[1] === 'IN' ? 'in' : 'out' });
				if (al === 0) ln.stage = 'app';
				else if (m[1] === 'IN') mark(ms[ORDER.cert].ok ? 'chain' : 'hello', ln, 'info');
				else mark(ms[ORDER.cert].ok ? 'chain' : 'hello', ln, 'info');
			} else if ((m = /^\*\s+CAfile: (.+)/.exec(t))) { ln.stage = 'chain'; }
			else if (/^\*\s+CApath: /.test(t)) ln.stage = 'chain';
			else if ((m = /^\* SSL connection using (\S+) \/ (\S+)(?: \/ (\S+))?/.exec(t))) { a.protocol = m[1]; a.cipher = m[2]; if (m[3] && m[3] !== '[blank]') a.group = m[3]; mark('hello', ln, 'ok', `${m[1]} · ${m[2]}${a.group ? ' · ' + a.group : ''}`); }
			else if ((m = /^\* ALPN(?::|,) server accepted(?: to use)? (\S+)/.exec(t))) { a.alpn = m[1]; mark('app', ln); }
			else if (/^\* ALPN(?::|,) server did not agree/.test(t)) { a.alpn = ''; mark('app', ln); }
			else if (/^\* Server certificate:/.test(t)) mark('cert', ln, 'ok');
			else if ((m = /^\*\s+subject: (.+)/.exec(t))) { a.chain[0] ??= { depth: 0, subject: m[1], lines: [] }; a.chain[0].subject = m[1]; a.chain[0].lines.push(ln.n); mark('cert', ln, 'ok', m[1]); }
			else if ((m = /^\*\s+start date: (.+)/.exec(t))) { if (a.chain[0]) a.chain[0].notBefore = parseDate(m[1]); ln.stage = 'cert'; }
			else if ((m = /^\*\s+expire date: (.+)/.exec(t))) { if (a.chain[0]) a.chain[0].notAfter = parseDate(m[1]); ln.stage = 'cert'; }
			else if ((m = /^\*\s+issuer: (.+)/.exec(t))) { if (a.chain[0]) a.chain[0].issuer = m[1]; ln.stage = 'cert'; }
			else if ((m = /^\*\s+subjectAltName: host "([^"]+)" matched cert's "([^"]+)"/.exec(t))) { a.hostnameMatch = { ok: true, by: m[2], line: ln.n }; mark('hostname', ln, 'ok', `${m[1]} = ${m[2]}`); }
			else if ((m = /^\*\s+common name: (\S+) \(matched\)/.exec(t))) { a.hostnameMatch = { ok: true, by: m[1], line: ln.n }; mark('hostname', ln, 'ok'); }
			else if (/^\*\s+SSL certificate verify ok\./.test(t)) mark('chain', ln, 'ok');
			else if ((m = /^\*\s+SSL certificate verify result: (.+?) \((\d+)\), continuing anyway\./.exec(t))) { a.verifyCode = Number(m[2]); a.verifyText = m[1]; a.verifyErrors.push({ code: Number(m[2]), text: m[1], line: ln.n }); mark('chain', ln, 'warn', `${m[1]} (-k 로 무시)`); }
			else if ((m = /^\*\s+Certificate level (\d+): Public key type (\S+) \((\d+)\/(\d+) Bits\/secBits\), signed using (\S+)/.exec(t))) {
				const d = Number(m[1]);
				a.chain[d] ??= { depth: d, subject: '', lines: [] };
				a.chain[d].key = `${m[2]} ${m[3]}비트`;
				a.chain[d].sigalg = m[5];
				a.chain[d].lines.push(ln.n);
				ln.stage = 'chain';
			} else if ((m = /^\* SSL certificate problem: (.+)/.exec(t))) {
				const code = VERIFY_BY_TEXT.find(([re]) => re.test(m![1]))?.[1] ?? -1;
				a.verifyCode = code;
				a.verifyText = m[1];
				a.verifyErrors.push({ code, text: m[1], line: ln.n });
				fail('chain', 'verify', m[1], ln);
			} else if ((m = /^\* SSL: (no alternative certificate subject name matches target host ?name '([^']+)'|certificate subject name '([^']+)' does not match target host ?name '([^']+)')/.exec(t))) {
				a.hostnameMatch = { ok: false, line: ln.n };
				mark('chain', ln, 'info');
				fail('hostname', 'hostname', m[1], ln);
			} else if ((m = /^curl: \((\d+)\) (.*)/.exec(t))) {
				const code = Number(m[1]), r = m[2];
				ln.key = true;
				if (code === 6) fail('connect', 'dns', r, ln);
				else if (code === 7) fail('connect', /refused|Couldn't connect|Could not connect/i.test(r) ? 'refused' : /timed out/i.test(r) ? 'timeout' : 'connect-other', r, ln);
				else if (code === 28) fail(ms[ORDER.connect].ok ? 'hello' : 'connect', 'timeout', r, ln);
				else if (code === 60 || code === 51) { if (!a.fail) fail(/match/.test(r) ? 'hostname' : 'chain', /match/.test(r) ? 'hostname' : 'verify', r, ln); else mark(a.fail.stage, ln, 'info'); }
				else if (code === 58) fail('clientauth', 'client-cert-load', r, ln);
				else if (code === 77) fail('chain', 'cafile', r, ln);
				else if (code === 35 || code === 56) {
					const al = /alert (?:number )?(\d+)/i.exec(r)?.[1];
					const lastAlert = [...a.errors].reverse().find((e) => e.alert !== undefined && e.alert !== 0 && e.dir === 'in');
					if (/wrong version number|packet length too long|record layer failure|http request|unknown protocol/i.test(r)) fail('hello', 'not-tls', r, ln);
					else if (/protocol version/i.test(r)) fail('hello', 'protocol-version', r, ln);
					else if (/certificate required/i.test(r)) fail('clientauth', 'client-cert-required', r, ln);
					else if (/unrecognized name/i.test(r)) fail('hello', 'unrecognized-name', r, ln);
					else if (/handshake failure/i.test(r)) failByAlert(40, r, ln);
					else if (/bad certificate|unknown ca|certificate unknown/i.test(r) && (a.clientCertSent || a.clientCertRequested)) fail('clientauth', 'client-cert-rejected', r, ln);
					else if (al) failByAlert(Number(al), r, ln);
					else if (lastAlert) failByAlert(lastAlert.alert!, r, ln);
					else if (/reset|SSL_ERROR_SYSCALL|unexpected eof|Recv failure|closed/i.test(r)) fail(ms[ORDER.hello].ok ? 'app' : 'hello', 'reset', r, ln);
					else fail('hello', 'hello-other', r, ln);
				} else if (!a.fail) fail(ms[ORDER.hello].ok ? 'app' : 'connect', 'connect-other', r, ln);
			} else if (/^\* (TLS connect error|OpenSSL SSL_connect|LibreSSL SSL_connect|error:)/.test(t) || /^\* [^ ]*SSL[^ ]*: error:/.test(t)) mark(ms[ORDER.cert].started ? 'chain' : 'hello', ln, 'info');
			else if ((m = /^< (HTTP\/[\d.]+) (\d{3})/.exec(t))) { a.httpVersion = m[1]; a.httpStatus = Number(m[2]); mark('app', ln, 'ok', `${m[1]} ${m[2]}`); }
			else if ((m = /^< date: (.+)/i.exec(t))) { const d = parseDate(m[1]); if (d) { a.refTime = d; a.refFrom = 'log'; } ln.stage = 'app'; }
			else if (/^< ?$/.test(t)) ln.stage = 'app';
			else if (/^[<>]/.test(t) || /^\* (using HTTP|\[HTTP\/2\]|Connection #\d+ to host|Request completely sent|old SSL session|Closing connection)/.test(t)) ln.stage = 'app';
			else if (/^\* (Added|Hostname .* found in DNS cache|IPv6: |Could not resolve)/.test(t)) ln.stage = 'connect';
			else if (/^\*\s+(issuer|subject|start date|expire date)/.test(b)) ln.stage = 'cert';
			continue;
		}

		// ---- openssl s_client
		if ((m = /^Connecting to (\S+)/.exec(t))) { a.ip = m[1]; mark('connect', ln); }
		else if (/CONNECTED\([0-9A-Fa-f]+\)/.test(t)) mark('connect', ln, 'ok', a.ip ? `${a.host ?? ''} → ${a.ip}:${a.port ?? 443}`.replace(/^ → /, '') : undefined);
		else if (/^CONNECTION ESTABLISHED$/.test(t)) { mark('connect', ln, 'ok'); mark('hello', ln, 'ok'); }
		else if ((m = /^connect:errno=(\d+)/.exec(t))) {
			const prev = lines.slice(Math.max(0, ln.n - 6), ln.n - 1).map((l) => l.text).join('\n');
			if (/BIO_lookup|Name or service not known|Name does not resolve|nodename nor servname|No address associated|Temporary failure in name resolution/i.test(prev)) fail('connect', 'dns', /:([^:]*(?:not known|not resolve|not known|resolution|nodename[^:]*))$/m.exec(prev)?.[1] ?? 'DNS 실패', ln);
			else if (/Connection refused/i.test(prev) || m[1] === '111' || m[1] === '61') fail('connect', 'refused', 'Connection refused', ln);
			else if (/timed out/i.test(prev) || m[1] === '110' || m[1] === '60') fail('connect', 'timeout', 'Connection timed out', ln);
			else fail('connect', 'connect-other', `errno=${m[1]}`, ln);
			for (let i = Math.max(0, ln.n - 6); i < ln.n - 1; i++) if (/:error:/.test(lines[i].text)) { lines[i].stage = 'connect'; lines[i].key = true; ms[0].lines.push(i + 1); }
		} else if ((m = /^(?:[0-9A-F]+|\d+):error:[0-9A-F]+:([^:]*):([^:]*):([^:]+)(?::[^:]*:\d+:(.*))?$/.exec(t))) {
			const reason = m[3], extra = m[4] ?? '';
			const al = /SSL alert number (\d+)/.exec(extra)?.[1];
			a.errors.push({ line: ln.n, reason, alert: al ? Number(al) : undefined, dir: al ? 'in' : undefined });
			if (/BIO_lookup|BIO_connect|system lib|connect/.test(m[2]) && !/SSL routines/.test(m[1])) { ln.stage = 'connect'; ln.key = true; }
			else if (/wrong version number|packet length too long|record layer failure|http request|unknown protocol/i.test(reason)) fail('hello', 'not-tls', reason, ln);
			else if (/unexpected eof while reading/i.test(reason)) fail(ms[ORDER.hello].ok ? 'app' : 'hello', 'reset', reason, ln);
			else if (/no protocols available|unsupported protocol/i.test(reason)) fail('hello', 'protocol-version', reason, ln);
			else if (/no shared cipher|no cipher match|no ciphers available/i.test(reason)) fail('hello', 'handshake-failure', reason, ln);
			else if (al) failByAlert(Number(al), reason, ln);
			else mark(ms[ORDER.cert].started ? 'chain' : 'hello', ln, 'info');
		} else if ((m = /^depth=(\d+) (.*)/.exec(t))) { mark('chain', ln, 'info'); curDepth = undefined; }
		else if ((m = /^verify error:num=(\d+):(.*)/.exec(t))) {
			const code = Number(m[1]);
			const depth = Number(/^depth=(\d+)/.exec(lines[ln.n - 2]?.text ?? '')?.[1] ?? NaN);
			if (!a.verifyErrors.some((e) => e.code === code)) a.verifyErrors.push({ depth: isNaN(depth) ? undefined : depth, code, text: m[2], line: ln.n });
			mark(code === 62 || code === 64 ? 'hostname' : 'chain', ln, 'info');
		} else if (/^verify return:\d/.test(t)) ln.stage = 'chain';
		else if (/^Certificate chain$/.test(t)) { inChain = true; mark('cert', ln, 'ok'); }
		else if (inChain && (m = /^\s*(\d+) s:(.*)$/.exec(t))) { curDepth = { depth: Number(m[1]), subject: m[2].trim(), lines: [ln.n] }; a.chain.push(curDepth); ln.stage = 'cert'; ln.key = true; }
		else if (inChain && curDepth && (m = /^\s+i:(.*)$/.exec(t))) { curDepth.issuer = m[1].trim(); curDepth.lines.push(ln.n); ln.stage = 'cert'; }
		else if (inChain && curDepth && (m = /^\s+a:PKEY: ([^;]+); sigalg: (.+)$/.exec(t))) { curDepth.key = m[1].trim(); curDepth.sigalg = m[2].trim(); curDepth.lines.push(ln.n); ln.stage = 'cert'; }
		else if (inChain && curDepth && (m = /^\s+v:NotBefore: (.+?); NotAfter: (.+)$/.exec(t))) { curDepth.notBefore = parseDate(m[1]); curDepth.notAfter = parseDate(m[2]); curDepth.lines.push(ln.n); ln.stage = 'cert'; }
		else if (/^---$/.test(t)) { inChain = false; inClientCa = false; }
		else if (/^Server certificate$/.test(t)) { curDepth = a.chain.find((c) => c.depth === 0); ln.stage = 'cert'; }
		else if ((m = /^subject=(.*)/.exec(t))) { if (!a.chain.length) a.chain.push({ depth: 0, subject: m[1].trim(), lines: [ln.n] }); curDepth = a.chain.find((c) => c.depth === 0); mark('cert', ln, 'ok', m[1].trim()); }
		else if ((m = /^issuer=(.*)/.exec(t))) { if (a.chain[0] && !a.chain[0].issuer) a.chain[0].issuer = m[1].trim(); ln.stage = 'cert'; }
		else if ((m = /^Peer certificate: (.*)/.exec(t))) { a.chain[0] ??= { depth: 0, subject: m[1].trim(), lines: [ln.n] }; mark('cert', ln, 'ok', m[1].trim()); }
		else if (/^no peer certificate available/.test(t)) mark('cert', ln, 'info');
		else if (/^No client certificate CA names sent/.test(t)) ln.stage = 'clientauth';
		else if (/^Acceptable client certificate CA names/.test(t)) { a.clientCertRequested = true; inClientCa = true; mark('clientauth', ln); }
		else if (/^Client Certificate Types:|^Requested Signature Algorithms|^Shared Requested Signature/.test(t)) { inClientCa = false; ln.stage = 'clientauth'; }
		else if (inClientCa && t.trim()) { a.clientCaNames.push(t.trim()); ln.stage = 'clientauth'; }
		else if ((m = /^Server Temp Key: (.+)/.exec(t))) { a.group ??= m[1].split(',')[0]; ln.stage = 'hello'; }
		else if ((m = /^Negotiated TLS1\.3 group: (\S+)/.exec(t))) { a.group = m[1]; ln.stage = 'hello'; }
		else if (/^Peer sign(ing digest|ature type)/.test(t)) ln.stage = 'hello';
		else if ((m = /^SSL handshake has read (\d+) bytes and written (\d+) bytes/.exec(t))) mark('hello', ln, 'info');
		else if ((m = /^Verification error: (.+)/.exec(t))) {
			const code = VERIFY_BY_TEXT.find(([re]) => re.test(m![1]))?.[1];
			if (code === 62) fail('hostname', 'hostname', m[1], ln);
			else { a.verifyText ??= m[1]; mark('chain', ln, 'fail'); }
		} else if (/^Verification: OK/.test(t)) mark('chain', ln, 'ok');
		else if (/^Verified peername: (.+)/.test(t)) { a.hostnameMatch = { ok: true, by: t.split(': ')[1], line: ln.n }; mark('hostname', ln, 'ok'); }
		else if ((m = /^New, (\S+), Cipher is (\S+)/.exec(t))) {
			if (m[1] !== '(NONE)') { a.protocol = m[1].replace(/,$/, ''); a.cipher = m[2]; mark('hello', ln, 'ok', `${a.protocol} · ${a.cipher}`); }
			else mark('hello', ln, a.fail ? 'info' : 'fail');
		} else if ((m = /^Protocol(?: version)?\s*: (\S+)/.exec(t))) { if (!a.protocol && m[1] !== '(NONE)') a.protocol = m[1]; ln.stage = 'hello'; }
		else if ((m = /^Ciphersuite: (\S+)/.exec(t))) { a.cipher = m[1]; mark('hello', ln, 'ok', `${a.protocol ?? ''} · ${m[1]}`); }
		else if ((m = /^ALPN protocol: (\S+)/.exec(t))) { a.alpn = m[1]; mark('app', ln, 'ok', `ALPN ${m[1]}`); }
		else if (/^No ALPN negotiated/.test(t)) { if (a.command?.alpn) a.alpn = ''; ln.stage = 'app'; }
		else if ((m = /^Verify return code: (\d+) \((.*)\)/.exec(t))) {
			const code = Number(m[1]);
			if (a.verifyCode === undefined || code !== 0) { a.verifyCode = code; a.verifyText = m[2]; }
			if (code !== 0 && !a.verifyErrors.some((e) => e.code === code)) a.verifyErrors.push({ code, text: m[2], line: ln.n });
			if (code === 0) mark('chain', ln, ms[ORDER.cert].ok ? 'ok' : 'info');
			else if (code === 62 || code === 64) fail('hostname', 'hostname', m[2], ln);
			else fail('chain', 'verify', m[2], ln);
		} else if ((m = /^\s+Start Time: (\d+)/.exec(t))) { a.refTime = new Date(Number(m[1]) * 1000); a.refFrom = 'log'; }
		else if (/^(DONE|closed|read R BLOCK)$/.test(t)) ln.stage = 'app';
		else if (/^(SSL-Session:|\s+(Protocol|Cipher|Session-ID|Session-ID-ctx|Master-Key|Resumption PSK|PSK identity|PSK identity hint|SRP username|TLS session ticket|Timeout|Verify return code|Extended master secret|Max Early Data)|Post-Handshake New Session Ticket|Early data|Server public key is|Secure Renegotiation|Compression:|Expansion:|This TLS version forbids)/.test(t)) ln.stage = ms[ORDER.hello].ok ? 'hello' : undefined;
	}
	if (a.tool === 'curl' && a.httpStatus !== undefined) {
		// 본문은 stdout 이라 stderr(-v) 줄과 순서가 섞인다: * < > { } 로 시작하지 않는 줄 전부
		const bodyLines = lines.filter((l) => l.n > 1 && !/^[*>{}]|^< |^<$/.test(l.text) && !/^curl: \(/.test(l.text));
		for (const l of bodyLines) if (/<\/?(html|head|body|title|center|h1)|^\s*[{[]/.test(l.text)) l.stage ??= 'app';
		httpBody = bodyLines.map((l) => l.text);
		const body = httpBody.join('\n');
		if (/No required SSL certificate was sent/i.test(body)) {
			a.clientCertRequested = true;
			const ln = lines.find((l) => /No required SSL certificate was sent/i.test(l.text) && !/^[*>]|^< /.test(l.text))!;
			fail('clientauth', 'client-cert-required', '400 No required SSL certificate was sent (nginx)', ln);
		} else if (/The SSL certificate error|SSL certificate error/i.test(body)) {
			const ln = lines.find((l) => /SSL certificate error/i.test(l.text) && !/^[*>]|^< /.test(l.text))!;
			fail('clientauth', 'client-cert-rejected', '400 The SSL certificate error (nginx)', ln);
		}
	}
	if (a.httpStatus !== undefined && a.httpStatus >= 400 && !a.fail) {
		ms[ORDER.app].warn = true;
	}
	// s_client: 인증서 기간을 PEM·v: 줄로 확인 (도구 판정과 별도)
	finalize(a, ms);
	a.findings = diagnose(a);
	return a;
}

function finalize(a: Analysis, ms: Mark[]) {
	const failAt = a.fail ? ORDER[a.fail.stage] : -1;
	let last = -1;
	ms.forEach((m, i) => { if (m.started || m.ok || m.fail) last = i; });
	if (failAt > last) last = failAt;
	const finished = a.tool === 'curl'
		? a.httpStatus !== undefined || a.lines.some((l) => /^\* Connection #\d+ to host .* left intact|^curl: \(/.test(l.text))
		: a.verifyCode !== undefined || a.lines.some((l) => /^(DONE|closed)$|^Verification(: OK| error)/.test(l.text));
	if (finished && failAt < 0) last = STAGES.length - 1;
	for (let i = 0; i < STAGES.length; i++) {
		const id = STAGES[i].id;
		const mk = ms[i];
		const s: StageState = { id, status: 'unreached', lines: [...new Set(mk.lines)].sort((x, y) => x - y), summary: mk.summary };
		if (failAt === i || (mk.fail && (failAt < 0 || i < failAt))) s.status = 'fail';
		else if (failAt >= 0 && i > failAt) s.status = 'unreached';
		else if (mk.warn) s.status = 'warn';
		else if (i < last || (i === last && (mk.ok || finished))) { s.status = 'ok'; if (!mk.ok && !mk.started) s.inferred = true; }
		else if (i === last) s.status = mk.ok ? 'ok' : 'stopped';
		a.stages.push(s);
	}
	const st = (id: StageId) => a.stages[ORDER[id]];
	// 클라이언트 인증서: 요청이 없었으면 해당 없음
	const ca = st('clientauth');
	if (!a.clientCertRequested && ca.status !== 'fail') {
		if (failAt >= 0 && failAt < ORDER.clientauth) { ca.status = 'unreached'; ca.inferred = false; }
		else if (ca.status === 'ok' || finished || a.stages.slice(ORDER.clientauth + 1).some((x) => x.status !== 'unreached')) { ca.status = 'skipped'; ca.inferred = false; ca.summary = '서버가 요청하지 않음'; }
	} else if (a.clientCertRequested && ca.status === 'ok') {
		const sent = a.clientCertSent || a.command?.clientCert;
		ca.summary = sent ? '요청받아 보냄' : '요청받았지만 보내지 않음';
		// TLS 1.3 에서는 빈 인증서로도 핸드셰이크가 끝나고, 서버가 나중에(HTTP 400 등) 거부한다
		if (!sent) ca.status = 'warn';
	}
	if (a.tool === 'openssl' && st('app').status === 'ok') st('app').inferred = false;
	// 호스트 이름: s_client 는 기본으로 확인하지 않음 → 인증서가 있으면 직접 비교
	if (!a.hostnameChecked && st('hostname').status !== 'fail' && st('hostname').status !== 'unreached') {
		const leaf = a.chain.find((c) => c.depth === 0);
		const name = a.command?.verifyHostname ?? a.sni ?? a.host;
		if (leaf?.cert && name) {
			const r = X.matchHost(leaf.cert, name);
			a.hostnameMatch = { ok: r.ok, by: r.by };
			st('hostname').status = r.ok ? 'ok' : 'warn';
			st('hostname').summary = r.ok ? `${name} = ${r.by} (이 페이지가 인증서로 확인)` : `SAN 에 ${name} 없음 (인증서 이름: ${X.sanNames(leaf.cert).map((n) => n.value).join(', ') || 'SAN 없음'})`;
			st('hostname').inferred = false;
		} else if (a.tool === 'openssl') {
			st('hostname').status = 'skipped';
			st('hostname').summary = 's_client 는 기본으로 확인하지 않음 (-verify_hostname)';
			st('hostname').inferred = false;
			const cn = leaf ? /CN ?= ?([^,/]+)/.exec(leaf.subject)?.[1]?.trim() : undefined;
			if (cn && name && cn.toLowerCase() !== name.toLowerCase() && !(cn.startsWith('*.') && name.endsWith(cn.slice(1)))) { st('hostname').status = 'warn'; st('hostname').summary = `인증서 CN(${cn})이 접속 이름(${name})과 다름 — SAN 은 -showcerts 로 확인`; }
		}
	}
	// 체인: 도구가 통과시켰어도 기간·키를 다시 본다
	if (st('chain').status === 'ok' || st('chain').status === 'warn') {
		const leaf = a.chain.find((c) => c.depth === 0);
		const na = leaf?.cert?.notAfter ?? leaf?.notAfter;
		if (na && +na < +a.refTime) { st('chain').status = 'warn'; st('chain').summary = '만료된 인증서'; }
	}
	if (st('chain').status === 'ok' && !st('chain').summary) st('chain').summary = a.command?.caFile ? `검증 통과 (신뢰: ${a.command.caFile})` : '검증 통과';
	if (st('chain').status === 'fail' && a.verifyText) st('chain').summary = a.verifyCode !== undefined && a.verifyCode >= 0 ? `${a.verifyText} (${a.verifyCode})` : a.verifyText;
	if (st('cert').status === 'ok' && !st('cert').summary && a.chain.length) st('cert').summary = a.chain[0].subject;
	const sent = a.chain.filter((c) => c.subject);
	if (sent.length > 1 && st('cert').status === 'ok') st('cert').summary = `${sent.length}개: ${sent[0].subject}`;
	if (a.fail) st(a.fail.stage).summary = a.fail.reason;
	if (st('app').status === 'ok' && !st('app').summary) st('app').summary = a.alpn ? `ALPN ${a.alpn}` : a.tool === 'openssl' ? '핸드셰이크 완료 (HTTP 는 보내지 않음)' : undefined;
	if (st('app').status === 'warn') st('app').summary = `${a.httpVersion} ${a.httpStatus}`;
	if (st('hello').status === 'ok' && !st('hello').summary && a.protocol) st('hello').summary = `${a.protocol}${a.cipher ? ' · ' + a.cipher : ''}`;
	const hs = st('hello').summary;
	if (a.group && hs && !hs.includes(a.group)) st('hello').summary = `${hs} · ${a.group}`;
	// 결과
	const f = a.stages.find((s) => s.status === 'fail');
	const s = a.stages.find((s) => s.status === 'stopped');
	if (f) { a.outcome = 'fail'; a.where = f.id; }
	else if (s) { a.outcome = 'stopped'; a.where = s.id; }
	else if (a.stages.some((x) => x.status === 'warn')) { a.outcome = 'warn'; a.where = a.stages.find((x) => x.status === 'warn')!.id; }
	else a.outcome = 'success';
}

const fmtDate = (d?: Date) => (d ? d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC') : '?');

export function diagnose(a: Analysis): Finding[] {
	const out: Finding[] = [];
	const host = a.host ?? 'HOST';
	const port = a.port ?? 443;
	const sni = a.sni ?? host;
	const leaf = a.chain.find((c) => c.depth === 0);
	const sc = (extra = '') => `openssl s_client -connect ${host}:${port} -servername ${sni}${extra} </dev/null`;
	const f = a.fail;
	const L = f ? [f.line] : [];
	const missingInter = () => {
		// 서버가 보낸 체인이 말단 하나뿐이고 말단이 자체 서명이 아님
		if (a.chain.length === 1 && leaf?.issuer && leaf.subject !== leaf.issuer) return true;
		if (a.chain.length >= 1 && leaf?.issuer && !a.chain.some((c) => c.depth > 0 && c.subject === leaf.issuer)) return a.tool === 'openssl' && a.chain.length > 0 && a.format === 's_client';
		return false;
	};
	if (f) {
		const base = { level: 'error' as const, stage: f.stage, lines: L };
		switch (f.kind) {
			case 'dns':
				out.push({ ...base, title: `호스트 이름을 IP 로 바꾸지 못함`, facts: [`'${host}' 를 찾지 못했습니다: ${f.reason}`], causes: ['호스트 이름 오타', '사내 DNS 에만 있는 이름인데 VPN 미연결', '/etc/hosts 항목 없음'], checks: [{ label: 'DNS 조회', cmd: `dig +short ${host}` }] });
				break;
			case 'refused':
				out.push({ ...base, title: `연결 거부 (Connection refused)`, facts: [`${a.ip ?? host}:${port} 가 TCP 연결을 바로 거부했습니다. TLS 까지 가지 못했으므로 인증서 문제는 아닙니다.`], causes: [`그 포트(${port})에서 듣는 서버가 없음 (웹 서버 꺼짐, 다른 포트)`, '방화벽 REJECT'], checks: [{ label: '포트 확인', cmd: `nc -vz ${host} ${port}` }, { label: '서버에서 듣는 포트', cmd: `sudo ss -tlnp | grep ':${port} '` }] });
				break;
			case 'timeout':
			case 'connect-other':
				out.push({ ...base, title: `TCP 연결 실패 (${f.reason})`, facts: [`${a.ip ?? host}:${port} 로 연결하지 못했습니다. TLS 까지 가지 못했으므로 인증서 문제는 아닙니다.`], causes: ['방화벽·보안 그룹이 패킷을 버림', '서버가 꺼져 있거나 경로가 없음 (VPN 미연결)', '프록시가 필요한 망'], checks: [{ label: '포트 확인 (5초 제한)', cmd: `nc -vz -w 5 ${host} ${port}` }] });
				break;
			case 'not-tls':
				out.push({ ...base, title: 'TLS 가 아닌 응답 (wrong version number)', facts: [`서버가 TLS ServerHello 대신 다른 데이터를 보냈습니다 (${f.reason}).`], causes: [`그 포트(${port})는 평문 HTTP 등 TLS 가 아닌 서비스임 (https:// 로 http 포트에 접속, 또는 그 반대)`, '서버 설정에서 listen 에 ssl 이 빠짐 (nginx: listen 443 ssl)', '프록시(CONNECT)를 거쳐야 하는 망에서 프록시 응답을 받음'], checks: [{ label: '평문으로 응답하는지', cmd: `curl -v http://${host}:${port}/` }, { label: 'nginx 라면 listen 줄 확인', cmd: "sudo nginx -T | grep -n 'listen'" }] });
				break;
			case 'protocol-version': {
				const flags = a.command?.versionFlags.join(' ') ?? '';
				out.push({ ...base, title: '서로 지원하는 TLS 버전이 없음 (protocol version)', facts: [`서버가 protocol_version 경고(70)를 보냈습니다.${flags ? ` 클라이언트가 버전을 제한함: ${flags}` : ''}`], causes: flags ? [`클라이언트에서 지정한 버전(${flags})을 서버가 지원하지 않음`, '서버가 TLS 1.3 만, 또는 1.2 만 허용'] : ['서버가 매우 오래되어 TLS 1.0/1.1 만 지원 (최신 OpenSSL 은 기본으로 거부)', '서버가 TLS 1.3 만 허용하는데 클라이언트가 오래됨', '클라이언트 설정(openssl.cnf MinProtocol, Java jdk.tls.disabledAlgorithms)으로 제한'], checks: [{ label: '버전별로 시도', cmd: `for v in -tls1_2 -tls1_3; do echo "== $v"; openssl s_client -connect ${host}:${port} -servername ${sni} $v -brief </dev/null 2>&1 | grep -E 'Protocol|error'; done` }] });
				break;
			}
			case 'handshake-failure':
				out.push({ ...base, title: '핸드셰이크 실패 (handshake failure)', facts: [`서버가 handshake_failure 경고(40)를 보냈습니다.${a.command?.cipher ? ` 클라이언트가 암호를 제한함: ${a.command.cipher}` : ''}`], causes: a.command?.cipher ? [`지정한 암호(${a.command.cipher})를 서버가 지원하지 않음`] : ['서버와 클라이언트가 공통으로 지원하는 암호 스위트·서명 알고리즘·곡선이 없음 (한쪽이 오래되거나 설정으로 좁힘)', 'SNI 를 보내지 않아 서버가 맞는 인증서·설정을 고르지 못함 (-servername)', 'TLS 1.2 에서 서버가 클라이언트 인증서를 요구하는데 보내지 않음'], checks: [{ label: '서버가 받는 암호 보기 (nmap)', cmd: `nmap --script ssl-enum-ciphers -p ${port} ${host}` }, { label: 'SNI 를 넣어 다시', cmd: sc(' -brief') }] });
				break;
			case 'unrecognized-name':
				out.push({ ...base, title: '서버가 SNI 이름을 모름 (unrecognized name)', facts: [`보낸 SNI: ${a.sni ?? '(없음)'}`], causes: ['서버 설정에 그 이름의 가상 호스트(server_name)가 없음', 'SNI 에 IP 나 다른 이름을 보냄'], checks: [{ label: '올바른 이름으로', cmd: sc(' -brief') }] });
				break;
			case 'insufficient-security':
				out.push({ ...base, title: '보안 수준 부족 (insufficient security)', facts: ['서버가 insufficient_security(71)를 보냈습니다.'], causes: ['클라이언트가 제시한 암호가 서버 기준보다 약함'], checks: [] });
				break;
			case 'reset':
				out.push({ ...base, title: '핸드셰이크 중 연결이 끊김', facts: [f.reason], causes: ['방화벽·보안 장비(DPI)가 SNI 를 보고 차단', '서버가 TLS 설정 오류로 바로 끊음 (인증서 파일 문제 등)', '로드밸런서가 백엔드에 연결하지 못함', '서버가 SNI 없는 접속을 끊음'], checks: [{ label: 'SNI 를 넣어 다시', cmd: sc(' -brief') }, { label: '서버 오류 로그', cmd: 'sudo tail -n 50 /var/log/nginx/error.log' }] });
				break;
			case 'no-alpn':
				out.push({ ...base, title: 'ALPN 공통 프로토콜 없음', facts: [`클라이언트 제안: ${a.alpnOffered ?? a.command?.alpn ?? '?'}`], causes: ['서버가 제안한 프로토콜(h2 등)을 지원하지 않음 (gRPC 는 h2 필수)'], checks: [] });
				break;
			case 'hello-other':
				out.push({ ...base, title: `핸드셰이크 실패 (${f.reason})`, facts: [f.reason], causes: [], checks: [{ label: '자세히 보기', cmd: sc(' -msg -state') }] });
				break;
			case 'verify': {
				const code = a.verifyCode ?? -1;
				const [desc, causes0] = VERIFY[code] ?? [a.verifyText ?? f.reason, []];
				const facts = [`검증 결과: ${a.verifyText ?? f.reason}${code >= 0 ? ` (코드 ${code})` : ''}`];
				let causes = [...causes0];
				if (leaf) facts.push(`서버 인증서: ${leaf.subject}${leaf.issuer ? ` ← 발급: ${leaf.issuer}` : ''}`);
				if (a.chain.length && a.format === 's_client') facts.push(`서버가 보낸 체인 ${a.chain.length}개: ${a.chain.map((c) => `${c.depth}: ${c.subject}`).join(' / ')}`);
				if (code === 10 || code === 9) { const c = leaf?.cert ?? leaf; if (c?.notAfter) facts.push(`유효기간: ${fmtDate(c.notBefore)} ~ ${fmtDate(c.notAfter)}`); }
				if ((code === 20 || code === 21 || code === 2) && a.format === 's_client' && a.chain.length) {
					if (missingInter()) { facts.push('서버가 말단 인증서만 보냈고, 발급자(중간 CA) 인증서는 보내지 않았습니다.'); causes = ['서버가 중간 인증서를 보내지 않음: nginx 는 ssl_certificate 에 fullchain.pem(말단+중간)을, Apache 는 SSLCertificateChainFile 을 설정', ...causes.filter((c) => !/중간/.test(c))]; }
					else { const top = a.chain[a.chain.length - 1]; facts.push(`체인 맨 위 인증서의 발급자: ${top.issuer ?? '?'} — 이 루트를 클라이언트가 신뢰하지 않습니다.`); causes = ['그 루트(사설 CA 등)를 신뢰 저장소에 넣지 않음 → -CAfile·--cacert 로 지정하거나 OS 신뢰 저장소에 등록', '회사 프록시·보안 장비가 TLS 를 가로채 자기 CA 로 바꿈 (발급자 이름 확인)', ...causes.filter((c) => !/루트|프록시|중간/.test(c))]; }
				}
				if ((code === 20 || code === 19) && !a.command?.caFile) facts.push('신뢰할 CA 를 따로 지정하지 않았습니다 (-CAfile / --cacert 없음). 기본 신뢰 저장소만 썼습니다.');
				const checks: Finding['checks'] = [{ label: '체인 보기', cmd: sc(' -showcerts') }];
				if (code === 10) checks.push({ label: '서버에서 인증서 만료일', cmd: 'sudo openssl x509 -noout -dates -in /etc/nginx/ssl/fullchain.pem   # 경로는 설정에 맞게' }, { label: '갱신 후 다시 읽기', cmd: 'sudo nginx -s reload' });
				if (code === 20 || code === 21) checks.push({ label: '서버 설정의 인증서 파일에 몇 개가 들어 있는지', cmd: "grep -c 'BEGIN CERTIFICATE' /etc/nginx/ssl/fullchain.pem" });
				if (code === 66) checks.push({ label: '키 길이 보기', cmd: `${sc()} 2>/dev/null | openssl x509 -noout -text | grep 'Public-Key'` }, { label: '2048비트 이상으로 다시 발급', cmd: 'openssl req -newkey rsa:2048 ...' });
				out.push({ ...base, title: `인증서 검증 실패: ${desc}`, facts, causes, checks });
				break;
			}
			case 'hostname': {
				const facts = [`접속 이름: ${a.command?.verifyHostname ?? sni}`, `서버 인증서: ${leaf?.subject ?? '?'}`];
				const san = leaf?.cert ? X.sanNames(leaf.cert).map((n) => n.value) : [];
				if (san.length) facts.push(`인증서 SAN: ${san.join(', ')}`);
				out.push({ ...base, title: '호스트 이름이 인증서와 맞지 않음', facts, causes: ['인증서에 그 이름(SAN)이 없음: 이름을 추가해 다시 발급 (와일드카드 *.example.com 은 한 단계만 맞음)', '서버가 다른 가상 호스트의 인증서를 줌: SNI 설정·server_name 확인', 'IP 로 접속함 (인증서에 IP SAN 이 없으면 실패)', 'CN 만 있고 SAN 이 없는 옛 인증서 (요즘 클라이언트는 CN 을 보지 않음)'], checks: [{ label: '인증서의 SAN 보기', cmd: `${sc()} 2>/dev/null | openssl x509 -noout -ext subjectAltName` }] });
				break;
			}
			case 'client-cert-required':
				out.push({ ...base, title: '서버가 클라이언트 인증서를 요구함 (mTLS)', facts: [f.reason, ...(a.clientCaNames.length ? [`서버가 받는 발급자: ${a.clientCaNames.join(' / ')}`] : [])], causes: ['클라이언트 인증서를 보내지 않음 → curl --cert client.pem --key client.key, s_client -cert -key', '보낸 인증서가 서버가 받는 CA 로 발급된 것이 아니라 클라이언트가 보내지 않음'], checks: [{ label: '인증서를 넣어 다시', cmd: `curl -v --cert client.pem --key client.key https://${host}${port !== 443 ? ':' + port : ''}/` }] });
				break;
			case 'client-cert-rejected':
				out.push({ ...base, title: '서버가 클라이언트 인증서를 거부함', facts: [f.reason], causes: ['서버가 신뢰하는 CA(ssl_client_certificate)로 발급된 인증서가 아님', '클라이언트 인증서 만료·용도(clientAuth) 없음', '중간 인증서를 함께 보내지 않음'], checks: [{ label: '클라이언트 인증서 확인', cmd: 'openssl x509 -noout -subject -issuer -dates -ext extendedKeyUsage -in client.pem' }] });
				break;
			case 'client-cert-load':
				out.push({ ...base, title: '클라이언트 인증서·키 파일을 읽지 못함', facts: [f.reason], causes: ['파일 경로·형식(PEM/DER/P12) 오류, 키 암호 필요, 인증서와 키가 짝이 아님'], checks: [{ label: '인증서와 키가 짝인지', cmd: 'openssl x509 -noout -pubkey -in client.pem | sha256sum; openssl pkey -pubout -in client.key | sha256sum' }] });
				break;
			case 'cafile':
				out.push({ ...base, title: 'CA 파일을 읽지 못함', facts: [f.reason], causes: ['--cacert 경로 오류 또는 PEM 형식이 아님'], checks: [] });
				break;
		}
	}
	// 실패하지 않았지만 짚을 것
	const st = (id: StageId) => a.stages[ORDER[id]];
	if (!f && a.outcome === 'stopped' && a.where) {
		const w = a.where;
		out.push({ level: 'warning', stage: w, title: `${STAGES[ORDER[w]].label} 단계에서 로그가 끝남`, facts: ['결과 줄이 없습니다. 응답을 기다리는 중에 복사했을 수 있습니다.'], causes: w === 'connect' ? ['방화벽이 패킷을 버림(DROP), 서버 꺼짐, 경로 없음'] : w === 'hello' ? ['서버가 ClientHello 에 응답하지 않음: TLS 가 아닌 포트, 보안 장비 차단, MTU 문제'] : ['서버 응답 대기'], checks: [{ label: '시간 제한을 두고 다시', cmd: `curl -v --connect-timeout 10 -m 20 https://${host}${port !== 443 ? ':' + port : ''}/` }], lines: a.lines.filter((l) => l.text.trim()).slice(-1).map((l) => l.n) });
	}
	if (st('hostname').status === 'warn') {
		out.push({ level: 'warning', stage: 'hostname', title: '접속 이름이 인증서와 맞지 않음 (s_client 는 확인하지 않았음)', facts: [st('hostname').summary ?? '', 's_client 는 -verify_hostname 없이는 이름을 확인하지 않아 "Verification: OK" 로 나옵니다. 브라우저·curl·Java 는 이 서버를 거부합니다.'], causes: ['인증서에 그 이름이 없음', 'SNI 를 보내지 않아 서버가 기본 인증서를 줌 (-noservername, 오래된 클라이언트)'], checks: [{ label: '이름까지 확인', cmd: sc(` -verify_hostname ${sni} -brief`) }], lines: st('hostname').lines });
	}
	if (st('hostname').status === 'skipped' && a.outcome !== 'fail') {
		out.push({ level: 'info', stage: 'hostname', title: '호스트 이름은 확인하지 않았음', facts: ['openssl s_client 는 -verify_hostname 을 주지 않으면 인증서 이름을 확인하지 않습니다. "Verification: OK" 는 체인만 통과했다는 뜻입니다.'], causes: [], checks: [{ label: '이름까지 확인', cmd: sc(` -verify_hostname ${sni} -brief`) }, { label: '또는 -showcerts 로 붙여 넣으면 이 페이지가 SAN 을 비교', cmd: sc(' -showcerts') }], lines: [] });
	}
	if (a.command?.noSni) out.push({ level: 'info', stage: 'hello', title: 'SNI 를 보내지 않았음 (-noservername)', facts: ['서버가 이름별로 인증서를 다르게 준다면 기본(첫 번째) 인증서를 받습니다.'], causes: [], checks: [{ label: 'SNI 를 넣어 다시', cmd: sc(' -brief') }], lines: [] });
	if (st('chain').status === 'warn') {
		const v = a.verifyErrors[0];
		const na = leaf?.cert?.notAfter ?? leaf?.notAfter;
		if (v) out.push({ level: 'warning', stage: 'chain', title: `검증 실패를 무시하고 진행함 (-k): ${v.text}`, facts: [`curl 이 "${v.text} (${v.code})" 를 확인했지만 -k/--insecure 로 계속했습니다.`], causes: VERIFY[v.code]?.[1] ?? [], checks: [], lines: [v.line] });
		else if (na) out.push({ level: 'warning', stage: 'chain', title: '서버 인증서가 만료됨', facts: [`만료: ${fmtDate(na)} (기준 ${fmtDate(a.refTime)}${a.refFrom === 'now' ? ', 지금' : ', 로그 시각'})`], causes: VERIFY[10][1], checks: [], lines: leaf?.lines.slice(-1) ?? [] });
	}
	if (st('clientauth').status === 'warn') out.push({ level: 'warning', stage: 'clientauth', title: '서버가 클라이언트 인증서를 요청했지만 보내지 않음', facts: ['서버가 CertificateRequest 를 보냈습니다.', ...(a.clientCaNames.length ? [`서버가 받는 발급자: ${a.clientCaNames.join(' / ')}`] : []), 'TLS 1.3 에서는 인증서 없이도 핸드셰이크가 끝나고, 서버가 필수로 설정했다면 그 뒤에 거부합니다 (nginx: HTTP 400 No required SSL certificate was sent).'], causes: [], checks: [{ label: '인증서를 넣어 다시', cmd: a.tool === 'curl' ? `curl -v --cert client.pem --key client.key https://${host}${port !== 443 ? ':' + port : ''}/` : sc(' -cert client.pem -key client.key -brief') }], lines: st('clientauth').lines.slice(0, 1) });
	if (st('app').status === 'warn' && a.httpStatus) out.push({ level: 'info', stage: 'app', title: `TLS 는 정상, HTTP ${a.httpStatus} 응답`, facts: [`TLS 연결과 인증서 검증은 통과했고 서버가 HTTP ${a.httpStatus} 을 돌려줬습니다.`], causes: ['응용(웹 서버·백엔드) 쪽 문제'], checks: [], lines: st('app').lines.slice(-1) });

	// 성공
	if (a.outcome === 'success' || (a.outcome === 'warn' && !out.some((x) => x.level === 'error'))) {
		const facts = [[a.protocol, a.cipher, a.group].filter(Boolean).join(' · ')];
		if (leaf) facts.push(`서버 인증서: ${leaf.subject}`);
		const na = leaf?.cert?.notAfter ?? leaf?.notAfter;
		if (na) {
			const days = Math.floor((+na - +a.refTime) / 86400000);
			if (days >= 0) facts.push(`만료까지 ${days}일 (${fmtDate(na)})`);
			if (days >= 0 && days < 30) out.push({ level: 'warning', stage: 'chain', title: `인증서가 ${days}일 뒤 만료됨`, facts: [fmtDate(na)], causes: [], checks: [], lines: leaf?.lines.slice(-1) ?? [] });
		}
		if (a.alpn) facts.push(`ALPN: ${a.alpn}`);
		if (a.httpStatus) facts.push(`HTTP 응답: ${a.httpVersion} ${a.httpStatus}`);
		if (a.outcome === 'success') out.unshift({ level: 'success', title: 'TLS 연결 성공', facts: facts.filter(Boolean), causes: [], checks: [], lines: st('hello').lines.slice(-1) });
	}
	// 오래된 프로토콜·암호
	if (a.protocol && /^(TLSv1(\.0|\.1)?|SSLv3)$/.test(a.protocol)) out.push({ level: 'warning', stage: 'hello', title: `오래된 프로토콜(${a.protocol})로 연결됨`, facts: ['TLS 1.0/1.1 은 2021년 RFC 8996 으로 폐기되었습니다.'], causes: ['서버가 오래됨'], checks: [], lines: st('hello').lines.slice(-1) });
	if (a.cipher && /(^|[-_])(RC4|DES|3DES|NULL|EXPORT|MD5)([-_]|$)|CBC/.test(a.cipher)) out.push({ level: 'warning', stage: 'hello', title: `약한 암호 스위트(${a.cipher})`, facts: [], causes: ['서버 설정이 오래됨'], checks: [], lines: st('hello').lines.slice(-1) });
	if (a.pem && a.chain.length > 1) {
		// 체인 순서
		const certs = a.chain.filter((c) => c.cert).map((c) => c.cert!);
		const ch = X.analyzeChain(certs);
		if (!ch.ordered) out.push({ level: 'warning', stage: 'cert', title: '서버가 보낸 체인 순서가 뒤섞임', facts: [`보낸 순서: ${a.chain.map((c) => c.subject).join(' → ')}`], causes: ['인증서 파일을 말단 → 중간 → (루트) 순서로 합치지 않음'], checks: [], lines: a.chain[0].lines.slice(0, 1) });
		if (a.chain.some((c) => c.depth > 0 && c.cert && X.isSelfIssued(c.cert))) out.push({ level: 'info', stage: 'cert', title: '서버가 루트 인증서까지 보냄', facts: ['루트는 클라이언트가 이미 갖고 있어야 하므로 보내지 않아도 됩니다 (해롭지는 않고 바이트만 늘어남).'], causes: [], checks: [], lines: [] });
	}
	return out;
}

/** 호스트 이름·IP·인증서 이름(CN·O·OU·L·ST)·PEM 본문을 가린다 */
export function makeMasker(text: string): (s: string) => string {
	const map = new Map<string, string>();
	const n = { host: 0, ip: 0, name: 0 };
	const add = (v: string | undefined, kind: keyof typeof n) => {
		v = v?.trim();
		if (!v || v.length < 2 || map.has(v) || /^(localhost|127\.0\.0\.1|::1|\(none\)|KR|US)$/.test(v)) return;
		n[kind]++;
		map.set(v, kind === 'host' ? `host${n.host}.example` : kind === 'ip' ? `192.0.2.${n.ip}` : `이름${n.name}`);
	};
	const HOST = /(?:\*\.)?(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}/g;
	for (const m of text.matchAll(/(?:-connect|-servername|-verify_hostname|Connected to|Host|host|matched cert's|target host ?name|resolve host:?|DNS:|https?:\/\/|Could not resolve host:)\s*["']?((?:\*\.)?[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,})/g)) add(m[1], 'host');
	for (const m of text.matchAll(/\bCN ?= ?((?:\*\.)?[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,})/g)) add(m[1], 'host');
	for (const m of text.matchAll(/\b(?:CN|O|OU|L|ST) ?= ?([^,;/\n]+)/g)) if (!HOST.test(m[1])) add(m[1], 'name'); else HOST.lastIndex = 0;
	for (const m of text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)) add(m[0], 'ip');
	const keys = [...map.keys()].sort((x, y) => y.length - x.length);
	const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const re = keys.length ? new RegExp(keys.map((k) => `(?<![\\w.-])${esc(k)}(?![\\w-]|\\.[\\w])`).join('|'), 'g') : null;
	let inPem = false;
	return (s) =>
		s
			.split('\n')
			.map((l) => {
				if (/^-----BEGIN /.test(l)) { inPem = true; return l; }
				if (/^-----END /.test(l)) { inPem = false; return l; }
				if (inPem) return '(가림)';
				return re ? l.replace(re, (x) => map.get(x) ?? x) : l;
			})
			.filter((l, i, arr) => !(l === '(가림)' && arr[i - 1] === '(가림)'))
			.join('\n');
}
