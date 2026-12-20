// ssh -v / -vv / -vvv 출력 → 연결 단계(이름 풀기 → TCP 연결 → 버전 교환 → 키 교환 → 호스트 키 확인 → 인증 → 세션)별 판정.
// 로그에서 확인한 사실(facts)과 그로부터 추정한 원인(causes)을 나눠 돌려준다. OpenSSH 클라이언트(리눅스·macOS·Windows) 출력 기준.
// 점프 호스트(-J, ProxyCommand ssh -W)는 두 ssh 의 출력이 한 화면에 섞이므로, 버전 머리줄과 호스트 이름으로 줄을 나눠 단계마다 따로 판정한다.
import { labeler, replacer, ipv4Like, WORD } from './masker';
import { parseForward } from './sshtunnel.js';

export type StageId = 'resolve' | 'connect' | 'banner' | 'kex' | 'hostkey' | 'auth' | 'session';
/** ok: 통과, fail: 실패, stopped: 이 단계에서 로그가 끝남(응답을 기다리던 중), unreached: 도달하지 못함 */
export type Status = 'ok' | 'fail' | 'stopped' | 'unreached';

export const STAGES: { id: StageId; label: string; desc: string }[] = [
	{ id: 'resolve', label: '호스트 이름 풀기', desc: 'DNS·/etc/hosts 로 접속할 IP 찾기' },
	{ id: 'connect', label: 'TCP 연결', desc: '서버의 SSH 포트로 TCP 연결' },
	{ id: 'banner', label: '버전 교환', desc: '서버가 보내는 SSH-2.0-… 배너 받기' },
	{ id: 'kex', label: '키 교환', desc: '키 교환·암호·MAC 알고리즘 협상' },
	{ id: 'hostkey', label: '호스트 키 확인', desc: '서버 호스트 키를 known_hosts 와 비교' },
	{ id: 'auth', label: '사용자 인증', desc: '공개 키·비밀번호 등으로 로그인' },
	{ id: 'session', label: '세션', desc: '셸·명령 실행 또는 포워딩 채널 열기' }
];
const ORDER: Record<StageId, number> = { resolve: 0, connect: 1, banner: 2, kex: 3, hostkey: 4, auth: 5, session: 6 };

export type Line = {
	/** 1부터 */
	n: number;
	text: string;
	/** debug 수준 (0 = debug 아님) */
	level: number;
	hop: number;
	stage?: StageId;
	/** 단계 판정에 쓴 줄 */
	key?: boolean;
};

export type KeyTry = {
	path: string;
	type?: string;
	fp?: string;
	result: 'accepted' | 'rejected' | 'not-offered' | 'skipped' | 'load-error' | 'no-file' | 'pending';
	note?: string;
	lines: number[];
};

export type StageState = {
	id: StageId;
	status: Status;
	/** 로그에 직접 근거가 없고, 뒤 단계에 도달했으므로 통과로 본 것 */
	inferred?: boolean;
	/** 한 줄 요약 (예: 'ssh.example.test → 10.0.0.5') */
	summary?: string;
	lines: number[];
};

export type Hop = {
	/** 0 = 최종 목적지. 1 이상 = 점프 호스트 (숫자가 클수록 먼저 거치는 호스트) */
	index: number;
	host?: string;
	ip?: string;
	port?: number;
	user?: string;
	/** 이 호스트로 갈 때 쓴 ProxyCommand (점프 호스트를 거쳐 감) */
	proxy?: string;
	viaJump?: boolean;
	localVersion?: string;
	remoteVersion?: string;
	kex?: { algorithm?: string; hostKeyAlgorithm?: string; cipherCtoS?: string; cipherStoC?: string; macCtoS?: string; macStoC?: string; compression?: string };
	/** debug2 KEXINIT 제안 (항목 → 목록) */
	proposals: { client: Record<string, string[]>; server: Record<string, string[]> };
	noMatch?: { what: string; theirOffer: string[]; line: number };
	hostKey?: { type: string; fp: string; known?: 'match' | 'added' | 'changed' | 'unknown'; file?: string; fileLine?: number; offending?: string };
	authMethods?: string[];
	triedMethods: string[];
	keys: KeyTry[];
	authenticatedWith?: string;
	passwordRejected?: number;
	forwardTo?: string;
	command?: string;
	exitStatus?: number;
	disconnect?: { code?: number; message: string; line: number };
	stages: StageState[];
	fail?: { stage: StageId; kind: FailKind; reason: string; line: number };
	/** 마지막 줄까지 결과가 나오지 않음 */
	open?: boolean;
};

export type FailKind =
	| 'dns' | 'refused' | 'timeout' | 'unreachable' | 'connect-other'
	| 'banner-closed' | 'banner-reset' | 'banner-penalty' | 'banner-invalid'
	| 'kex-nomatch'
	| 'hostkey-changed' | 'hostkey-unknown' | 'hostkey-failed'
	| 'auth-denied' | 'auth-too-many' | 'auth-disconnect'
	| 'open-failed' | 'forward-failed' | 'dropped' | 'remote-closed' | 'server-timeout';

export type Finding = {
	level: 'error' | 'warning' | 'info' | 'success';
	hop: number;
	stage?: StageId;
	title: string;
	/** 로그에서 확인한 것 */
	facts: string[];
	/** 가능한 원인 (추정, 가능성 높은 순) */
	causes: string[];
	/** 확인해 볼 명령 */
	checks: { label: string; cmd: string }[];
	lines: number[];
	/** 이어서 볼 탭 (터널 풀이, 서버 sshd_config 점검) */
	tab?: 'tunnel' | 'sshd' | 'slog';
};

export type Cmd = { raw: string; line: number; target?: string; user?: string; port?: number; identities: string[]; jump?: string; options: Record<string, string>; verbose: number; forwards: { kind: 'L' | 'R' | 'D'; spec: string }[]; flags: string };

/** 터널(-L·-R·-D) 하나. L·D 는 내 PC 에서, R 은 서버에서 기다린다 */
export type FwdUse = { line: number; ok: boolean; dest?: string; reason?: string; from?: string };
export type Fwd = {
	kind: 'L' | 'R' | 'D';
	/** 로그에 나온 받을 주소 (LOCALHOST = 지정 안 함) */
	listen: string;
	port: string;
	dest?: string;
	line: number;
	/** 열어 본 주소와 실패한 주소 */
	tried: string[];
	bindErrors: { addr: string; reason: string; line: number }[];
	/** ok: 열림, partial: 일부 주소만 열림, fail: 못 엶, unknown: 로그로 알 수 없음 */
	status: 'ok' | 'partial' | 'fail' | 'unknown';
	failLine?: number;
	/** 서버가 알려 준 거부 이유 (-R) */
	serverReason?: string;
	/** 이 실패로 ssh 가 끝남 (ExitOnForwardFailure, Error:) */
	fatal?: boolean;
	uses: FwdUse[];
	seen: boolean;
};

export type Analysis = {
	lines: Line[];
	/** 0 = 최종 목적지, 1.. = 점프 호스트 */
	hops: Hop[];
	clientVersion?: string;
	verbose: number;
	command?: Cmd;
	findings: Finding[];
	/** 터널 (-L·-R·-D) */
	forwards: Fwd[];
	/** ssh 가 시작하지 않은 사용법 오류 (예: -f 만 있고 -N 없음) */
	usage?: { message: string; line: number };
	outcome: 'success' | 'fail' | 'stopped';
	/** 실패하거나 멈춘 곳 */
	where?: { hop: number; stage: StageId };
};

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const HEADER = /^(?:debug1: )?(OpenSSH_[^\s,]+)[\s,]/;
const PROMPT_CMD = /(?:^|[$#%❯>»]\s*)((?:sudo\s+)?ssh\s+.*)$/;

/** 여러 번 실행한 출력을 붙여 넣으면 실행마다 나눈다 (명령 줄 또는, 점프 호스트가 아닌 버전 머리줄에서) */
export function splitRuns(text: string): string[] {
	const lines = text.replace(ANSI, '').replace(/\r\n?/g, '\n').split('\n');
	const runs: string[][] = [];
	let cur: string[] = [];
	let sawBody = false;
	let proxyPending = 0;
	for (const l of lines) {
		const body = l.replace(/^debug\d: /, '');
		const isCmd = !l.startsWith('debug') && PROMPT_CMD.test(l) && /\bssh\s+[^|]*\S/.test(l) && !HEADER.test(l) && !/^(?:debug\d: )?(Executing proxy command|Setting implicit)/.test(l);
		const isHeader = HEADER.test(l);
		if ((isCmd || (isHeader && proxyPending === 0)) && sawBody && !(isHeader && cur.length && PROMPT_CMD.test(cur[cur.length - 1]) && !cur[cur.length - 1].startsWith('debug'))) {
			runs.push(cur);
			cur = [];
			sawBody = false;
		}
		if (/^Executing proxy command:/.test(body)) proxyPending++;
		else if (isHeader && proxyPending > 0 && sawBody) proxyPending--;
		cur.push(l);
		if (l.trim() && (isHeader || /^debug\d: |^ssh: |Permission denied|kex_exchange|Connection (closed|reset)|Host key|Unable to negotiate/.test(l))) sawBody = true;
	}
	if (cur.some((l) => l.trim())) runs.push(cur);
	// 끝의 빈 줄 정리
	return runs.map((r) => r.join('\n').replace(/\n+$/, ''));
}

/** 명령 줄 `ssh -vvv -i key -p 2222 user@host cmd` 읽기 (따옴표 단순 처리) */
export function parseCommand(raw: string, line = 0): Cmd {
	const toks = [...raw.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
	const i0 = toks.findIndex((t) => t === 'ssh' || /\/ssh$/.test(t));
	const c: Cmd = { raw, line, identities: [], options: {}, verbose: 0, forwards: [], flags: '' };
	const withArg = new Set('BbcDEeFIiJLlmOoPpQRSWw'.split(''));
	for (let i = i0 + 1; i < toks.length; i++) {
		const t = toks[i];
		if (t.startsWith('-') && t.length > 1 && !c.target) {
			const flags = t.slice(1);
			for (let j = 0; j < flags.length; j++) {
				const f = flags[j];
				if (f === 'v') { c.verbose++; continue; }
				if (!withArg.has(f)) c.flags += f;
				if (withArg.has(f)) {
					const v = flags.slice(j + 1) || toks[++i] || '';
					if (f === 'i') c.identities.push(v);
					else if (f === 'p') c.port = Number(v) || undefined;
					else if (f === 'l') c.user = v;
					else if (f === 'J') c.jump = v;
					else if (f === 'L' || f === 'R' || f === 'D') c.forwards.push({ kind: f, spec: v });
					else if (f === 'o') {
						const m = /^([^=\s]+)\s*[=\s]\s*(.*)$/.exec(v);
						if (m) c.options[m[1].toLowerCase()] = m[2];
					}
					break;
				}
			}
			continue;
		}
		if (!c.target) {
			const m = /^(?:ssh:\/\/)?(?:([^@]+)@)?([^:@/]+|\[[^\]]+\])(?::(\d+))?$/.exec(t);
			if (m) {
				if (m[1]) c.user = m[1];
				c.target = m[2];
				if (m[3]) c.port = Number(m[3]);
			}
			break;
		}
	}
	if (c.options.identityfile) c.identities.push(c.options.identityfile);
	if (c.options.proxyjump && !c.jump) c.jump = c.options.proxyjump;
	return c;
}

const newHop = (index: number): Hop => ({
	index,
	proposals: { client: {}, server: {} },
	triedMethods: [],
	keys: [],
	stages: STAGES.map((s) => ({ id: s.id, status: 'unreached', lines: [] }))
});

type Mark = { started: boolean; ok: boolean; fail: boolean; lines: number[]; summary?: string };

/** 한 번 실행한 ssh 출력 분석 */
export function analyze(text: string): Analysis {
	const raw = text.replace(ANSI, '').replace(/\r\n?/g, '\n').split('\n');
	while (raw.length && !raw[raw.length - 1].trim()) raw.pop();
	const lines: Line[] = raw.map((t, i) => {
		const m = /^debug(\d): /.exec(t);
		return { n: i + 1, text: t, level: m ? Number(m[1]) : 0, hop: 0 };
	});
	const hops: Hop[] = [newHop(0)];
	const marks: Mark[][] = [STAGES.map(() => ({ started: false, ok: false, fail: false, lines: [] }))];
	let clientVersion: string | undefined;
	let command: Cmd | undefined;
	let verbose = 0;
	let seenHeader = 0;
	// 지금 줄을 쓰는 hop. 점프 호스트 ssh 가 끝나면(포워딩 열림·실패) 부모로 돌아간다
	const stack: number[] = [0];
	const done = new Set<number>();
	const waitingProxy: number[] = [];
	let kexSide: 'client' | 'server' | null = null;
	let inChangedBanner = false;
	const fwdChannels = new Set<number>();
	let sawStdio = false;

	const hopOfHost = (h: string | undefined): number | undefined => {
		if (!h) return undefined;
		const bare = h.replace(/^\[|\](:\d+)?$/g, '');
		for (const hp of hops) if (hp.host === bare || hp.ip === bare || hp.forwardTo === bare) return hp.index;
		return undefined;
	};
	const mark = (hop: number, st: StageId, ln: Line, what: 'start' | 'ok' | 'fail' | 'info' = 'start', summary?: string) => {
		const m = marks[hop][ORDER[st]];
		if (what !== 'info') m.started = true;
		if (what === 'ok') m.ok = true;
		if (what === 'fail') m.fail = true;
		if (summary) m.summary = summary;
		m.lines.push(ln.n);
		ln.stage = st;
		ln.hop = hop;
		ln.key = true;
	};
	const fail = (hop: number, st: StageId, kind: FailKind, reason: string, ln: Line) => {
		mark(hop, st, ln, 'fail');
		const h = hops[hop];
		// 먼저 나온 원인을 남긴다 (Host key verification failed 보다 REMOTE HOST IDENTIFICATION HAS CHANGED 가 구체적)
		if (!h.fail || (h.fail.stage === st && h.fail.kind === 'hostkey-failed' && kind !== 'hostkey-failed')) h.fail = { stage: st, kind, reason, line: ln.n };
		else if (h.fail && ORDER[st] < ORDER[h.fail.stage]) h.fail = { stage: st, kind, reason, line: ln.n };
		if (hop !== 0) {
			done.add(hop);
			while (stack.length > 1 && done.has(stack[stack.length - 1])) stack.pop();
		}
	};
	const key = (h: Hop, path: string): KeyTry => {
		let k = h.keys.find((x) => x.path === path);
		if (!k) h.keys.push((k = { path, result: 'pending', lines: [] }));
		return k;
	};

	for (const ln of lines) {
		const t = ln.text;
		const body = t.replace(/^debug\d: /, '').trim();
		if (ln.level > verbose) verbose = ln.level;
		let cur = stack[stack.length - 1];
		ln.hop = cur;

		// 명령 줄
		if (!command && ln.level === 0 && !seenHeader) {
			const m = PROMPT_CMD.exec(t);
			if (m && /\bssh\s/.test(m[1])) {
				command = parseCommand(m[1], ln.n);
				continue;
			}
		}
		// 버전 머리줄: 첫 번째는 클라이언트, 프록시를 기다리는 hop 이 있으면 점프 호스트 ssh 시작
		const hm = HEADER.exec(t);
		if (hm) {
			seenHeader++;
			if (seenHeader === 1) clientVersion = t.replace(/^debug1: /, '').trim();
			else if (waitingProxy.length) {
				const parent = waitingProxy.shift()!;
				const idx = hops.length;
				hops.push(newHop(idx));
				marks.push(STAGES.map(() => ({ started: false, ok: false, fail: false, lines: [] })));
				// 점프 호스트 이름: 프록시 명령의 마지막 인자
				const pc = parseCommand(hops[parent].proxy!.replace(/^exec\s+/, ''));
				hops[idx].host = pc.target;
				hops[idx].user = pc.user;
				hops[idx].port = pc.port;
				const w = /-W\s+'?\[?([^\]':\s]+)\]?:(\d+)/.exec(hops[parent].proxy!);
				if (w) {
					hops[idx].forwardTo = w[1];
					hops[parent].host ??= w[1];
					hops[parent].port ??= Number(w[2]);
				}
				stack.push(idx);
				cur = idx;
			}
			ln.hop = cur;
			continue;
		}

		// 이 줄이 다른 hop 의 것인지 (호스트 이름·IP 로)
		let m: RegExpExecArray | null;
		const named =
			(m = /^(?:\S+@)?(\S+?): Permission denied/.exec(body)) ? hopOfHost(m[1]) :
			(m = /^(?:Authenticated to|Connection to|Authenticating to) (\S+?)(?::\d+)?[ .(]/.exec(body)) ? hopOfHost(m[1]) :
			(m = /^(?:Connection (?:closed|reset) by|Received disconnect from|Disconnected from|Unable to negotiate with) (\S+) port/.exec(body)) ? hopOfHost(m[1]) :
			(m = /^client_input_hostkeys: searching \S+ for (\S+) /.exec(body)) ? hopOfHost(m[1]) :
			(m = /^Host '([^']+)' is known/.exec(body)) ? hopOfHost(m[1]) : undefined;
		if (named !== undefined) cur = named;
		// 점프 호스트 쪽에서만 나오는 줄
		if (hops.length > 1 && /stdio-forward|direct-tcpip|^stdio forwarding failed|^channel \d+: open failed|^Killed by signal 1\.|^channel_connect_stdio_fwd/.test(body)) {
			const j = hops.findIndex((h, i) => i > 0 && !!h.forwardTo);
			if (j > 0) cur = [...hops].reverse().find((h) => h.index > 0 && !done.has(h.index))?.index ?? j;
		}
		ln.hop = cur;
		const h = hops[cur];

		// --- 이름 풀기·TCP 연결
		if ((m = /^resolving "([^"]+)" port (\d+)/.exec(body))) {
			h.host ??= m[1];
			h.port ??= Number(m[2]);
			mark(cur, 'resolve', ln);
		} else if ((m = /^Connecting to (\S+) \[([^\]]+)\] port (\d+)\./.exec(body))) {
			h.host ??= m[1];
			h.ip = m[2];
			h.port = Number(m[3]);
			mark(cur, 'resolve', ln, 'ok', m[1] === m[2] ? m[2] : `${m[1]} → ${m[2]}`);
			mark(cur, 'connect', ln, 'start', `${m[2]}:${m[3]}`);
		} else if ((m = /^Connecting to (\S+) port (\d+)\./.exec(body))) {
			h.host ??= m[1];
			h.port = Number(m[2]);
			mark(cur, 'connect', ln, 'start');
			marks[cur][0].lines.push(ln.n);
		} else if ((m = /^connect to address (\S+) port (\d+): (.+)/.exec(body))) {
			h.ip ??= m[1];
			mark(cur, 'resolve', ln, 'ok');
			mark(cur, 'connect', ln, 'info');
		} else if ((m = /^ssh: Could not resolve hostname (\S+): (.+)/.exec(body))) {
			h.host ??= m[1];
			fail(cur, 'resolve', 'dns', m[2], ln);
		} else if ((m = /^ssh: connect to host (\S+) port (\d+): (.+)/.exec(body))) {
			h.host ??= m[1];
			h.port = Number(m[2]);
			const r = m[3];
			mark(cur, 'resolve', ln, 'ok');
			fail(cur, 'connect', /refused/i.test(r) ? 'refused' : /timed out/i.test(r) ? 'timeout' : /unreachable|No route/i.test(r) ? 'unreachable' : 'connect-other', r, ln);
		} else if (/^Connection established\./.test(body)) {
			mark(cur, 'connect', ln, 'ok');
			marks[cur][0].ok = true;
		} else if ((m = /^(?:Executing proxy command|Setting implicit ProxyCommand from ProxyJump): (.+)/.exec(body))) {
			if (/^Executing/.test(body)) {
				h.proxy = m[1];
				h.viaJump = /\s-W\s/.test(m[1]);
				waitingProxy.push(cur);
			}
			mark(cur, 'connect', ln, 'start', '프록시 명령으로 연결');
		}
		// --- 버전 교환
		else if ((m = /^Local version string (\S+)/.exec(body))) {
			h.localVersion = m[1];
			mark(cur, 'banner', ln);
		} else if ((m = /^Remote protocol version ([\d.]+), remote software version (.*)/.exec(body))) {
			h.remoteVersion = m[2].trim();
			mark(cur, 'banner', ln, 'ok', h.remoteVersion || `SSH ${m[1]}`);
		} else if ((m = /^(?:kex_exchange_identification|ssh_exchange_identification): banner line \d+: (.+)/.exec(body))) {
			mark(cur, 'banner', ln, 'info');
			if (/Not allowed at this time/i.test(m[1])) h.disconnect = { message: m[1], line: ln.n };
			else h.disconnect ??= { message: m[1], line: ln.n };
		} else if ((m = /^(?:kex_exchange_identification|ssh_exchange_identification): (.+)/.exec(body))) {
			const penalty = /Not allowed at this time/i.test(h.disconnect?.message ?? '');
			fail(cur, 'banner', penalty ? 'banner-penalty' : /reset/i.test(m[1]) ? 'banner-reset' : 'banner-closed', m[1], ln);
		} else if ((m = /^banner exchange: Connection to (\S+) port (\d+): (.+)/.exec(body))) {
			fail(cur, 'banner', 'banner-invalid', m[3], ln);
		}
		// --- 키 교환
		else if (/^SSH2_MSG_KEXINIT (sent|received)/.test(body)) {
			mark(cur, 'kex', ln);
		} else if (/^local client KEXINIT proposal/.test(body)) {
			kexSide = 'client';
			mark(cur, 'kex', ln, 'info');
			ln.key = false;
		} else if (/^peer server KEXINIT proposal/.test(body)) {
			kexSide = 'server';
			mark(cur, 'kex', ln, 'info');
			ln.key = false;
		} else if (kexSide && ln.level === 2 && (m = /^(KEX algorithms|host key algorithms|ciphers ctos|ciphers stoc|MACs ctos|MACs stoc|compression ctos|compression stoc): ?(.*)$/.exec(body))) {
			h.proposals[kexSide][m[1]] = m[2] ? m[2].split(',') : [];
			ln.stage = 'kex';
		} else if ((m = /^kex: algorithm: (.+)/.exec(body))) {
			kexSide = null;
			h.kex = { ...h.kex, algorithm: m[1] };
			mark(cur, 'kex', ln, 'start', m[1]);
		} else if ((m = /^kex: host key algorithm: (.+)/.exec(body))) {
			h.kex = { ...h.kex, hostKeyAlgorithm: m[1] };
			mark(cur, 'kex', ln);
		} else if ((m = /^kex: (server->client|client->server) cipher: (\S+) MAC: (\S+) compression: (\S+)/.exec(body))) {
			const s = m[1] === 'server->client';
			h.kex = { ...h.kex, [s ? 'cipherStoC' : 'cipherCtoS']: m[2], [s ? 'macStoC' : 'macCtoS']: m[3], compression: m[4] };
			mark(cur, 'kex', ln);
		} else if ((m = /^Unable to negotiate with (\S+) port (\d+): no matching (.+?) found\. Their offer: (.*)/.exec(body))) {
			h.noMatch = { what: m[3], theirOffer: m[4].split(','), line: ln.n };
			fail(cur, 'kex', 'kex-nomatch', `no matching ${m[3]}`, ln);
		} else if ((m = /^Server host key: (\S+) (\S+)/.exec(body))) {
			h.hostKey = { ...h.hostKey, type: m[1], fp: m[2] };
			mark(cur, 'kex', ln, 'ok', [h.kex?.algorithm, h.kex?.cipherCtoS].filter(Boolean).join(' · ') || undefined);
			mark(cur, 'hostkey', ln, 'start', `${m[1]} ${m[2]}`);
		} else if (/^SSH2_MSG_NEWKEYS received/.test(body)) {
			mark(cur, 'kex', ln, 'ok');
		}
		// --- 호스트 키
		else if ((m = /^Host '([^']+)' is known and matches the (\S+) host key\./.exec(body))) {
			if (h.hostKey) h.hostKey.known = 'match';
			mark(cur, 'hostkey', ln, 'ok');
		} else if ((m = /^Found key in (.+):(\d+)$/.exec(body))) {
			if (h.hostKey) Object.assign(h.hostKey, { file: m[1], fileLine: Number(m[2]) });
			mark(cur, 'hostkey', ln, 'info');
		} else if ((m = /^Warning: Permanently added (.+) to the list of known hosts\./.exec(body))) {
			if (h.hostKey && h.hostKey.known !== 'match') h.hostKey.known = 'added';
			mark(cur, 'hostkey', ln, 'ok');
		} else if (/^The authenticity of host .+ can't be established\./.test(body)) {
			if (h.hostKey) h.hostKey.known = 'unknown';
			mark(cur, 'hostkey', ln);
		} else if (/WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!/.test(body)) {
			inChangedBanner = true;
			if (h.hostKey) h.hostKey.known = 'changed';
			fail(cur, 'hostkey', 'hostkey-changed', 'REMOTE HOST IDENTIFICATION HAS CHANGED', ln);
		} else if ((m = /^Offending (\S+) key in (.+):(\d+)/.exec(body))) {
			if (h.hostKey) h.hostKey.offending = `${m[2]}:${m[3]}`;
			mark(cur, 'hostkey', ln, 'info');
		} else if ((m = /^(?:\S+ )?Host key for (.+) has changed and you have requested strict checking\./.exec(body)) || /host key for .+ has changed and you have requested strict checking/.test(body)) {
			if (h.hostKey) h.hostKey.known = 'changed';
			fail(cur, 'hostkey', 'hostkey-changed', body, ln);
		} else if ((m = /^No (\S+) host key is known for (.+) and you have requested strict checking\./.exec(body))) {
			if (h.hostKey) h.hostKey.known = 'unknown';
			fail(cur, 'hostkey', 'hostkey-unknown', body, ln);
		} else if (/^Host key verification failed\./.test(body)) {
			fail(cur, 'hostkey', 'hostkey-failed', body, ln);
		} else if (/WARNING: POSSIBLE DNS SPOOFING DETECTED!/.test(body)) {
			mark(cur, 'hostkey', ln, 'info');
		}
		// --- 인증
		else if ((m = /^Authenticating to (\S+?):(\d+) as '([^']+)'/.exec(body))) {
			h.user = m[3];
			h.host ??= m[1];
			ln.hop = cur;
			ln.stage = 'auth';
		} else if (/^SSH2_MSG_SERVICE_ACCEPT received/.test(body)) {
			mark(cur, 'hostkey', ln, 'ok');
			mark(cur, 'auth', ln);
		} else if ((m = /^Authentications that can continue: (.*)/.exec(body))) {
			h.authMethods = m[1].split(',').filter(Boolean);
			mark(cur, 'auth', ln);
		} else if ((m = /^Next authentication method: (\S+)/.exec(body))) {
			if (!h.triedMethods.includes(m[1])) h.triedMethods.push(m[1]);
			mark(cur, 'auth', ln);
		} else if ((m = /^identity file (\S+) type (-?\d+)/.exec(body))) {
			if (!/-cert$/.test(m[1])) {
				const k = key(h, m[1]);
				if (m[2] === '-1' && k.result === 'pending') k.result = 'no-file';
				k.lines.push(ln.n);
			}
			ln.stage = 'auth';
		} else if ((m = /^Will attempt key: (\S+)(?: (\S+) (SHA256:\S+))?/.exec(body))) {
			const k = key(h, m[1]);
			if (m[2]) Object.assign(k, { type: m[2], fp: m[3] });
			if (k.result === 'no-file' && m[2]) k.result = 'pending';
			k.lines.push(ln.n);
			mark(cur, 'auth', ln, 'info');
		} else if ((m = /^Offering public key: (\S+) (\S+) (SHA256:\S+)/.exec(body))) {
			const k = key(h, m[1]);
			Object.assign(k, { type: m[2], fp: m[3], result: 'rejected' });
			k.lines.push(ln.n);
			mark(cur, 'auth', ln);
		} else if ((m = /^Server accepts key: (\S+)/.exec(body))) {
			const k = key(h, m[1]);
			k.result = 'accepted';
			k.lines.push(ln.n);
			mark(cur, 'auth', ln);
		} else if ((m = /^Trying private key: (\S+)/.exec(body))) {
			const k = key(h, m[1]);
			if (k.result === 'pending') k.result = 'no-file';
			k.lines.push(ln.n);
			mark(cur, 'auth', ln, 'info');
		} else if ((m = /^Skipping (\S+) key (\S+) - (.+)/.exec(body))) {
			const k = key(h, m[2]);
			Object.assign(k, { result: 'skipped', note: m[3], type: k.type ?? m[1] });
			k.lines.push(ln.n);
			mark(cur, 'auth', ln);
		} else if ((m = /sign_and_send_pubkey: no mutual signature algorithm/.exec(body))) {
			const last = [...h.keys].reverse().find((k) => k.result === 'rejected' || k.result === 'pending');
			if (last) Object.assign(last, { result: 'skipped', note: 'no mutual signature algorithm' });
			mark(cur, 'auth', ln);
		} else if ((m = /^Load key "([^"]+)": (.+)/.exec(body))) {
			const k = key(h, m[1]);
			Object.assign(k, { result: 'load-error', note: m[2] });
			k.lines.push(ln.n);
			mark(cur, 'auth', ln);
		} else if ((m = /^Permissions (\d+) for '([^']+)' are too open\./.exec(body))) {
			const k = key(h, m[2]);
			k.note = `권한 ${m[1]}`;
			k.lines.push(ln.n);
			mark(cur, 'auth', ln, 'info');
		} else if (/WARNING: UNPROTECTED PRIVATE KEY FILE!/.test(body)) {
			mark(cur, 'auth', ln, 'info');
		} else if (/^Permission denied, please try again\./.test(body)) {
			h.passwordRejected = (h.passwordRejected ?? 0) + 1;
			mark(cur, 'auth', ln);
		} else if ((m = /^Authentication succeeded \((\S+)\)/.exec(body))) {
			h.authenticatedWith = m[1];
			mark(cur, 'auth', ln, 'ok', m[1]);
		} else if ((m = /^Authenticated to (\S+) \(([^)]*)\)(?: using "([^"]+)")?\./.exec(body))) {
			if (m[3]) h.authenticatedWith = m[3];
			if (m[2] === 'via proxy') h.viaJump = true;
			mark(cur, 'auth', ln, 'ok', h.authenticatedWith);
		} else if ((m = /^(?:(\S+)@)?\S+: Permission denied \(([^)]*)\)\./.exec(body)) || (m = /^Permission denied \(([^)]*)\)\./.exec(body))) {
			const methods = (m[2] ?? m[1]).split(',');
			h.authMethods ??= methods;
			if (m[2] && m[1]) h.user ??= m[1];
			const hm2 = /^(?:\S+@)?(\S+?): Permission denied/.exec(body);
			if (hm2) h.host ??= hm2[1];
			fail(cur, 'auth', 'auth-denied', `Permission denied (${methods.join(',')})`, ln);
		} else if ((m = /^Received disconnect from (\S+) port (\d+):(\d+): (.*)/.exec(body))) {
			h.disconnect = { code: Number(m[3]), message: m[4].trim(), line: ln.n };
			const at = currentStage(marks[cur]);
			if (/Too many authentication failures/i.test(m[4])) fail(cur, 'auth', 'auth-too-many', m[4].trim(), ln);
			else if (at === 'session' && marks[cur][ORDER.session].ok) mark(cur, 'session', ln, 'info');
			else fail(cur, at, 'auth-disconnect', m[4].trim(), ln);
		} else if (/^No more authentication methods to try\./.test(body)) {
			mark(cur, 'auth', ln, 'info');
		}
		// --- 세션
		else if ((m = /^channel_connect_stdio_fwd:? (\S+)/.exec(body))) {
			h.forwardTo = m[1].replace(/:\d+$/, '');
			mark(cur, 'session', ln, 'start', `→ ${m[1]} 포워딩`);
		} else if ((m = /^channel \d+: new (?:session )?\[(client-session|stdio-forward)\]/.exec(body))) {
			if (m[1] === 'stdio-forward') sawStdio = true;
			mark(cur, 'session', ln);
		} else if (/^Entering interactive session\./.test(body)) {
			mark(cur, 'session', ln, 'ok');
			// 점프 호스트는 포워딩 채널이 열리면 할 일을 마쳤다: 이후 줄은 부모 hop 으로
			if (cur !== 0) {
				done.add(cur);
				while (stack.length > 1 && done.has(stack[stack.length - 1])) stack.pop();
			}
		} else if ((m = /^Sending command: (.+)/.exec(body))) {
			h.command = m[1];
			mark(cur, 'session', ln, 'start', `명령: ${m[1]}`);
		} else if ((m = /^Exit status (-?\d+)/.exec(body))) {
			h.exitStatus = Number(m[1]);
			mark(cur, 'session', ln, 'ok');
		} else if ((m = /^channel (\d+): new (?:direct-tcpip|dynamic-tcpip|forwarded-tcpip) /.exec(body))) {
			fwdChannels.add(Number(m[1]));
			ln.stage = 'session';
		} else if ((m = /^channel (\d+): open failed: (.+)/.exec(body))) {
			// 터널(-L·-D)로 들어온 연결 하나가 실패한 것: 접속(세션)은 그대로다
			if (cur === 0 && (fwdChannels.has(Number(m[1])) || (!sawStdio && !!command?.forwards.some((f) => f.kind !== 'R')))) mark(cur, 'session', ln, 'info');
			else fail(cur, 'session', 'open-failed', m[2], ln);
		} else if (/^Cannot fork into background without a command to execute\./.test(body)) {
			ln.key = true;
		} else if (/^stdio forwarding failed/.test(body)) {
			fail(cur, 'session', 'forward-failed', body, ln);
		} else if ((m = /^client_loop: send disconnect: (.+)/.exec(body))) {
			fail(cur, 'session', 'dropped', m[1], ln);
		} else if ((m = /^Timeout, server (\S+) not responding\./.exec(body))) {
			fail(cur, 'session', 'server-timeout', body, ln);
		} else if ((m = /^Connection to (\S+) closed by remote host\./.exec(body))) {
			if (marks[cur][ORDER.session].started) fail(cur, 'session', 'remote-closed', body, ln);
			else fail(cur, currentStage(marks[cur]), 'remote-closed', body, ln);
		} else if (/^Transferred: sent \d+, received \d+ bytes/.test(body) || /^Connection to \S+ closed\./.test(body)) {
			mark(cur, 'session', ln, 'ok');
		} else if ((m = /^Connection (closed|reset) by (\S+) port (\d+)/.exec(body))) {
			// 앞에서 이미 원인을 밝힌 끝맺음 줄. 원인이 없으면 이 줄이 실패
			const at = currentStage(marks[cur]);
			if (!hops[cur].fail) fail(cur, at, at === 'banner' ? (m[1] === 'reset' ? 'banner-reset' : 'banner-closed') : 'remote-closed', body, ln);
			else mark(cur, hops[cur].fail!.stage, ln, 'info');
		} else if (/^Disconnected from /.test(body)) {
			if (h.fail) mark(cur, h.fail.stage, ln, 'info');
		} else if (inChangedBanner && /^@|^IT IS POSSIBLE|^Someone could|^It is also possible|^The fingerprint for|^SHA256:|^Please contact|^Add correct host key|^ {2}(remove with|ssh-keygen)/.test(t)) {
			mark(cur, 'hostkey', ln, 'info');
			ln.key = false;
		} else if (/^Killed by signal 1\./.test(body)) {
			ln.stage = 'session';
		} else {
			// 단계 문맥만 붙인다
			const at = stageOfDetail(body);
			if (at) ln.stage = at;
		}
		if (ln.level > 0) inChangedBanner = false;
	}

	if (command?.target) {
		hops[0].host ??= command.target;
		hops[0].user ??= command.user;
		hops[0].port ??= command.port;
	}
	// 단계 상태 확정
	for (const h of hops) finalize(h, marks[h.index]);
	// 맨 앞(점프 호스트 없는 쪽)부터: 점프 호스트 hop 들은 index 가 큰 쪽이 먼저
	const order = [...hops].sort((a, b) => b.index - a.index);
	let where: Analysis['where'];
	let outcome: Analysis['outcome'] = 'success';
	for (const h of order) {
		const f = h.stages.find((s) => s.status === 'fail');
		const s = h.stages.find((s) => s.status === 'stopped');
		if (f) { where = { hop: h.index, stage: f.id }; outcome = 'fail'; break; }
		if (s) { where = { hop: h.index, stage: s.id }; outcome = 'stopped'; break; }
	}
	if (!where && hops[0].stages.some((s) => s.status === 'unreached' && s.id !== 'session')) outcome = 'stopped';
	const { forwards, usage } = parseForwards(lines, command);
	if (usage) ((outcome = 'fail'), (where = undefined));
	// 터널을 못 열어 ssh 가 끝났으면(ExitOnForwardFailure·Error:) 세션 단계 실패
	const fatal = forwards.find((f) => f.fatal);
	if (fatal && !hops[0].fail && outcome !== 'fail') {
		const s = hops[0].stages[ORDER.session];
		s.status = 'fail';
		s.summary = `-${fatal.kind} ${fatal.port} 를 열지 못해 종료`;
		if (fatal.failLine) s.lines.push(fatal.failLine);
		outcome = 'fail';
		where = { hop: 0, stage: 'session' };
	}
	const a: Analysis = { lines, hops, clientVersion, verbose, command, findings: [], forwards, usage, outcome, where };
	a.findings = diagnose(a);
	return a;
}

/** 터널(-L·-R·-D) 줄 읽기: 열기(bind·remote forward 응답)와 연결마다 결과. 명령에 있는 포워딩은 -v 가 없어도 자리를 만든다 */
function parseForwards(lines: Line[], cmd?: Cmd): { forwards: Fwd[]; usage?: Analysis['usage'] } {
	const fw: Fwd[] = [];
	let usage: Analysis['usage'];
	const mk = (kind: Fwd['kind'], listen: string, port: string, dest: string | undefined, line: number, seen: boolean): Fwd => ({ kind, listen, port, dest, line, tried: [], bindErrors: [], status: 'unknown', uses: [], seen });
	for (const c of cmd?.forwards ?? []) {
		const f = parseForward(c.kind, c.spec);
		if (f) fw.push(mk(c.kind, f.bind || 'LOCALHOST', f.port, f.kind === 'D' || !f.host ? undefined : f.hostPort ? `${f.host}:${f.hostPort}` : f.host, cmd!.line, false));
	}
	const exitOnFail = /^yes$/i.test(cmd?.options.exitonforwardfailure ?? '');
	const find = (kinds: Fwd['kind'][], port: string) => fw.find((f) => kinds.includes(f.kind) && f.port === port && f.status !== 'fail') ?? fw.find((f) => kinds.includes(f.kind) && f.port === port);
	const chan = new Map<number, FwdUse>();
	let pendingL: FwdUse | null = null;
	let pendingR: FwdUse | null = null;
	let connErr: string | undefined;
	let serverReason: string | undefined;
	const local = (kind: Fwd['kind'], listen: string, port: string, dest: string | undefined, n: number) => {
		const f = fw.find((x) => !x.seen && x.kind === kind && x.port === port);
		if (f) Object.assign(f, { seen: true, line: n, listen, dest: dest ?? f.dest });
		else fw.push(mk(kind, listen, port, dest, n, true));
	};
	for (const ln of lines) {
		const b = ln.text.replace(/^debug\d: /, '').trim();
		let m: RegExpExecArray | null;
		if (/^Cannot fork into background without a command to execute\./.test(b)) usage = { message: b, line: ln.n };
		else if ((m = /^Local connections to (.+):(\d+) forwarded to remote address (.+):(\d+)$/.exec(b))) {
			const dyn = m[3] === 'socks' && m[4] === '0';
			local(dyn ? 'D' : 'L', m[1], m[2], dyn ? undefined : `${m[3]}:${m[4]}`, ln.n);
		} else if ((m = /^Remote connections from (.+):(\d+) forwarded to local address (.+):(\d+)$/.exec(b))) {
			const dyn = m[3] === 'socks' && m[4] === '0';
			local('R', m[1], m[2], dyn ? undefined : `${m[3]}:${m[4]}`, ln.n);
		} else if ((m = /^Local forwarding listening on (\S+) port (\d+)\.$/.exec(b))) find(['L', 'D'], m[2])?.tried.push(m[1]);
		else if ((m = /^bind \[(.+)\]:(\d+): (.+)$/.exec(b)) || (m = /^bind ([^\s[\]]+):(\d+): (.+)$/.exec(b))) {
			let f = find(['L', 'D'], m[2]);
			if (!f) fw.push((f = mk('L', 'LOCALHOST', m[2], undefined, ln.n, true)));
			f.bindErrors.push({ addr: m[1], reason: m[3], line: ln.n });
		} else if (/^Could not request local forwarding\.$/.test(b) || /^Privileged ports can only be forwarded by root\.$/.test(b)) {
			const f = [...fw].reverse().find((x) => x.kind !== 'R' && x.bindErrors.length && x.status !== 'fail') ?? fw.find((x) => x.kind !== 'R' && x.status !== 'fail');
			if (f) {
				f.status = 'fail';
				f.failLine = ln.n;
				f.fatal = exitOnFail;
			}
		} else if ((m = /^Remote: (Server has disabled port forwarding\.|port forwarding refused\.?|Port forwarding disabled\.?)/.exec(b))) serverReason = m[1];
		else if ((m = /^remote forward (success|failure) for: listen (?:(\S+):)?(\d+), connect (\S+)$/.exec(b))) {
			let f = find(['R'], m[3]);
			if (!f) fw.push((f = mk('R', m[2] ?? 'LOCALHOST', m[3], m[4], ln.n, true)));
			if (m[1] === 'success') f.status = 'ok';
			else ((f.status = 'fail'), (f.failLine = ln.n), (f.serverReason = serverReason));
			serverReason = undefined;
		} else if ((m = /^(Warning|Error): remote port forwarding failed for listen port (\d+)/.exec(b))) {
			let f = find(['R'], m[2]);
			if (!f) fw.push((f = mk('R', 'LOCALHOST', m[2], undefined, ln.n, true)));
			f.status = 'fail';
			f.failLine = ln.n;
			f.fatal = m[1] === 'Error';
			if (serverReason) ((f.serverReason ??= serverReason), (serverReason = undefined));
		} else if ((m = /^Allocated port (\d+) for remote forward to (.+)$/.exec(b))) {
			const f = find(['R'], '0');
			if (f) ((f.status = 'ok'), (f.port = `0 → ${m[1]}`));
		} else if ((m = /^Connection to port (\d+) forwarding to (\S+) port (\d+) requested\.$/.exec(b))) {
			const f = find(['L', 'D'], m[1]);
			pendingL = { line: ln.n, ok: true, dest: m[2] === 'socks' ? undefined : `${m[2]}:${m[3]}` };
			f?.uses.push(pendingL);
		} else if ((m = /^channel (\d+): new (?:direct-tcpip|dynamic-tcpip) /.exec(b))) {
			if (pendingL) chan.set(Number(m[1]), pendingL);
			pendingL = null;
		} else if ((m = /^channel (\d+): dynamic request: socks\d host (\S+) port (\d+)/.exec(b))) {
			const u = chan.get(Number(m[1]));
			if (u) u.dest = `${m[2]}:${m[3]}`;
		} else if ((m = /^channel (\d+): open failed: (.+)$/.exec(b))) {
			let u = chan.get(Number(m[1]));
			// -v 없이 본 로그: 명령의 -L·-D 로 본다
			if (!u && ln.level === 0) {
				const f = fw.find((x) => x.kind !== 'R');
				if (f) f.uses.push((u = { line: ln.n, ok: true, dest: f.dest }));
			}
			if (u) Object.assign(u, { ok: false, reason: m[2], line: ln.n });
		} else if ((m = /^channel (\d+): free: direct-tcpip: listening port \d+ for (\S+) port (\d+)/.exec(b))) {
			const u = chan.get(Number(m[1]));
			if (u && !u.dest) u.dest = `${m[2]}:${m[3]}`;
		} else if ((m = /^client_request_forwarded_tcpip: listen (\S+) port (\d+), originator (\S+) port/.exec(b))) {
			const f = find(['R'], m[2]);
			pendingR = { line: ln.n, ok: true, from: m[3], dest: f?.dest };
			f?.uses.push(pendingR);
			connErr = undefined;
		} else if ((m = /^channel \d+: connection failed: (.+)$/.exec(b))) connErr = m[1];
		else if ((m = /^connect_to (\S+) port (\d+): failed\.$/.exec(b))) {
			if (!pendingR) {
				const f = fw.find((x) => x.kind === 'R');
				if (f) f.uses.push((pendingR = { line: ln.n, ok: true }));
			}
			if (pendingR) Object.assign(pendingR, { ok: false, reason: connErr ?? 'failed', line: ln.n, dest: `${m[1]}:${m[2]}` });
			pendingR = null;
		}
	}
	for (const f of fw) {
		if (f.kind === 'R' || f.status === 'fail') continue;
		const bad = new Set(f.bindErrors.map((e) => e.addr));
		const bound = f.tried.filter((a) => !bad.has(a));
		if (bound.length) f.status = f.bindErrors.length ? 'partial' : 'ok';
		else if (f.bindErrors.length) f.status = 'fail';
		else if (f.uses.length) f.status = 'ok';
	}
	return { forwards: fw, usage };
}

/** 줄에서 단계 문맥 (판정에 쓰지 않는 세부 줄) */
function stageOfDetail(b: string): StageId | undefined {
	if (/^(resolve_host|resolving|ssh_connect_direct|getaddrinfo)/.test(b)) return 'resolve';
	if (/^(set_sock_tos|connect_next|socket:|channel_clear_timeouts|ssh_connect)/.test(b)) return 'connect';
	if (/^(compat_banner|match: |Remote: Protocol|fd \d+ setting O_NONBLOCK)/.test(b)) return 'banner';
	if (/^(kex|SSH2_MSG_KEX|expecting SSH2_MSG_KEX|first_kex_follows|reserved|languages|compression|ssh_set_newkeys|rekey|order_hostkeyalgs|send packet: type (20|21|30|31)|receive packet: type (20|21|30|31)|SSH2_MSG_NEWKEYS|ssh_packet_send2_wrapped|ssh_packet_read_poll2|resetting (send|read) seqnr|Sending SSH2_MSG_EXT_INFO|SSH2_MSG_EXT_INFO|kex_ext_info|kex_input_ext_info)/.test(b)) return 'kex';
	if (/^(load_hostkeys|record_hostkey|hostkeys_find|check_host_key|checking without port|get_agent_identities|UpdateHostkeys|hostkeys_foreach|ssh_dns|verify_host_key|Found key)/.test(b)) return 'hostkey';
	if (/^(service_accept|send_pubkey_test|we sent a publickey|input_userauth|userauth_|sign_and_send_pubkey|authmethod_|preferred |remaining preferred|start over|pubkey_prepare|no (identity )?pubkey loaded|loaded pubkey|read_passphrase|Authenticator provider|ssh_get_authentication_socket|identity_sign|Remote: .*authorized_keys|send packet: type 5[0-9]|receive packet: type 5[0-9]|Next authentication|we did not send)/.test(b)) return 'auth';
	if (/^(channel|client_input|client_loop|pledge|Requesting|Sending (env|environment|command)|mux_client|exit|Exit status|Transferred|Bytes per second|ssh_session2|client_session2|fd \d+ clearing|tcpip|Remote: (Forwarding|Pty|X11|Agent|Port))/.test(b)) return 'session';
	return undefined;
}

function currentStage(ms: Mark[]): StageId {
	let at = 0;
	ms.forEach((m, i) => { if (m.started || m.ok) at = i; });
	return STAGES[at].id;
}

function finalize(h: Hop, ms: Mark[]) {
	const failAt = h.fail ? ORDER[h.fail.stage] : -1;
	let last = -1;
	ms.forEach((m, i) => { if (m.started || m.ok || m.fail) last = i; });
	if (failAt > last) last = failAt;
	// 세션이 열리고 정상 종료(Exit status·Transferred)까지 왔는가
	const finished = ms[6].ok;
	for (let i = 0; i < STAGES.length; i++) {
		const s = h.stages[i];
		const mk = ms[i];
		s.lines = [...new Set(mk.lines)].sort((a, b) => a - b);
		s.summary = mk.summary;
		if (failAt === i) s.status = 'fail';
		else if (failAt >= 0 && i > failAt) s.status = 'unreached';
		else if (failAt >= 0 && i < failAt) { s.status = 'ok'; if (!mk.ok && !mk.started) s.inferred = true; }
		else if (i < last) { s.status = 'ok'; if (!mk.ok && !mk.started) s.inferred = true; }
		else if (i === last) s.status = mk.ok && (i === 6 ? finished : true) ? 'ok' : 'stopped';
		else s.status = 'unreached';
	}
	// 마지막으로 통과한 단계 다음에서 로그가 끝나면 그 다음 단계를 '멈춤'으로
	if (failAt < 0 && last >= 0 && last < 6 && h.stages[last].status === 'ok') h.stages[last + 1].status = 'stopped';
	if (failAt < 0 && last < 0) h.stages[0].status = 'stopped';
	h.open = failAt < 0 && !finished;
	// 프록시로 연결한 hop: 이름 풀기·TCP 는 점프 호스트가 대신한다
	if (h.proxy) {
		const reached = h.stages.slice(2).some((s) => s.status !== 'unreached');
		for (const i of [0, 1]) {
			if (h.stages[i].status === 'fail') continue;
			h.stages[i].status = reached ? 'ok' : h.stages[i].status;
			h.stages[i].inferred = false;
			h.stages[i].summary = i === 0 ? '점프 호스트가 대신 처리' : h.viaJump ? '점프 호스트를 거쳐 연결' : '프록시 명령으로 연결';
		}
	}
	// 요약 보강
	const sv = (id: StageId) => h.stages[ORDER[id]];
	if (h.host && !sv('resolve').summary && sv('resolve').status === 'ok') sv('resolve').summary = h.ip && h.ip !== h.host ? `${h.host} → ${h.ip}` : h.host;
	if (h.fail) {
		const s = sv(h.fail.stage);
		s.summary = h.fail.reason;
	}
	if (sv('auth').status === 'ok' && !sv('auth').summary && h.authenticatedWith) sv('auth').summary = h.authenticatedWith;
	if (h.hostKey && sv('hostkey').status === 'ok') sv('hostkey').summary = `${h.hostKey.type} ${h.hostKey.fp}${h.hostKey.known === 'added' ? ' (처음 접속, 새로 등록)' : ''}`;
	if (h.exitStatus !== undefined && sv('session').status === 'ok') sv('session').summary = `${h.command ? `명령 ${h.command} → ` : ''}종료 코드 ${h.exitStatus}`;
}

const WEAK = /^(diffie-hellman-group1-sha1|diffie-hellman-group14-sha1|diffie-hellman-group-exchange-sha1|ssh-rsa|ssh-dss|3des-cbc|aes\d+-cbc|hmac-sha1|hmac-md5.*)$/;

/** 사실과 추정 원인을 나눈 진단 */
export function diagnose(a: Analysis): Finding[] {
	const out: Finding[] = [];
	if (a.usage) {
		const raw = a.command?.raw ?? 'ssh -f …';
		return [{ level: 'error', hop: 0, title: 'ssh 가 시작하지 않음: -f 에는 -N 이나 원격 명령이 필요', facts: [a.usage.message, '접속을 시도하기 전에 끝났습니다.'], causes: ['-f(인증 뒤 백그라운드로)는 원격 명령이 있거나 -N(명령 없이 터널만)일 때만 쓸 수 있습니다'], checks: [{ label: '터널만 뒤에서 띄우기', cmd: /\s-N\b/.test(raw) ? raw : raw.replace(/(^|\s)-f\b/, '$1-f -N') }], lines: [a.usage.line], tab: 'tunnel' }];
	}
	const name = (h: Hop) => (h.index === 0 ? '' : '점프 호스트 ') + (h.host ?? '서버');
	const L = (h: Hop) => (h.fail ? [h.fail.line] : []);
	const jumpFailed = a.hops.some((h) => h.index > 0 && h.stages.some((s) => s.status === 'fail' || s.status === 'stopped'));
	const cmd = a.command;
	const port = (h: Hop) => h.port ?? 22;

	for (const h of [...a.hops].sort((x, y) => y.index - x.index)) {
		const f = h.fail;
		const hn = name(h);
		const host = h.host ?? 'HOST';
		if (f) {
			const base = { level: 'error' as const, hop: h.index, stage: f.stage, lines: L(h) };
			switch (f.kind) {
				case 'dns':
					out.push({ ...base, title: `${hn}: 호스트 이름을 IP 로 바꾸지 못함`, facts: [`'${host}' 를 찾지 못했습니다: ${f.reason}`], causes: ['호스트 이름 오타', '사내 DNS 에만 있는 이름인데 VPN 에 연결하지 않았거나 DNS 설정이 다름', '다른 컴퓨터의 ~/.ssh/config 에만 있는 Host 별칭 (이 컴퓨터 설정에는 HostName 이 없음)', '/etc/hosts 에 적어 둔 항목이 빠짐'], checks: [{ label: 'DNS 조회', cmd: `dig +short ${host}` }, { label: '시스템 리졸버로 조회 (/etc/hosts 포함)', cmd: `getent hosts ${host}   # macOS: dscacheutil -q host -a name ${host}` }, { label: '적용되는 ssh 설정 보기', cmd: `ssh -G ${host} | grep -iE '^(hostname|port|user|proxyjump) '` }] });
					break;
				case 'refused':
					out.push({ ...base, title: `${hn}: 연결 거부 (Connection refused)`, facts: [`${h.ip ?? host}:${port(h)} 가 TCP 연결을 바로 거부했습니다. 서버(또는 중간 장비)까지는 닿았다는 뜻입니다.`], causes: [`그 포트(${port(h)})에서 sshd 가 듣고 있지 않음 (꺼짐·다른 포트 사용)`, '방화벽이 REJECT 로 막음', '포트 번호를 잘못 적음 (-p, ~/.ssh/config 의 Port)'], checks: [{ label: '포트가 열렸는지', cmd: `nc -vz ${host} ${port(h)}` }, { label: '서버에서 sshd 가 듣는 포트', cmd: 'sudo ss -tlnp | grep sshd' }, { label: '서버에서 sshd 상태', cmd: 'systemctl status ssh   # RHEL 계열: sshd' }] });
					break;
				case 'timeout':
				case 'unreachable':
				case 'connect-other':
					out.push({ ...base, title: `${hn}: TCP 연결 실패 (${f.reason})`, facts: [`${h.ip ?? host}:${port(h)} 로 연결을 시도했지만 ${f.kind === 'timeout' ? '응답 없이 시간이 지났습니다' : f.reason + ' 오류가 났습니다'}. SSH 단계(배너·인증)까지 가지 못했으므로 키·비밀번호 문제는 아닙니다.`], causes: f.kind === 'timeout' ? ['방화벽·보안 그룹이 패킷을 버림(DROP)', '서버가 꺼져 있거나 그 IP 를 쓰지 않음', '접속하는 쪽 네트워크(회사·카페)가 나가는 22번 포트를 막음', 'SSH 가 다른 포트에서 동작함', 'VPN·사설망 주소인데 그 망에 연결되어 있지 않음'] : ['그 주소로 가는 경로가 없음 (VPN 미연결, 사설 IP)', '로컬 네트워크 설정·방화벽'], checks: [{ label: '포트가 열렸는지 (5초 제한)', cmd: `nc -vz -w 5 ${h.ip ?? host} ${port(h)}` }, { label: '경로 확인', cmd: `traceroute -T -p ${port(h)} ${h.ip ?? host}   # macOS: traceroute -P tcp -p ${port(h)}` }, { label: '다른 네트워크(휴대폰 테더링)에서 같은 명령으로 비교', cmd: `ssh -o ConnectTimeout=10 -v ${cmd?.user ? cmd.user + '@' : ''}${host}` }] });
					break;
				case 'banner-penalty':
					out.push({ ...base, title: `${hn}: 서버가 이 주소를 잠시 막음 (Not allowed at this time)`, facts: ['TCP 연결은 됐지만 서버가 SSH 배너 대신 "Not allowed at this time" 을 보내고 끊었습니다.'], causes: ['OpenSSH 9.8+ sshd 의 PerSourcePenalties: 짧은 시간에 인증 실패·비정상 종료가 쌓인 주소를 몇 초~몇 분 막음', 'NAT 뒤에서 같은 공인 IP 를 쓰는 다른 사람·스크립트가 실패를 쌓음'], checks: [{ label: '잠시 뒤 다시 시도', cmd: `ssh -v ${host}` }, { label: '서버 로그 (막은 기록)', cmd: "sudo journalctl -u ssh -n 50 | grep -i penalt" }, { label: '서버 설정 확인 (PerSourcePenalties·PerSourcePenaltyExemptList)', cmd: 'sudo sshd -T | grep -i persource' }] });
					break;
				case 'banner-closed':
				case 'banner-reset':
					if (h.index === 0 && h.proxy && jumpFailed) {
						out.push({ ...base, level: 'warning', title: '목적지: 점프 호스트가 실패해서 연결이 닫힘', facts: [`목적지 ssh 는 프록시(점프 호스트)를 거쳐 배너를 기다렸지만 "${f.reason}" 으로 끝났습니다.`], causes: ['위 점프 호스트 단계의 실패가 원인입니다. 그쪽을 먼저 해결하세요.'], checks: [] });
						break;
					}
					out.push({ ...base, title: `${hn}: SSH 배너를 받기 전에 연결이 ${f.kind === 'banner-reset' ? '초기화됨' : '닫힘'}`, facts: [`TCP 연결은 됐지만 서버가 SSH 버전 문자열을 보내기 전에 끊었습니다 (${f.reason}).`], causes: ['fail2ban·DenyHosts·TCP wrapper(/etc/hosts.deny)·AllowUsers 가 아닌 접속 제한 등으로 이 주소가 차단됨', 'OpenSSH 9.8+ sshd 의 PerSourcePenalties (실패가 쌓인 주소 일시 차단)', 'sshd 의 MaxStartups 초과 (인증 전 접속이 너무 많음)', '그 포트에서 sshd 가 아닌 다른 서비스·로드밸런서가 받음', '서버 쪽 sshd 설정 오류로 자식 프로세스가 바로 종료'], checks: [{ label: '배너가 오는지 직접 보기', cmd: `nc ${h.ip ?? host} ${port(h)}   # SSH-2.0-... 이 보여야 정상` }, { label: '서버 로그', cmd: 'sudo journalctl -u ssh -n 50   # 또는 /var/log/auth.log, /var/log/secure' }, { label: 'fail2ban 차단 목록', cmd: 'sudo fail2ban-client status sshd' }] });
					break;
				case 'banner-invalid':
					out.push({ ...base, title: `${hn}: SSH 가 아닌 응답`, facts: [`서버가 보낸 첫 줄이 SSH 버전 문자열이 아닙니다 (${f.reason}).`], causes: ['그 포트에서 HTTP·TLS 등 다른 서비스가 동작함', '포트 번호를 잘못 적음'], checks: [{ label: '무엇이 응답하는지', cmd: `nc ${h.ip ?? host} ${port(h)}` }] });
					break;
				case 'kex-nomatch': {
					const nm = h.noMatch!;
					const what: Record<string, [string, string]> = { 'key exchange method': ['KexAlgorithms', '키 교환 방식'], 'host key type': ['HostKeyAlgorithms', '호스트 키 형식'], cipher: ['Ciphers', '암호 방식'], 'MAC': ['MACs', 'MAC 방식'] };
					const [opt, ko] = what[nm.what] ?? ['', nm.what];
					const mine = h.proposals.client[nm.what === 'key exchange method' ? 'KEX algorithms' : nm.what === 'host key type' ? 'host key algorithms' : nm.what === 'cipher' ? 'ciphers ctos' : 'MACs ctos'];
					const weak = nm.theirOffer.filter((x) => WEAK.test(x));
					out.push({
						...base,
						title: `${hn}: 서로 맞는 ${ko}을 찾지 못함 (no matching ${nm.what})`,
						facts: [`서버가 제시한 ${ko}: ${nm.theirOffer.join(', ')}`, ...(mine ? [`클라이언트가 제시한 ${ko}: ${mine.join(', ')}`] : ['클라이언트 쪽 목록은 -vv 이상에서 보입니다.'])],
						causes: weak.length
							? [`서버가 오래되어 지금 클라이언트가 기본으로 끈 방식(${weak.join(', ')})만 지원함`, '서버를 올리거나 sshd 설정에 최신 알고리즘을 추가하는 것이 근본 해결']
							: ['클라이언트 설정(~/.ssh/config, -o)에서 알고리즘 목록을 좁혀 둠', '서버 sshd_config 에서 목록을 좁혀 둠', '한쪽이 매우 오래되었거나 FIPS 등 정책으로 제한됨'],
						checks: [
							...(opt ? [{ label: `임시로 허용 (보안상 권하지 않음${weak.length ? ': ' + weak.join(', ') + ' 은 취약' : ''})`, cmd: `ssh -o ${opt}=+${nm.theirOffer[0]} ${host}` }] : []),
							{ label: '클라이언트가 지원하는 목록', cmd: `ssh -Q ${opt === 'KexAlgorithms' ? 'kex' : opt === 'HostKeyAlgorithms' ? 'HostKeyAlgorithms' : opt === 'Ciphers' ? 'cipher' : 'mac'}` },
							{ label: '내 설정에서 좁혀 둔 곳', cmd: `ssh -G ${host} | grep -iE '^(kexalgorithms|hostkeyalgorithms|ciphers|macs) '` }
						],
						lines: [nm.line]
					});
					break;
				}
				case 'hostkey-changed':
					out.push({ ...base, title: `${hn}: 서버 호스트 키가 known_hosts 에 저장된 것과 다름`, facts: [`받은 키: ${h.hostKey ? `${h.hostKey.type} ${h.hostKey.fp}` : '(로그에 없음)'}`, ...(h.hostKey?.offending ? [`저장된 다른 키: ${h.hostKey.offending}`] : []), '보안상 ssh 가 접속을 멈췄습니다.'], causes: ['서버를 다시 설치했거나 호스트 키를 새로 만듦', '같은 IP·이름을 다른 서버가 이어받음 (클라우드 인스턴스 교체, DHCP)', '로드밸런서 뒤 여러 서버가 서로 다른 호스트 키를 씀', '중간자 공격 (드물지만 가능성 배제 불가: 서버 관리자에게 지문을 확인하기 전에는 키를 지우지 마세요)'], checks: [{ label: '서버에서 실제 지문 확인 (관리자·콘솔에서)', cmd: 'for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f"; done' }, { label: '확인한 뒤 옛 키 지우기', cmd: `ssh-keygen -R ${h.port && h.port !== 22 ? `'[${host}]:${h.port}'` : host}` }] });
					break;
				case 'hostkey-unknown':
				case 'hostkey-failed':
					out.push({ ...base, title: `${hn}: 호스트 키를 확인하지 못해 멈춤`, facts: [f.kind === 'hostkey-unknown' ? `known_hosts 에 ${host} 의 키가 없고 엄격한 확인(StrictHostKeyChecking=yes)이 켜져 있습니다.` : '호스트 키 확인에 실패했습니다.', ...(h.hostKey ? [`서버가 보낸 키: ${h.hostKey.type} ${h.hostKey.fp}`] : [])], causes: ['처음 접속하는 서버인데 BatchMode·StrictHostKeyChecking=yes 라서 물어보지 못함 (CI·스크립트에서 흔함)', 'known_hosts 파일 경로(UserKnownHostsFile)가 다르거나 비어 있음', '포트가 22가 아니면 known_hosts 에는 [host]:port 형식으로 저장됨'], checks: [{ label: '서버 키를 받아 지문을 대조한 뒤 등록', cmd: `ssh-keyscan ${h.port && h.port !== 22 ? `-p ${h.port} ` : ''}${host} | tee /tmp/hk && ssh-keygen -lf /tmp/hk` }, { label: '처음 한 번만 자동 등록 (바뀐 키는 여전히 거부)', cmd: `ssh -o StrictHostKeyChecking=accept-new ${host}` }] });
					break;
				case 'auth-denied':
				case 'auth-too-many':
					out.push(authFinding(h, a, base));
					break;
				case 'auth-disconnect':
					out.push({ ...base, title: `${hn}: 서버가 연결을 끊음`, facts: [`서버 메시지: ${f.reason}`], causes: ['서버 정책(AllowUsers·DenyUsers·Match 블록·LoginGraceTime) 또는 관리 도구가 끊음'], checks: [{ label: '서버 로그', cmd: 'sudo journalctl -u ssh -n 50' }] });
					break;
				case 'open-failed':
				case 'forward-failed': {
					const prohibited = /administratively prohibited/.test(f.reason) || h.stages[6].lines.some((n) => /administratively prohibited/.test(a.lines[n - 1].text));
					const connectFail = /connect failed: (.+)/.exec(f.reason);
					out.push({
						...base,
						title: h.index > 0 ? `${hn}: 목적지로 가는 포워딩 채널을 열지 못함` : `${hn}: 채널을 열지 못함`,
						facts: [`서버 응답: ${f.reason}`, ...(h.forwardTo ? [`요청한 포워딩: ${h.forwardTo}`] : [])],
						causes: prohibited
							? ['점프 호스트 sshd 에서 TCP 포워딩이 꺼짐 (AllowTcpForwarding no — Alpine 등 일부 배포판 기본값)', 'PermitOpen 으로 갈 수 있는 목적지가 제한됨', 'authorized_keys 의 restrict·no-port-forwarding·permitopen 옵션']
							: connectFail
								? [`점프 호스트에서 목적지로 연결하지 못함 (${connectFail[1]}): 점프 호스트 기준의 이름·IP·포트·방화벽 확인`]
								: ['서버 정책으로 채널이 거부됨'],
						checks: prohibited ? [{ label: '점프 호스트에서 설정 확인', cmd: "sudo sshd -T | grep -iE 'allowtcpforwarding|permitopen|disableforwarding'" }] : [{ label: '점프 호스트에서 목적지로 직접 연결해 보기', cmd: `nc -vz ${h.forwardTo ?? 'TARGET'} 22` }],
						...(prohibited ? { tab: 'sshd' as const } : {})
					});
					break;
				}
				case 'dropped':
				case 'server-timeout':
				case 'remote-closed':
					out.push({ ...base, level: h.stages[6].status === 'fail' ? 'warning' : 'error', title: `${hn}: 연결이 도중에 끊김`, facts: [f.reason], causes: ['방화벽·NAT·로드밸런서의 유휴 연결 시간 제한', '네트워크 변경(와이파이 전환, VPN 재연결, 절전)', '서버 재시작 또는 ClientAliveInterval 로 서버가 끊음'], checks: [{ label: '살아 있음 확인 패킷 보내기', cmd: `ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=3 ${host}` }] });
					break;
			}
		} else if (h.stages.some((s) => s.status === 'stopped')) {
			const s = h.stages.find((s) => s.status === 'stopped')!;
			const lastLine = a.lines.filter((l) => l.hop === h.index && l.text.trim()).at(-1);
			const base = { level: 'warning' as const, hop: h.index, stage: s.id, lines: lastLine ? [lastLine.n] : [] };
			if (s.id === 'connect' || s.id === 'resolve')
				out.push({ ...base, title: `${hn}: TCP 연결 응답을 기다리던 중 로그가 끝남`, facts: [`"${h.ip ?? host}:${port(h)} 로 연결 중" 다음에 "Connection established" 가 없습니다. TCP 연결이 이루어지지 않은 상태라 SSH 키·인증 문제는 아닙니다.`, 'ssh 가 아직 기다리는 중에 복사했다면, 끝날 때까지 두면 Connection timed out 이 나옵니다.'], causes: ['방화벽·보안 그룹이 패킷을 버림(DROP): 거부(REJECT)였다면 바로 Connection refused 가 나옴', 'SSH 가 22번이 아닌 다른 포트에서 동작함 (VPN 장비 등은 SSH 를 열지 않기도 함)', '접속하는 쪽 네트워크가 나가는 22번 포트를 막음', '서버가 꺼져 있거나 그 IP 로 가는 경로가 없음'], checks: [{ label: '포트가 열렸는지 (5초 제한). 다른 네트워크(휴대폰 테더링)에서도 비교', cmd: `nc -vz -w 5 ${h.ip ?? host} ${port(h)}` }, { label: '무한 대기 대신 10초 뒤 끝내기', cmd: `ssh -o ConnectTimeout=10 -vvv ${cmd?.user ? cmd.user + '@' : ''}${host}` }] });
			else if (s.id === 'banner')
				out.push({ ...base, title: `${hn}: TCP 는 연결됐지만 SSH 배너를 기다리던 중 로그가 끝남`, facts: ['연결은 됐는데 서버가 SSH-2.0-… 을 보내지 않고 있습니다.'], causes: ['sshd 가 바쁘거나 멈춤 (MaxStartups, 부하)', '서버 sshd 의 UseDNS 역방향 조회 지연', '중간 장비(로드밸런서·프록시)가 연결만 받고 넘기지 않음', '점프 호스트를 거친다면 점프 호스트 쪽이 아직 진행 중'], checks: [{ label: '배너가 오는지 직접 보기', cmd: `nc ${h.ip ?? host} ${port(h)}` }] });
			else if (s.id === 'auth' && a.verbose === 0)
				out.push({ ...base, title: `${hn}: 인증 단계에서 로그가 끝남`, facts: ['결과 줄이 없습니다.'], causes: ['비밀번호·키 암호 입력을 기다리는 중', '2단계 인증(keyboard-interactive) 응답 대기'], checks: [] });
			else if (s.id === 'session' && h.index === 0)
				out.push({ ...base, level: 'info', title: a.forwards.length ? `${hn}: 터널이 열린 채 로그가 끝남` : `${hn}: 세션이 열린 뒤 로그가 끝남`, facts: [a.forwards.length ? '인증까지 마쳤고 터널(-L·-R·-D)을 연 채 로그가 끝났습니다. -N 터널은 끝낼 때까지 떠 있으므로 정상입니다.' : '인증까지 마쳤고 세션 진행 중에 로그가 끝났습니다. 접속 자체는 된 것입니다.'], causes: [], checks: [] });
			else
				out.push({ ...base, title: `${hn}: ${STAGES[ORDER[s.id]].label} 단계에서 로그가 끝남`, facts: ['결과 줄이 없습니다. ssh 가 아직 기다리는 중에 복사했을 수 있습니다.'], causes: [s.id === 'kex' || s.id === 'hostkey' ? '서버 응답 지연·패킷 손실 (MTU 문제로 큰 패킷이 사라지면 키 교환에서 멈추기도 함)' : '서버 응답 대기'], checks: s.id === 'kex' ? [{ label: 'MTU 문제인지 확인 (작은 암호·MAC 으로)', cmd: `ssh -o Ciphers=aes128-ctr -o MACs=hmac-sha2-256 -o KexAlgorithms=curve25519-sha256 ${host}` }] : [] });
		}
	}

	// 성공
	const tgt = a.hops[0];
	if (a.outcome === 'success' && tgt.stages[6].status === 'ok') {
		out.unshift({ level: 'success', hop: 0, stage: 'session', title: `접속 성공${tgt.authenticatedWith ? ` (${tgt.authenticatedWith} 인증)` : ''}`, facts: [`${tgt.user ? tgt.user + '@' : ''}${tgt.host ?? ''}${a.hops.length > 1 ? ` (점프 호스트 ${a.hops.length - 1}개 경유)` : ''}`, ...(tgt.exitStatus !== undefined ? [`원격 명령 종료 코드 ${tgt.exitStatus}`] : [])], causes: [], checks: [], lines: tgt.stages[5].lines.slice(-1) });
		if (tgt.exitStatus) out.push({ level: 'info', hop: 0, stage: 'session', title: `원격 명령이 0 이 아닌 코드(${tgt.exitStatus})로 끝남`, facts: ['SSH 접속은 정상이고, 실행한 명령 자체가 실패를 돌려줬습니다.'], causes: [], checks: [], lines: tgt.stages[6].lines.slice(-1) });
	}

	// 부가 경고: 약한 알고리즘, 권한, 점프 호스트 -i
	for (const h of a.hops) {
		const weak = [h.kex?.algorithm, h.kex?.hostKeyAlgorithm, h.kex?.cipherCtoS, h.kex?.macCtoS !== '<implicit>' ? h.kex?.macCtoS : undefined].filter((x): x is string => !!x && WEAK.test(x));
		if (weak.length) out.push({ level: 'warning', hop: h.index, stage: 'kex', title: `${name(h)}: 오래된 알고리즘으로 협상됨 (${weak.join(', ')})`, facts: [`협상 결과에 SHA-1·CBC 등 권하지 않는 방식이 들어 있습니다.`], causes: ['서버(또는 클라이언트)가 오래됨'], checks: [], lines: h.stages[3].lines.slice(0, 1) });
		if (h.authenticatedWith === 'publickey' && h.keys.some((k) => k.result === 'accepted' && /^RSA$/.test(k.type ?? '')) && a.lines.some((l) => l.hop === h.index && /signing using ssh-rsa /.test(l.text))) out.push({ level: 'warning', hop: h.index, stage: 'auth', title: `${name(h)}: RSA 키를 SHA-1(ssh-rsa) 서명으로 인증함`, facts: ['서버가 rsa-sha2-256/512 를 지원하지 않아 SHA-1 서명을 썼습니다. OpenSSH 8.8+ 클라이언트에서는 기본으로 거부됩니다.'], causes: ['서버가 오래됨 (OpenSSH 7.2 미만 등)'], checks: [{ label: '대신 Ed25519 키 쓰기', cmd: 'ssh-keygen -t ed25519' }], lines: [] });
	}
	out.push(...forwardFindings(a));
	return out;
}

/** 터널(-L·-R·-D) 진단: 포트 열기 실패, 일부 주소만 열림, 서버 거부, 연결마다 목적지 실패 */
export function forwardFindings(a: Analysis): Finding[] {
	const out: Finding[] = [];
	const h0 = a.hops[0];
	const host = h0.host ?? '서버';
	const user = h0.user ?? a.command?.user ?? '$USER';
	const text = (n?: number) => (n ? a.lines[n - 1]?.text.replace(/^debug\d: /, '').trim() : undefined);
	// sshd 가 debug 로 알려 주는 authorized_keys 키 옵션: port-forwarding 이 있으면 키 옵션 때문은 아님
	const keyLine = a.lines.find((l) => /Remote: .*authorized_keys:\d+: key options: /.test(l.text));
	const keyAllows = keyLine ? /\bport-forwarding\b/.test(keyLine.text) : undefined;
	const exitOnFail = /^yes$/i.test(a.command?.options.exitonforwardfailure ?? '');
	const sshdCheck = (what: string) => ({ label: `${host} 에서 이 계정에 적용되는 sshd 설정`, cmd: `sudo sshd -T -C user=${user},host=$(hostname),addr=내_IP | grep -Ei '${what}'` });
	const hp = (d?: string) => {
		const m = /^(.*):(\d+)$/.exec(d ?? '');
		return m ? { host: m[1], port: m[2] } : { host: d ?? 'HOST', port: 'PORT' };
	};
	const name = (f: Fwd) => (f.kind === 'D' ? `-D ${f.port}` : `-${f.kind} ${f.port}${f.dest ? ` → ${f.dest}` : ''}`);
	const base = { hop: 0, stage: 'session' as const };
	for (const f of a.forwards) {
		if (f.kind !== 'R' && (f.status === 'fail' || f.status === 'partial')) {
			const reason = f.bindErrors[0]?.reason ?? text(f.failLine) ?? '';
			const inUse = /in use/i.test(reason);
			const perm = /Permission denied|Privileged ports/i.test(reason);
			const noAddr = /Cannot assign requested address/i.test(reason);
			const lines = [...f.bindErrors.map((e) => e.line), ...(f.failLine ? [f.failLine] : [])];
			const facts = [...f.bindErrors.map((e) => `bind [${e.addr}]:${f.port}: ${e.reason}`)];
			if (f.status === 'partial') {
				const bad = new Set(f.bindErrors.map((e) => e.addr));
				const bound = f.tried.filter((x) => !bad.has(x));
				facts.push(`${bound.join('·')} 에서는 열렸습니다. ssh 는 한 주소라도 열리면 포워딩 성공으로 보고 계속 돕니다${exitOnFail ? ' (ExitOnForwardFailure=yes 여도 끝나지 않음)' : ''}.`);
				out.push({ level: 'warning', ...base, title: `${name(f)}: ${[...bad].join('·')} 주소는 ${inUse ? '이미 사용 중이라' : '열지 못해'} ${bound.join('·')} 에서만 열림`, facts, causes: [`${[...bad].join('·')}:${f.port} 를 다른 프로그램이 쓰고 있습니다. 그 주소로 접속하면(127.0.0.1, 대부분의 localhost) 터널이 아니라 그 프로그램으로 갑니다`, '앞서 띄운 ssh -f 터널이 아직 떠 있음'], checks: [{ label: '그 포트를 쓰는 프로그램', cmd: `lsof -nP -iTCP:${f.port} -sTCP:LISTEN   # 리눅스: sudo ss -ltnp 'sport = :${f.port}'` }, { label: '떠 있는 ssh 터널', cmd: "pgrep -af 'ssh.*-[LD]'" }], lines, tab: 'tunnel' });
				continue;
			}
			if (f.failLine) facts.push(text(f.failLine)!);
			facts.push(f.fatal ? 'ExitOnForwardFailure=yes 라 ssh 가 끝났습니다.' : 'ssh 는 접속을 유지하지만 이 터널은 없습니다 (ExitOnForwardFailure=yes 면 바로 끝나 알아채기 쉬움).');
			out.push({
				level: 'error',
				...base,
				title: inUse ? `${name(f)}: 내 PC 의 ${f.port}번을 열지 못함 (이미 사용 중)` : perm ? `${name(f)}: 내 PC 의 ${f.port}번을 열 권한이 없음` : noAddr ? `${name(f)}: 받을 주소 ${f.listen} 가 이 PC 에 없음` : `${name(f)}: 내 PC 에서 포트를 열지 못함${reason ? ` (${reason})` : ''}`,
				facts,
				causes: inUse
					? ['다른 프로그램(로컬 DB·개발 서버 등)이 이 포트를 씀', '앞서 띄운 ssh -f 터널이나 다른 ssh 세션이 같은 포트를 이미 열어 둠']
					: perm
						? ['1024 미만 포트는 root 만 열 수 있음 (리눅스. 10000 이상 번호를 쓰세요)']
						: noAddr
							? ['-L 의 받을 주소(bind)가 이 PC 의 네트워크 주소가 아님 (다른 PC 의 IP 를 적음)']
							: [],
				checks: inUse
					? [{ label: '그 포트를 쓰는 프로그램', cmd: `lsof -nP -iTCP:${f.port} -sTCP:LISTEN   # 리눅스: sudo ss -ltnp 'sport = :${f.port}'` }, { label: '떠 있는 ssh 터널', cmd: "pgrep -af 'ssh.*-[LD]'" }]
					: perm
						? [{ label: '1024 이상 포트로', cmd: `ssh -N -${f.kind} 1${f.port.padStart(4, '0')}${f.dest ? ':' + f.dest : ''} ${user}@${host}` }]
						: [],
				lines,
				tab: 'tunnel'
			});
		}
		if (f.kind === 'R' && f.status === 'fail') {
			const disabled = /disabled/i.test(f.serverReason ?? '');
			const refused = /refused/i.test(f.serverReason ?? '');
			const port = f.port.replace(/ .*/, '');
			out.push({
				level: 'error',
				...base,
				title: `-R ${port}: ${host} 에서 포트를 열지 못함`,
				facts: [...(f.serverReason ? [`서버 응답: ${f.serverReason}`] : ['서버가 이유를 알려 주지 않았습니다 (거부 이유가 있으면 -v 출력에 "Remote: …" 로 나옴).']), ...(f.failLine ? [text(f.failLine)!] : []), f.fatal ? 'Error: 라 ssh 가 끝났습니다 (ExitOnForwardFailure=yes).' : 'ssh 는 Warning 만 내고 접속을 유지합니다. 이 터널은 없습니다.'],
				causes: disabled
					? [`${host} 의 sshd 가 원격 포워딩을 끔: AllowTcpForwarding no 또는 local (Alpine 기본 no), DisableForwarding yes`]
					: refused
						? [`PermitListen 에 ${port}번이 없음`, ...(keyAllows === false ? ['authorized_keys 의 restrict·no-port-forwarding'] : []), '1024 미만 포트를 root 가 아닌 계정으로 요청']
						: [`${host} 에서 ${port}번을 이미 다른 프로그램이 씀. 끊긴 이전 ssh 의 -R 이 서버에 남아 있는 경우가 흔함 (그 sshd 프로세스가 끝나야 풀림)`, '1024 미만 포트를 root 가 아닌 계정으로 요청', 'PermitListen 으로 열 수 있는 포트가 제한됨'],
				checks: [{ label: `${host} 에서 그 포트를 쓰는 프로그램`, cmd: `sudo ss -ltnp 'sport = :${port}'` }, sshdCheck('allowtcpforwarding|permitlisten|gatewayports|disableforwarding')],
				lines: f.failLine ? [f.failLine] : [],
				tab: 'sshd'
			});
		}
		const bad = f.uses.filter((u) => !u.ok);
		if (!bad.length) continue;
		const r = bad[0].reason ?? '';
		const dest = bad[0].dest ?? f.dest;
		const d = hp(dest);
		const counts = `${bad.length}건${f.uses.length > bad.length ? ` (성공 ${f.uses.length - bad.length}건)` : ''}`;
		const lines = bad.map((u) => u.line);
		if (f.kind === 'R') {
			out.push({ level: 'error', ...base, title: `-R ${f.port}: 서버로 들어온 연결을 내 PC 의 ${dest ?? '목적지'} 로 잇지 못함 (${counts})`, facts: [`터널은 열렸고 ${host} 쪽에서 연결이 들어왔지만, 내 PC 가 ${dest ?? '목적지'} 에 접속하지 못했습니다 (${r}).`, '서버 쪽에서 접속한 프로그램은 연결이 바로 끊깁니다 (Connection reset 등).'], causes: ['내 PC 에서 그 서비스(개발 서버 등)가 떠 있지 않음', '포트 번호가 다름', 'localhost 가 ::1(IPv6)로 먼저 풀리는데 서비스는 127.0.0.1 에서만 받음: 이때는 ::1 실패 뒤 127.0.0.1 로 다시 시도하므로, 둘 다 실패했다면 서비스가 꺼진 것'], checks: [{ label: '내 PC 에서 직접 연결해 보기', cmd: `nc -vz ${d.host} ${d.port}` }], lines, tab: 'tunnel' });
			continue;
		}
		const prohibited = /administratively prohibited/.test(r);
		const dns = /connect failed: .*(resolve|not known|name resolution|nodename|No address)/i.test(r);
		const refusedC = /connect failed: Connection refused/i.test(r);
		const timeout = /timed out|No route to host|unreachable/i.test(r);
		const self = /^(localhost|127\.[\d.]+|::1)$/.test(d.host);
		out.push({
			level: 'error',
			...base,
			title: prohibited ? `${name(f)}: 서버가 포워딩을 거부 (administratively prohibited)` : dns ? `${name(f)}: ${host} 가 목적지 이름 ${d.host} 를 풀지 못함` : refusedC ? `${name(f)}: ${host} 가 ${dest} 에 접속했지만 거부됨` : timeout ? `${name(f)}: ${host} 에서 ${dest} 로 가지 못함` : `${name(f)}: 목적지 연결 실패 (${r})`,
			facts: [`터널은 열렸고(내 PC ${f.port}번) 그리로 들어온 연결 중 ${bad.length}건이 실패했습니다${f.uses.length > bad.length ? ` (성공 ${f.uses.length - bad.length}건)` : ''}. ssh 접속 자체는 정상입니다.`, `서버 응답: ${r}`, ...(prohibited && keyAllows !== undefined ? [keyAllows ? 'authorized_keys 의 이 키는 포워딩을 허용합니다 (sshd 가 알려 준 key options 에 port-forwarding 있음). 키 옵션 때문은 아닙니다.' : 'authorized_keys 의 이 키에 port-forwarding 이 없습니다 (restrict·no-port-forwarding).'] : [])],
			causes: prohibited
				? [...(keyAllows === false ? ['authorized_keys 의 restrict·no-port-forwarding 옵션'] : []), `${host} 의 sshd 가 TCP 포워딩을 끔: AllowTcpForwarding no 또는 remote (Alpine 기본 no), DisableForwarding yes`, ...(f.kind === 'L' ? [`PermitOpen 에 ${dest} 가 없음`] : ['PermitOpen 이 any 가 아님 (-D 는 목적지를 미리 알 수 없음)']), ...(keyAllows === undefined ? ['authorized_keys 의 restrict·no-port-forwarding·permitopen 옵션'] : [])]
				: dns
					? [`목적지 이름은 내 PC 가 아니라 ${host} 가 풉니다. 내 PC 의 /etc/hosts·VPN 에서만 풀리는 이름이면 서버에서는 안 풀림`, '이름 오타', `${host} 의 DNS 설정`]
					: refusedC
						? [`${dest} 에서 그 포트로 받는 프로그램이 없음 (서비스 꺼짐·포트 틀림)`, self ? `목적지 ${d.host} 는 내 PC 가 아니라 ${host} 자신입니다. 서비스가 다른 서버에 있으면 그 이름을 적으세요` : `서비스가 특정 주소(127.0.0.1·컨테이너 안)에서만 받아 ${host} 에서 닿지 않음`]
						: timeout
							? [`${host} 에서 ${d.host}:${d.port} 로 가는 방화벽·보안 그룹`, '목적지 서버가 꺼짐']
							: [],
			checks: prohibited ? [sshdCheck('allowtcpforwarding|permitopen|disableforwarding')] : dns ? [{ label: `${host} 에서 이름 풀어 보기`, cmd: `getent hosts ${d.host}` }] : [{ label: `${host} 에서 목적지로 직접 연결해 보기`, cmd: `nc -vz -w 5 ${d.host} ${d.port}` }],
			lines,
			tab: prohibited ? 'sshd' : 'tunnel'
		});
	}
	return out;
}

function authFinding(h: Hop, a: Analysis, base: { level: 'error'; hop: number; stage: StageId; lines: number[] }): Finding {
	const f = h.fail!;
	const host = h.host ?? 'HOST';
	const hn = (h.index === 0 ? '' : '점프 호스트 ') + host;
	const offered = h.keys.filter((k) => k.result === 'rejected' || k.result === 'accepted');
	const loadErr = h.keys.filter((k) => k.result === 'load-error');
	const skipped = h.keys.filter((k) => k.result === 'skipped');
	const methods = h.authMethods ?? [];
	const facts: string[] = [];
	const causes: string[] = [];
	const checks: Finding['checks'] = [];
	const user = h.user ?? a.command?.user;
	const batch = /^yes$/i.test(a.command?.options.batchmode ?? '') || a.lines.some((l) => l.hop === h.index && /read_passphrase: can't open \/dev\/tty/.test(l.text));
	facts.push(`서버가 허용하는 방법: ${methods.join(', ') || '(로그에 없음)'}`);
	if (user) facts.push(`로그인 계정: ${user}`);
	if (offered.length) facts.push(`서버에 보낸 공개 키 ${offered.length}개: ${offered.map((k) => `${k.path} (${k.type ?? '?'}${k.fp ? ' ' + k.fp : ''}) → ${k.result === 'accepted' ? '수락' : '거부'}`).join('; ')}`);
	else if (a.verbose > 0) facts.push('서버에 보낸 공개 키가 없습니다.');
	for (const k of loadErr) facts.push(`${k.path} 를 읽지 못함: ${k.note}${k.note === 'bad permissions' ? ' (개인 키 파일 권한이 너무 열려 있어 ssh 가 무시함)' : ''}`);
	for (const k of skipped) facts.push(`${k.path} 를 건너뜀: ${k.note}`);
	if (h.passwordRejected) facts.push(`비밀번호 거부 ${h.passwordRejected}번`);
	if (f.kind === 'auth-too-many') facts.push(`서버가 "${f.reason}" 로 끊었습니다 (MaxAuthTries 초과).`);
	if (a.verbose === 0) facts.push('-v 없이 실행한 출력이라 어떤 키를 보냈는지는 알 수 없습니다. ssh -vvv 로 다시 실행하면 더 정확히 볼 수 있습니다.');

	const jumpWithI = h.index > 0 && a.command?.jump && a.command.identities.length && !offered.some((k) => a.command!.identities.some((i) => k.path.endsWith(i.replace(/^~/, ''))));
	if (jumpWithI) causes.push('-J 는 -i·-o IdentityFile 을 점프 호스트에 넘기지 않습니다. 점프 호스트는 기본 키(~/.ssh/id_*)로 시도했습니다. ~/.ssh/config 에 점프 호스트용 Host 블록과 IdentityFile 을 두거나 ProxyCommand="ssh -i 키 -W %h:%p 점프호스트" 를 쓰세요.');
	if (f.kind === 'auth-too-many') causes.push('ssh-agent 에 키가 많아 맞는 키를 보내기 전에 시도 횟수(MaxAuthTries, 기본 6)를 넘김 → -o IdentitiesOnly=yes -i 맞는키');
	if (loadErr.some((k) => k.note === 'bad permissions')) causes.push('개인 키 파일 권한이 너무 열려 있음 → chmod 600 키파일');
	if (skipped.length) causes.push('서버가 RSA SHA-2 서명(rsa-sha2-256/512)을 지원하지 않는 오래된 서버라 OpenSSH 8.8+ 클라이언트가 RSA 키(SHA-1 서명)를 쓰지 않음 → Ed25519 키를 쓰거나 서버를 올리세요. 임시로 -o PubkeyAcceptedAlgorithms=+ssh-rsa');
	if (a.verbose > 0 && !offered.length && !loadErr.length && !skipped.length && methods.includes('publickey')) causes.push('보낼 공개 키가 없음: ~/.ssh/id_* 파일이 없거나 -i 경로가 틀림, ssh-agent 비어 있음');
	if (offered.length && !offered.some((k) => k.result === 'accepted'))
		causes.push(
			`서버 ${user ? user + ' 계정의 ' : ''}~/.ssh/authorized_keys 에 보낸 공개 키가 없음 (다른 계정에 넣었거나 줄바꿈·복사 오류)`,
			'서버 쪽 권한 문제(StrictModes): 홈·~/.ssh·authorized_keys 가 다른 사용자에게 쓰기 가능하면 sshd 가 무시함',
			'다른 계정으로 접속함 (user@ 를 빼먹어 로컬 사용자 이름으로 시도)',
			'sshd_config 의 AllowUsers·DenyUsers·AuthorizedKeysFile·PubkeyAcceptedAlgorithms 설정, SELinux 레이블(restorecon)'
		);
	if (!methods.includes('publickey') && methods.length) causes.push(`서버가 공개 키 인증을 허용하지 않음 (허용: ${methods.join(', ')})`);
	if (batch && methods.some((m) => m === 'password' || m === 'keyboard-interactive') && !h.passwordRejected) causes.push('BatchMode 이거나 터미널이 없어 비밀번호를 입력받지 못함');
	if (h.passwordRejected) causes.push('비밀번호가 틀림, 계정 잠김·만료');
	if (h.index > 0 && !jumpWithI && a.command?.jump) causes.push('점프 호스트 계정·키가 목적지와 다를 수 있음');

	if (offered.length) checks.push({ label: '보낸 키의 지문 (서버 authorized_keys 지문과 비교)', cmd: `ssh-keygen -lf ${offered[0].path}.pub` }, { label: '서버에서: 등록된 키 지문', cmd: `ssh-keygen -lf ~${user ?? ''}/.ssh/authorized_keys` });
	checks.push({ label: '서버에서: 권한 확인', cmd: `ls -ld ~${user ?? ''} ~${user ?? ''}/.ssh ~${user ?? ''}/.ssh/authorized_keys   # 홈·.ssh 는 go-w, authorized_keys 는 600` }, { label: '서버에서: 거부 이유 (가장 정확)', cmd: 'sudo journalctl -u ssh -n 30   # 또는 tail /var/log/auth.log, /var/log/secure' });
	if (!offered.length && a.verbose > 0) checks.push({ label: '쓸 키 지정', cmd: `ssh -i ~/.ssh/id_ed25519 -o IdentitiesOnly=yes ${user ? user + '@' : ''}${host}` });
	return { ...base, title: f.kind === 'auth-too-many' ? `${hn}: 인증 시도 횟수 초과 (Too many authentication failures)` : `${hn}: 인증 거부 (${f.reason})`, facts, causes, checks, lines: [...base.lines, ...offered.flatMap((k) => k.lines.slice(-1)), ...loadErr.flatMap((k) => k.lines.slice(-1))], tab: 'slog' };
}

// ---- 가리기: IP·호스트 이름·사용자·지문·홈 경로를 일관된 가짜 값으로 바꾼다 (같은 값은 같은 가짜로)
export function makeMasker(text: string): (s: string) => string {
	const { map, add } = labeler({ host: (n) => `host${n}.example`, ip: (n) => `192.0.2.${n}`, user: (n) => `user${n}`, fp: (n) => `SHA256:<지문${n}>` }, /^(localhost|127\.0\.0\.1|::1|UNKNOWN|root)$/);
	for (const m of text.matchAll(/\b(?:Connecting to|resolving "|Could not resolve hostname|connect to host|Authenticating to|Authenticated to|Host '|known for|Host key for|key for|channel_connect_stdio_fwd:?|lookup) ?\[?([A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9])/g)) if (!/^\d+(\.\d+){3}$/.test(m[1]) && /[A-Za-z]/.test(m[1])) add(m[1], 'host');
	// 알고리즘 이름(chacha20-poly1305@openssh.com 등)은 user@host 가 아니다
	for (const m of text.matchAll(/(?:^|[\s'"(])([A-Za-z0-9._-]+)@([A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9])/gm)) {
		if (/^(openssh\.com|libssh\.org|ssh\.com)$/i.test(m[2])) continue;
		add(m[1], 'user');
		if (/\./.test(m[2]) && /[A-Za-z]/.test(m[2])) add(m[2], 'host');
	}
	for (const m of text.matchAll(/ as '([^']+)'/g)) add(m[1], 'user');
	for (const m of text.matchAll(/\/(?:home|Users)\/([^/\s'"]+)/g)) add(m[1], 'user');
	for (const m of ipv4Like(text)) add(m[0], 'ip');
	for (const m of text.matchAll(/SHA256:[A-Za-z0-9+/]{43}/g)) add(m[0], 'fp');
	return replacer(map, { ...WORD, wordStartOnly: true });
}
