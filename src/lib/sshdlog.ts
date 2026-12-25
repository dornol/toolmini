// sshd 서버 로그(journalctl -u ssh, /var/log/auth.log, /var/log/secure, Alpine /var/log/messages, sshd -D -e 출력) → 접속마다 결과와 거부 이유.
// 클라이언트(ssh -vvv)는 "서버가 거부했다"까지만 알고, 왜 거부했는지(권한·AllowUsers·잠긴 계정·chroot 등)는 서버 로그에만 남는다.
// 줄을 "클라이언트 주소:포트"로 묶고, 주소가 없는 줄(PAM, Authentication refused 등)은 같은 PID 의 접속에 붙인다.
// OpenSSH 9.8+ 는 접속 처리를 sshd-session(10.0+ 는 인증 전 sshd-auth 도) 프로세스가 하므로 이름이 sshd 가 아닐 수 있다.
import { labeler, replacer, ipv4Like, WORD } from './masker';

export type LLine = { n: number; text: string; time?: string; host?: string; prog?: string; pid?: number; msg: string; ssh: boolean; conn?: number; noise?: boolean };

export type Code =
	| 'accepted'
	| 'invalid-user'
	| 'not-allowed'
	| 'root-refused'
	| 'bad-perm'
	| 'expired'
	| 'locked'
	| 'failed-password'
	| 'failed-pubkey'
	| 'failed-other'
	| 'max-tries'
	| 'negotiate'
	| 'banner'
	| 'closed-noauth'
	| 'closed-auth'
	| 'timeout'
	| 'maxstartups'
	| 'penalty'
	| 'chroot'
	| 'fwd-refused'
	| 'fwd-denied'
	| 'fatal';

export type Reason = { code: Code; line: number; detail?: string; user?: string };

export type Conn = {
	id: number;
	ip?: string;
	port?: string;
	user?: string;
	/** 서버에 없는 계정이거나 AllowUsers 등으로 처음부터 막힌 계정 (sshd 는 둘 다 "invalid user" 라 부름) */
	invalid?: boolean;
	method?: string;
	key?: string;
	result: 'ok' | 'fail' | 'probe' | 'dropped' | 'unknown';
	reasons: Reason[];
	lines: number[];
	time?: string;
	closed?: boolean;
};

export type ServerCode = 'bind-fail' | 'no-bind' | 'no-hostkey' | 'hostkey-load' | 'bad-option' | 'config-term' | 'listening' | 'terminating' | 'throttle' | 'privsep-dir' | 'unit-fail' | 'penalise';
export type ServerEvent = { code: ServerCode; line: number; detail?: string };

export type IpStat = { ip: string; conns: number; ok: number; fail: number; dropped: number; users: string[]; invalidUsers: string[]; first?: string; last?: string; attacker: boolean };

export type Finding = {
	level: 'error' | 'warning' | 'info' | 'success';
	title: string;
	facts: string[];
	causes: string[];
	checks: { label: string; cmd: string }[];
	lines: number[];
	/** 함께 보면 좋은 /ssh 의 다른 탭 */
	tab?: 'sshd' | 'log' | 'key';
	/** 화면에서 묶는 갈래 */
	group: Group;
};

export type Group = 'start' | 'access' | 'session' | 'attack' | 'ok';
export const GROUPS: { id: Group; label: string }[] = [
	{ id: 'start', label: '서버 시작' },
	{ id: 'access', label: '로그인 거부' },
	{ id: 'session', label: '로그인 뒤' },
	{ id: 'attack', label: '공격 · 차단' },
	{ id: 'ok', label: '정상 · 참고' }
];

export type Analysis = {
	lines: LLine[];
	format: 'iso' | 'syslog' | 'busybox' | 'raw' | 'mixed';
	hosts: string[];
	from?: string;
	to?: string;
	conns: Conn[];
	server: ServerEvent[];
	ips: IpStat[];
	/** sshd-session 이 보이면 OpenSSH 9.8+ (PerSourcePenalties 있음) */
	sessionProc: boolean;
	findings: Finding[];
};

const ISO = /^(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?)\s+(\S+)\s+(?:(\w+\.\w+)\s+)?([^\s:[]+)(?:\[(\d+)\])?:\s?(.*)$/;
const TRAD = /^([A-Z][a-z]{2}\s+\d{1,2}\s\d\d:\d\d:\d\d(?:\.\d+)?)\s+(\S+)\s+(?:(\w+\.\w+)\s+)?([^\s:[]+)(?:\[(\d+)\])?:\s?(.*)$/;
/** grep 결과의 "파일:" 머리 (auth.log.1:Dec 20 …) */
const GREP_FILE = /^[\w./-]+:(?=\d{4}-\d\d-\d\d[T ]|[A-Z][a-z]{2}\s+\d)/;
const SSH_PROG = /^(sshd|sshd-session|sshd-auth|unix_chkpwd)$/;
/** 머리 없는 줄(sshd -D -e, docker logs)도 sshd 메시지로 알아볼 수 있는 것 */
const KNOWN_HEAD = /^(?:(?:error|fatal|debug\d): )?(?:Accepted \S+ for|Failed \S+ for|Invalid user|User \S+ (?:from \S+ )?not allowed|Connection (?:closed|reset) by|Disconnected from|Received disconnect from|Unable to negotiate|banner exchange|ROOT LOGIN REFUSED|Authentication refused|maximum authentication attempts|Disconnecting|drop connection|Server listening on|Bind to port|Cannot bind any address|kex_exchange_identification|Timeout before authentication|refused (?:local|remote) port forward|Received request from|bad ownership or modes|Access denied for user|pam_unix\(sshd:)/;
// 줄 어디에든 있으면 되는 말: 위 정규식에 「.*(?:…)」 로 넣으면 긴 한 줄에서 몇 초 걸린다 (머리 묶음 없이 찾는다)
const KNOWN_ANYWHERE = /Bad configuration option|terminating, \d+ bad configuration options|no hostkeys available|Missing privilege separation directory/;
const knownMsg = (s: string) => KNOWN_HEAD.test(s) || KNOWN_ANYWHERE.test(s);
const IP = String.raw`(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){2,7}(?:%\w+)?)`;
const CONN_PATTERNS: RegExp[] = [
	new RegExp(String.raw`\bfrom ${IP} port (\d+)`),
	new RegExp(String.raw`\b(?:by|from)(?: (?:invalid|authenticating))? user \S+ ${IP} port (\d+)`),
	new RegExp(String.raw`^Connection (?:closed|reset) by ${IP} port (\d+)`),
	new RegExp(String.raw`^Unable to negotiate with ${IP} port (\d+)`),
	new RegExp(String.raw`^banner exchange: Connection from ${IP} port (\d+)`),
	new RegExp(String.raw`^drop connection #\d+ from \[${IP}\]:(\d+)`),
	new RegExp(String.raw`^ROOT LOGIN REFUSED FROM ${IP} port (\d+)`),
	new RegExp(String.raw`^(?:fatal: )?Timeout before authentication for ${IP} port (\d+)`),
	new RegExp(String.raw`^Received request from ${IP} port (\d+)`),
	new RegExp(String.raw`\bfor ${IP} port (\d+)`)
];
const NOISE = /^pam_systemd\(sshd:session\): Failed to (?:connect to system bus|create session)|^pam_env\(sshd:\w+\): Unable to open env file|^pam_unix\(sshd:auth\): (?:check pass; user unknown|authentication failure;)|^password check failed for user|^pam_lastlog|^pam_motd|^Postponed publickey|^Could not get shadow information for NOUSER/;

function connKey(msg: string): { ip: string; port: string } | undefined {
	if (/^(?:refused (?:local|remote) port forward|Server listening|Bind to port)/.test(msg)) return undefined;
	for (const re of CONN_PATTERNS) {
		const m = re.exec(msg);
		if (m) return { ip: m[1], port: m[2] };
	}
	return undefined;
}

export function parseLines(text: string): LLine[] {
	const out: LLine[] = [];
	text.replace(/\r/g, '')
		.split('\n')
		.forEach((raw, i) => {
			const t = raw.replace(GREP_FILE, '').trimEnd();
			const m = ISO.exec(t) ?? TRAD.exec(t);
			if (m) {
				const prog = m[4];
				const msg = m[6].replace(/#015$/, '');
				const unit = prog === 'systemd' && /\bsshd?(?:@[^.\s]*)?\.(?:service|socket)\b/.test(msg);
				out.push({ n: i + 1, text: raw, time: m[1], host: m[2], prog, pid: m[5] ? Number(m[5]) : undefined, msg, ssh: SSH_PROG.test(prog) || unit });
				return;
			}
			const b = t.replace(/^\s+/, '');
			out.push({ n: i + 1, text: raw, msg: b, ssh: knownMsg(b) });
		});
	return out;
}

export function isSshdLog(text: string): boolean {
	const ls = parseLines(text.slice(0, 200_000));
	const ssh = ls.filter((l) => l.ssh && (l.prog ? true : knownMsg(l.msg)));
	return ssh.length >= 1 && ssh.some((l) => l.prog || /\[preauth\]|from \S+ port \d+|Server listening on|Bad configuration option|no hostkeys available|bad configuration options|privilege separation/.test(l.msg));
}

const stripLevel = (m: string) => m.replace(/^(?:error|fatal|debug\d): /, '');

export function analyze(text: string): Analysis {
	const lines = parseLines(text);
	const ssh = lines.filter((l) => l.ssh);
	const conns: Conn[] = [];
	const server: ServerEvent[] = [];
	const byKey = new Map<string, Conn>();
	// 같은 PID 가 여러 접속 주소를 갖는 줄을 남기면 그 PID 는 리스너(sshd 본체)다
	const pidKeys = new Map<string, Set<string>>();
	const pidOf = (l: LLine) => (l.pid !== undefined ? `${l.host ?? ''}/${l.pid}` : undefined);
	for (const l of ssh) {
		const k = connKey(l.msg);
		const p = pidOf(l);
		if (k && p) {
			if (!pidKeys.has(p)) pidKeys.set(p, new Set());
			pidKeys.get(p)!.add(`${k.ip} ${k.port}`);
		}
	}
	const listener = new Set([...pidKeys].filter(([, s]) => s.size > 1).map(([p]) => p));
	// PID → 접속 (그 PID 의 줄 중 주소가 있는 줄에서)
	const pidConn = new Map<string, Conn>();
	const newConn = (ip?: string, port?: string, l?: LLine): Conn => {
		const c: Conn = { id: conns.length, ip, port, result: 'unknown', reasons: [], lines: [], time: l?.time };
		conns.push(c);
		return c;
	};
	const getConn = (l: LLine): Conn | undefined => {
		const k = connKey(l.msg);
		const p = pidOf(l);
		if (k) {
			const key = `${l.host ?? ''} ${k.ip} ${k.port}`;
			let c = byKey.get(key);
			if (!c) {
				// 주소 없이 먼저 만든 같은 PID 의 접속(PAM 줄 등)이 있으면 그 접속에 주소를 붙인다
				const pc = p && !listener.has(p) ? pidConn.get(p) : undefined;
				if (pc && !pc.ip) ((c = pc), (c.ip = k.ip), (c.port = k.port));
				else c = newConn(k.ip, k.port, l);
				byKey.set(key, c);
			}
			if (p && !listener.has(p)) pidConn.set(p, c);
			return c;
		}
		if (!p) {
			// 머리 없는 로그(sshd -D -e): 주소 없는 줄은 바로 뒤에 오는 같은 접속의 줄에 붙인다
			const next = ssh.find((x) => x.n > l.n && x.n <= l.n + 5 && connKey(x.msg));
			const nk = next ? connKey(next.msg)! : undefined;
			if (!nk) return undefined;
			const key = `${l.host ?? ''} ${nk.ip} ${nk.port}`;
			let c = byKey.get(key);
			if (!c) byKey.set(key, (c = newConn(nk.ip, nk.port, l)));
			return c;
		}
		if (!listener.has(p)) {
			let c = pidConn.get(p);
			if (!c) {
				// 접속 주소가 나오기 전의 줄: 같은 PID 의 뒤쪽 줄에서 주소를 찾는다
				const later = ssh.find((x) => x.n > l.n && pidOf(x) === p && connKey(x.msg));
				const lk = later ? connKey(later.msg)! : undefined;
				if (lk) {
					const key = `${l.host ?? ''} ${lk.ip} ${lk.port}`;
					c = byKey.get(key) ?? newConn(lk.ip, lk.port, l);
					byKey.set(key, c);
				} else {
					// 로그인 뒤 자식 프로세스(새 PID)의 줄: 아직 끝나지 않은 마지막 로그인 접속
					const open = [...conns].reverse().find((x) => x.result === 'ok' && !x.closed);
					c = open && /^(?:fatal: bad ownership|refused (?:local|remote) port forward|error: connect_to|Received request)/.test(l.msg) ? open : newConn(undefined, undefined, l);
				}
				pidConn.set(p, c);
			}
			return c;
		}
		return undefined;
	};
	const add = (c: Conn, r: Reason) => c.reasons.push(r);
	for (const l of ssh) {
		const msg = l.msg;
		const b = stripLevel(msg);
		let m: RegExpExecArray | null;
		// 서버 전체 사건 (접속과 무관)
		if ((m = /^Bind to port (\d+) on (\S+) failed: (.+?)\.?$/.exec(b))) server.push({ code: 'bind-fail', line: l.n, detail: `${m[2]}:${m[1]} ${m[3]}` });
		else if (/^Cannot bind any address\.?$/.test(b)) server.push({ code: 'no-bind', line: l.n });
		else if (/no hostkeys available/.test(b)) server.push({ code: 'no-hostkey', line: l.n });
		else if ((m = /^(?:Unable to load host key|Could not load host key):? (.+)$/.exec(b))) server.push({ code: 'hostkey-load', line: l.n, detail: m[1] });
		else if ((m = /^(.+?): line (\d+): Bad configuration option: (\S+)/.exec(b)) || (m = /^(.+?) line (\d+): (Directive '.+' is not allowed within a Match block|.*unsupported option.*|Deprecated option.*)$/i.exec(b))) server.push({ code: 'bad-option', line: l.n, detail: `${m[1]} ${m[2]}행: ${m[3]}` });
		else if ((m = /^(.+?): terminating, (\d+) bad configuration options/.exec(b))) server.push({ code: 'config-term', line: l.n, detail: m[1] });
		else if ((m = /^Server listening on (\S+) port (\d+)/.exec(b))) server.push({ code: 'listening', line: l.n, detail: `${m[1]}:${m[2]}` });
		else if (/^Received signal \d+; terminating/.test(b)) server.push({ code: 'terminating', line: l.n });
		else if (/MaxStartups throttling/.test(b)) server.push({ code: 'throttle', line: l.n, detail: b });
		else if ((m = /^Missing privilege separation directory: (\S+)/.exec(b))) server.push({ code: 'privsep-dir', line: l.n, detail: m[1] });
		else if ((m = /^srclimit_penalise: (\S+): activating \S+ penalty of (\d+) seconds for (.+)$/.exec(b))) server.push({ code: 'penalise', line: l.n, detail: `${m[1]} ${m[2]}초 (${m[3]})` });
		else if (l.prog === 'systemd') {
			if (/Failed (?:to start|with result)|Main process exited, code=exited, status=(?!0\/)|start request repeated too quickly/.test(b)) server.push({ code: 'unit-fail', line: l.n, detail: b });
			continue;
		} else {
			// unix_chkpwd 는 PAM 이 띄운 별도 프로세스: 바로 뒤의 Failed password 줄과 같은 내용
			if (l.prog === 'unix_chkpwd') {
				l.noise = true;
				continue;
			}
			const c = getConn(l);
			if (!c) continue;
			c.lines.push(l.n);
			l.conn = c.id;
			c.time ??= l.time;
			if (NOISE.test(b)) {
				l.noise = true;
				let u: RegExpExecArray | null;
				if ((u = /rhost=\S*\s+user=(\S+)/.exec(b))) c.user ??= u[1];
				continue;
			}
			if ((m = /^Accepted (\S+) for (\S+) from \S+ port \d+ \w+(?:: (\S+ \S+))?/.exec(b))) {
				Object.assign(c, { result: 'ok', method: m[1], user: m[2], key: m[3] });
				add(c, { code: 'accepted', line: l.n, detail: m[1], user: m[2] });
			} else if ((m = /^Invalid user (.*?) from \S+ port \d+/.exec(b))) {
				Object.assign(c, { user: m[1], invalid: true });
				add(c, { code: 'invalid-user', line: l.n, user: m[1] });
			} else if ((m = /^User (\S+) (?:from \S+ )?not allowed because (.+)$/.exec(b))) {
				const why = m[2];
				Object.assign(c, { user: m[1], invalid: true });
				add(c, { code: why === 'account is locked' ? 'locked' : 'not-allowed', line: l.n, detail: why, user: m[1] });
			} else if (/^ROOT LOGIN REFUSED FROM/.test(b)) {
				c.user = 'root';
				if (!c.reasons.some((r) => r.code === 'root-refused')) add(c, { code: 'root-refused', line: l.n, user: 'root' });
			} else if ((m = /^Authentication refused: (.+)$/.exec(b))) add(c, { code: 'bad-perm', line: l.n, detail: m[1] });
			else if ((m = /^(?:Account (\S+) has expired|pam_unix\(sshd:account\): account (\S+) has expired.*)$/.exec(b))) {
				c.user ??= m[1] ?? m[2];
				add(c, { code: 'expired', line: l.n, detail: b, user: m[1] ?? m[2] });
			} else if ((m = /^(?:Access denied for user (\S+) by PAM account configuration|PAM: (.+?) for (\S+) from)/.exec(b))) {
				c.user ??= m[1] ?? m[3];
				if (!c.reasons.some((r) => r.code === 'expired')) add(c, { code: 'expired', line: l.n, detail: b, user: c.user });
			} else if ((m = /^Failed (\S+) for (invalid user )?(.*?) from \S+ port \d+ \w+(?:: (.+))?$/.exec(b))) {
				c.user ??= m[3];
				if (m[2]) c.invalid = true;
				add(c, { code: m[1] === 'password' ? 'failed-password' : m[1] === 'publickey' ? 'failed-pubkey' : 'failed-other', line: l.n, detail: m[1] === 'publickey' ? m[4] : m[1], user: m[3] });
			} else if ((m = /^(?:maximum authentication attempts exceeded for (?:invalid user )?(\S+)|Disconnecting (?:invalid |authenticating )?user (\S+) .*Too many authentication failures)/.exec(b))) {
				c.user ??= m[1] ?? m[2];
				if (!c.reasons.some((r) => r.code === 'max-tries')) add(c, { code: 'max-tries', line: l.n, user: c.user });
			} else if ((m = /^Unable to negotiate with \S+ port \d+: no matching (.+?) found\. Their offer: (\S+)/.exec(b))) add(c, { code: 'negotiate', line: l.n, detail: `${m[1]}|${m[2]}` });
			else if ((m = /^(?:banner exchange: Connection from \S+ port \d+: (.+)|kex_exchange_identification: (.+))$/.exec(b))) add(c, { code: 'banner', line: l.n, detail: (m[1] ?? m[2]).replace(/ \[preauth\]$/, '') });
			else if ((m = /^Timeout before authentication/.exec(b))) add(c, { code: 'timeout', line: l.n });
			else if ((m = /^drop connection #\d+ from \S+ on \S+ (.+)$/.exec(b))) add(c, { code: /penalty/i.test(m[1]) ? 'penalty' : 'maxstartups', line: l.n, detail: m[1] });
			else if ((m = /^bad ownership or modes for chroot directory (?:component )?"(.+?)"/.exec(b))) add(c, { code: 'chroot', line: l.n, detail: m[1] });
			else if ((m = /^refused (local|remote) port forward: (.+)$/.exec(b))) add(c, { code: 'fwd-refused', line: l.n, detail: `${m[1]}|${m[2]}` });
			else if ((m = /^Received request from \S+ port \d+ to connect to host (\S+) port (\d+), but the request was denied/.exec(b))) add(c, { code: 'fwd-denied', line: l.n, detail: `${m[1]}:${m[2]}` });
			else if ((m = /^Connection (?:closed|reset) by (authenticating|invalid) user (\S+) \S+ port \d+/.exec(b))) {
				c.user ??= m[2];
				if (m[1] === 'invalid') c.invalid = true;
				c.closed = true;
				if (c.reasons.every((r) => r.code === 'invalid-user' || r.code === 'failed-password' || r.code === 'failed-other')) add(c, { code: 'closed-auth', line: l.n, user: m[2] });
			} else if (/^Connection (?:closed|reset) by \S+ port \d+/.test(b) || /^Received disconnect from \S+ port \d+:\d+: .*\[preauth\]$/.test(b)) {
				c.closed = true;
				if (!c.user && !c.reasons.length) add(c, { code: 'closed-noauth', line: l.n });
			} else if ((m = /^pam_unix\(sshd:session\): session (opened|closed) for user (\S+?)(?:\(|$| )/.exec(b))) {
				c.user ??= m[2];
				if (m[1] === 'closed') c.closed = true;
			} else if (/^(?:Received disconnect from|Disconnected from)/.test(b)) {
				if (/^Disconnected from/.test(b)) c.closed = true;
			} else if (/^fatal: /.test(msg)) add(c, { code: 'fatal', line: l.n, detail: b.replace(/ \[(?:pre|post)auth\]$/, '') });
		}
	}
	for (const c of conns) {
		if (c.result === 'ok') continue;
		const codes = new Set(c.reasons.map((r) => r.code));
		if (codes.has('maxstartups') || codes.has('penalty')) c.result = 'dropped';
		else if ((codes.has('banner') || codes.has('closed-noauth')) && !c.user) c.result = 'probe';
		else if (c.reasons.length || c.user) c.result = 'fail';
	}
	const real = conns.filter((c) => c.lines.length || c.reasons.length);
	const ips = ipStats(real);
	const formats = new Set(lines.filter((l) => l.ssh).map((l) => (!l.time ? 'raw' : /^\d{4}-/.test(l.time) ? 'iso' : / (?:auth|authpriv)\.\w+ /.test(l.text) ? 'busybox' : 'syslog')));
	const times = lines.filter((l) => l.ssh && l.time).map((l) => l.time!);
	const a: Analysis = {
		lines,
		format: formats.size > 1 ? 'mixed' : ((formats.values().next().value as Analysis['format']) ?? 'raw'),
		hosts: [...new Set(lines.filter((l) => l.ssh && l.host).map((l) => l.host!))],
		from: times[0],
		to: times[times.length - 1],
		conns: real,
		server,
		ips,
		sessionProc: lines.some((l) => l.prog === 'sshd-session' || l.prog === 'sshd-auth'),
		findings: []
	};
	a.findings = diagnose(a);
	return a;
}

/** 무차별 대입으로 볼 주소: 없는 계정 3개 이상, 또는 실패·차단 10번 이상, 또는 실패 5번 이상이면서 계정 3개 이상 */
function ipStats(conns: Conn[]): IpStat[] {
	const m = new Map<string, IpStat>();
	for (const c of conns) {
		if (!c.ip) continue;
		let s = m.get(c.ip);
		if (!s) m.set(c.ip, (s = { ip: c.ip, conns: 0, ok: 0, fail: 0, dropped: 0, users: [], invalidUsers: [], first: c.time, attacker: false }));
		s.conns++;
		s.last = c.time ?? s.last;
		if (c.result === 'ok') s.ok++;
		else if (c.result === 'dropped') s.dropped++;
		else if (c.result === 'fail') s.fail++;
		if (c.user && !s.users.includes(c.user)) s.users.push(c.user);
		if (c.user && c.invalid && c.reasons.some((r) => r.code === 'invalid-user') && !s.invalidUsers.includes(c.user)) s.invalidUsers.push(c.user);
	}
	// 한 사람이 자기 PC 에서 계정 몇 개를 시험해 본 것(실패 서너 번, 계정 서너 개)은 공격으로 보지 않는다
	for (const s of m.values()) s.attacker = s.invalidUsers.length >= 3 || s.fail + s.dropped >= 10 || (s.fail >= 5 && s.users.length >= 3);
	return [...m.values()].sort((x, y) => y.fail + y.dropped - (x.fail + x.dropped) || y.conns - x.conns);
}

const NEG: Record<string, [string, string]> = {
	'key exchange method': ['키 교환(KexAlgorithms)', 'kexalgorithms'],
	'host key type': ['호스트 키 형식(HostKeyAlgorithms)', 'hostkeyalgorithms|hostkey '],
	cipher: ['암호(Ciphers)', 'ciphers'],
	'MAC': ['MAC', 'macs']
};
const NOT_ALLOWED: [RegExp, string, string][] = [
	[/listed in DenyUsers/, 'DenyUsers 에 들어 있음', 'denyusers'],
	[/not listed in AllowUsers/, 'AllowUsers 에 없음', 'allowusers'],
	[/group is listed in DenyGroups/, '속한 그룹이 DenyGroups 에 들어 있음', 'denygroups'],
	[/groups are listed in AllowGroups/, '속한 그룹이 AllowGroups 에 없음', 'allowgroups'],
	[/shell (\S+) does not exist/, '로그인 셸이 없음', ''],
	[/shell (\S+) is not executable/, '로그인 셸을 실행할 수 없음', '']
];

export function diagnose(a: Analysis): Finding[] {
	const out: Finding[] = [];
	let grp: Group = 'start';
	const put = (f: Omit<Finding, 'group'>) => void out.push({ ...f, group: grp });
	const T = (n: number) => a.lines[n - 1]?.msg ?? '';
	const attackers = new Set(a.ips.filter((s) => s.attacker).map((s) => s.ip));
	const human = a.conns.filter((c) => !c.ip || !attackers.has(c.ip));
	const sshdT = (u: string, ip?: string) => `sudo sshd -T -C user=${u},host=$(hostname),addr=${ip ?? '접속한_IP'}`;
	const unit = a.lines.some((l) => /ssh\.service|ssh\.socket/.test(l.msg)) || a.format === 'iso' ? 'ssh' : 'sshd';

	// ── 서버가 시작하지 못함
	const ev = (c: ServerCode) => a.server.filter((e) => e.code === c);
	const binds = ev('bind-fail');
	if (binds.length || ev('no-bind').length) {
		const ports = [...new Set(binds.map((e) => e.detail!.replace(/^.*:(\d+) .*$/, '$1')))];
		const fatal = ev('no-bind').length > 0;
		put({
			level: fatal ? 'error' : 'warning',
			title: fatal ? `sshd 가 시작하지 못함: 포트 ${ports.join(', ')} 를 이미 다른 프로그램이 씀` : `sshd 가 포트 ${ports.join(', ')} 일부를 열지 못함 (이미 사용 중)`,
			facts: [...binds.slice(0, 4).map((e) => T(e.line)), ...(binds.length > 4 ? [`외 ${binds.length - 4}줄`] : []), ...(fatal ? ['Cannot bind any address: 열 수 있는 포트가 하나도 없어 끝났습니다.'] : ['일부 포트는 열려 서버는 떠 있습니다.'])],
			causes: ['sshd 가 이미 떠 있는데 하나 더 띄움 (재시작 대신 시작, 수동 실행)', 'Ubuntu 22.10+ 의 ssh.socket 이 22번을 잡고 있음: 이때 sshd_config 의 Port 는 무시되고 소켓 설정을 따름', '다른 프로그램(다른 SSH 서버, 컨테이너 포트 공개)이 같은 포트를 씀'],
			checks: [{ label: '그 포트를 쓰는 프로세스', cmd: `sudo ss -ltnp 'sport = :${ports[0] ?? 22}'` }, { label: 'ssh.socket 사용 여부 (Ubuntu)', cmd: 'systemctl status ssh.socket ssh.service' }],
			lines: [...binds.map((e) => e.line), ...ev('no-bind').map((e) => e.line)]
		});
	}
	if (ev('no-hostkey').length)
		put({ level: 'error', title: 'sshd 가 시작하지 못함: 호스트 키가 없음', facts: [...ev('hostkey-load').map((e) => T(e.line)), ...ev('no-hostkey').map((e) => T(e.line))], causes: ['호스트 키 파일(/etc/ssh/ssh_host_*_key)이 지워졌거나 만들어지지 않음 (이미지·템플릿에서 지운 뒤 재생성 안 함)', 'HostKey 경로 오타, 권한(600·root 소유)이 아님'], checks: [{ label: '없는 호스트 키 만들기', cmd: 'sudo ssh-keygen -A' }, { label: '설정 검사', cmd: 'sudo sshd -t' }], lines: [...ev('hostkey-load'), ...ev('no-hostkey')].map((e) => e.line), tab: 'sshd' });
	else if (ev('hostkey-load').length)
		put({ level: 'warning', title: '읽지 못한 호스트 키가 있음', facts: ev('hostkey-load').map((e) => T(e.line)), causes: ['HostKey 에 적은 파일이 없거나 권한이 맞지 않음. 다른 키로는 떠 있지만, 그 형식만 받는 클라이언트는 접속하지 못함'], checks: [{ label: '설정 검사', cmd: 'sudo sshd -t' }], lines: ev('hostkey-load').map((e) => e.line), tab: 'sshd' });
	// Bad configuration option 은 늘 sshd 를 끝낸다 (명령줄 -o 오류는 terminating 줄 없이 끝남)
	const cfgFatal = ev('config-term').length > 0 || ev('bad-option').some((e) => /Bad configuration option/.test(T(e.line)));
	if (ev('bad-option').length || ev('config-term').length)
		put({ level: cfgFatal ? 'error' : 'warning', title: cfgFatal ? 'sshd 가 시작하지 못함: 설정 파일 오류' : '설정 파일 경고', facts: [...ev('bad-option'), ...ev('config-term')].map((e) => T(e.line)), causes: ['옵션 이름 오타 (Bad configuration option)', 'Match 블록 안에 쓸 수 없는 옵션, 이 버전에서 없어진 옵션'], checks: [{ label: '설정 검사 (고친 뒤 재시작 전에)', cmd: 'sudo sshd -t' }], lines: [...ev('bad-option'), ...ev('config-term')].map((e) => e.line), tab: 'sshd' });
	if (ev('privsep-dir').length) put({ level: 'error', title: 'sshd 가 시작하지 못함: 권한 분리 디렉터리 없음', facts: ev('privsep-dir').map((e) => T(e.line)), causes: ['/run 은 부팅 때 비워지므로 서비스 밖에서(컨테이너·수동) sshd 를 띄우면 없음'], checks: [{ label: '만들기', cmd: `sudo mkdir -p ${ev('privsep-dir')[0].detail} && sudo chmod 755 ${ev('privsep-dir')[0].detail}` }], lines: ev('privsep-dir').map((e) => e.line) });
	if (ev('unit-fail').length) put({ level: 'error', title: 'systemd: ssh 서비스가 실패함', facts: ev('unit-fail').map((e) => T(e.line)), causes: ['바로 앞의 sshd 줄(설정 오류·포트·호스트 키)이 이유입니다'], checks: [{ label: '서비스 로그 전체', cmd: `sudo journalctl -u ${unit} -b --no-pager | tail -50` }, { label: '설정 검사', cmd: 'sudo sshd -t' }], lines: ev('unit-fail').map((e) => e.line) });

	// ── 로그인은 됐지만 그 뒤에 끊김·거부 (chroot, 포워딩)
	grp = 'session';
	const by = (code: Code, list = a.conns) => list.flatMap((c) => c.reasons.filter((r) => r.code === code).map((r) => ({ c, r })));
	const groupBy = <T>(xs: T[], k: (x: T) => string) => {
		const m = new Map<string, T[]>();
		for (const x of xs) (m.get(k(x)) ?? m.set(k(x), []).get(k(x))!).push(x);
		return [...m.values()];
	};
	const users = (xs: { c: Conn }[]) => [...new Set(xs.map((x) => x.c.user).filter(Boolean))] as string[];
	const lns = (xs: { r: Reason }[]) => xs.map((x) => x.r.line);
	for (const g of groupBy(by('chroot'), (x) => x.r.detail!)) {
		const dir = g[0].r.detail!;
		const u = users(g);
		put({ level: 'error', title: `${u.join(', ') || '계정'}: 로그인 직후 끊김 — chroot 디렉터리 ${dir} 의 소유·권한`, facts: [`인증은 성공했지만(Accepted) 세션을 열 때 ${T(g[0].r.line)}`, 'SFTP 클라이언트에는 "Connection closed"·"Broken pipe" 처럼만 보입니다.'], causes: [`ChrootDirectory(${dir})와 그 위의 모든 디렉터리는 root 소유이고 그룹·다른 사용자가 쓸 수 없어야 함 (755). 사용자 소유로 만든 경우가 가장 흔함`, '사용자가 쓸 곳은 그 안에 하위 디렉터리를 만들어 사용자 소유로'], checks: [{ label: '경로의 소유·권한', cmd: `namei -l ${dir}` }, { label: '고치기', cmd: `sudo chown root:root ${dir} && sudo chmod 755 ${dir} && sudo mkdir -p ${dir}/upload && sudo chown ${u[0] ?? 'USER'}: ${dir}/upload` }], lines: [...g.map((x) => x.c.lines[0]), ...lns(g)], tab: 'sshd' });
	}
	for (const g of groupBy(by('fwd-refused'), (x) => `${x.c.user}`)) {
		const [kind, d] = g[0].r.detail!.split('|');
		const t = /target (\S+) port (\d+)/.exec(d);
		put({ level: 'warning', title: `${g[0].c.user ?? '계정'}: ${kind === 'local' ? '-L·-D' : '-R'} 포워딩을 서버 설정이 막음 (${g.length}건)`, facts: [T(g[0].r.line), '로그인은 정상이고, 터널로 들어온 연결만 거부됩니다. 클라이언트에는 "administratively prohibited" 로 보입니다.'], causes: [`이 계정에 적용되는 AllowTcpForwarding 이 no${kind === 'local' ? ' 또는 remote' : ' 또는 local'} (Alpine 기본 no), DisableForwarding yes`, 'authorized_keys 의 restrict·no-port-forwarding'], checks: [{ label: '이 계정에 실제 적용되는 값', cmd: `${sshdT(g[0].c.user ?? 'USER', g[0].c.ip)} | grep -Ei 'allowtcpforwarding|disableforwarding|permitopen'` }], lines: lns(g), tab: 'sshd' });
		void t;
	}
	for (const g of groupBy(by('fwd-denied'), (x) => `${x.c.user}`)) {
		const dests = [...new Set(g.map((x) => x.r.detail))];
		put({ level: 'warning', title: `${g[0].c.user ?? '계정'}: 터널 목적지 ${dests.join(', ')} 를 PermitOpen 이 막음`, facts: [T(g[0].r.line), '포워딩 자체는 허용되지만 목적지가 PermitOpen 목록에 없습니다.'], causes: ['PermitOpen(또는 authorized_keys 의 permitopen="…")에 그 호스트:포트가 없음. 이름과 IP 는 따로 비교하므로 클라이언트가 적은 그대로 넣어야 함'], checks: [{ label: '이 계정에 실제 적용되는 값', cmd: `${sshdT(g[0].c.user ?? 'USER', g[0].c.ip)} | grep -i permitopen` }], lines: lns(g), tab: 'sshd' });
	}

	// ── 사람이 겪은 거부 (공격 주소는 아래 무차별 대입 요약으로)
	grp = 'access';
	for (const g of groupBy(by('bad-perm', human), (x) => x.r.detail!)) {
		const d = g[0].r.detail!;
		const pm = /for (directory|file) (\S+)/.exec(d);
		const u = users(g);
		const path = pm?.[2] ?? '';
		const home = /^(\/(?:home|Users)\/[^/]+|\/root)/.exec(path)?.[1] ?? `~${u[0] ?? ''}`;
		put({ level: 'error', title: `${u.join(', ') || '계정'}: ${pm?.[1] === 'file' ? '파일' : '디렉터리'} ${path} 의 권한 때문에 키 인증 거부 (StrictModes)`, facts: [T(g[0].r.line), `키가 맞아도 sshd 는 이 키 파일을 읽지 않습니다. 클라이언트에는 그냥 "Permission denied (publickey)" 로 보입니다.${g.length > 1 ? ` (${g.length}번)` : ''}`], causes: ['홈·~/.ssh·authorized_keys 를 그룹이나 다른 사용자가 쓸 수 있음 (chmod 775·777, 666)', '소유자가 그 계정(또는 root)이 아님 (root 로 만들어 두고 chown 안 함)'], checks: [{ label: '소유·권한 보기', cmd: `namei -l ${path || home + '/.ssh/authorized_keys'}` }, { label: '고치기', cmd: `sudo chmod go-w ${home} && sudo chmod 700 ${home}/.ssh && sudo chmod 600 ${home}/.ssh/authorized_keys && sudo chown -R ${u[0] ?? 'USER'}: ${home}/.ssh` }], lines: lns(g), tab: 'key' });
	}
	for (const g of groupBy(by('not-allowed', human), (x) => x.r.detail!.replace(/\S+$/, ''))) {
		const d = g[0].r.detail!;
		const hit = NOT_ALLOWED.find(([re]) => re.test(d));
		const u = users(g);
		const shell = /shell (\S+)/.exec(d)?.[1];
		put({
			level: 'error',
			title: `${u.join(', ')}: 로그인 막힘 — ${hit?.[1] ?? d}`,
			facts: [T(g[0].r.line), '비밀번호·키를 확인하기도 전에 막힙니다. 클라이언트에는 "Permission denied" 로 보이고, 맞는 키를 내도 결과가 같습니다.'],
			causes: shell ? [`/etc/passwd 의 로그인 셸 ${shell} 이 서버에 없음 (다른 서버에서 옮긴 계정, zsh·fish 를 설치하지 않음)`, 'SFTP 전용 계정이면 셸 대신 ForceCommand internal-sftp 와 /usr/sbin/nologin'] : [`sshd_config(또는 sshd_config.d 조각·Match 블록)의 ${hit?.[2] ? hit[2].replace(/^./, (x) => x.toUpperCase()).replace('users', 'Users').replace('groups', 'Groups') : '접근 제한'} 설정`, '의도한 차단이면 정상입니다'],
			checks: shell ? [{ label: '계정의 셸', cmd: `getent passwd ${u[0]}` }, { label: '셸 바꾸기', cmd: `sudo chsh -s /bin/bash ${u[0]}` }] : [{ label: '계정이 속한 그룹', cmd: `id ${u[0]}` }, { label: '이 접속에 실제 적용되는 값', cmd: `${sshdT(u[0], g[0].c.ip)} | grep -Ei 'allowusers|denyusers|allowgroups|denygroups'` }],
			lines: lns(g),
			tab: shell ? undefined : 'sshd'
		});
	}
	const locked = by('locked', human).filter((x) => !x.c.reasons.some((r) => r.code === 'expired'));
	if (locked.length) {
		const u = users(locked);
		put({ level: 'error', title: `${u.join(', ')}: 잠긴 계정이라 로그인 막힘 (키 인증이어도)`, facts: [T(locked[0].r.line), 'UsePAM no 인 sshd(Alpine 등)는 /etc/shadow 의 비밀번호 칸이 "!" 로 시작하면 키 인증도 막습니다.'], causes: ['Alpine 의 adduser -D 는 비밀번호 없이 잠긴 계정을 만듦 (키만 쓰려 해도 막힘)', 'passwd -l·usermod -L 로 잠금'], checks: [{ label: '잠김 확인', cmd: `sudo grep '^${u[0]}:' /etc/shadow | cut -d: -f1-2   # ! 로 시작하면 잠김` }, { label: '비밀번호 로그인 없이 잠금만 풀기', cmd: `sudo usermod -p '*' ${u[0]}` }], lines: lns(locked) });
	}
	const exp = by('expired', human);
	if (exp.length) {
		const u = users(exp);
		put({ level: 'error', title: `${u.join(', ')}: 계정 만료로 로그인 막힘`, facts: exp.map((x) => T(x.r.line)).slice(0, 3), causes: ['chage -E 로 정한 계정 만료일이 지남 (임시 계정, 퇴사 처리)', '비밀번호 만료는 이와 달리 로그인 뒤 변경을 요구함'], checks: [{ label: '만료일 보기', cmd: `sudo chage -l ${u[0]}` }, { label: '만료 없애기', cmd: `sudo chage -E -1 ${u[0]}` }], lines: lns(exp) });
	}
	const root = by('root-refused', human);
	if (root.length) put({ level: 'warning', title: `root 로그인 거부 (PermitRootLogin) ${root.length}건`, facts: [T(root[0].r.line), '맞는 키를 내도 같은 결과입니다.'], causes: ['PermitRootLogin no (또는 prohibit-password 인데 비밀번호로 시도)', '의도한 설정이면 정상: 일반 계정으로 들어와 sudo 를 쓰세요'], checks: [{ label: '실제 적용되는 값', cmd: `${sshdT('root', root[0].c.ip)} | grep -i permitrootlogin` }], lines: lns(root), tab: 'sshd' });

	const neg = by('negotiate');
	for (const g of groupBy(neg, (x) => x.r.detail!.split('|')[0])) {
		const [what, offer] = g[0].r.detail!.split('|');
		const [label, key] = NEG[what] ?? [what, what];
		const ips = [...new Set(g.map((x) => x.c.ip))];
		put({ level: 'error', title: `알고리즘 불일치: ${label} — 클라이언트 ${ips.length}곳`, facts: [T(g[0].r.line), `클라이언트가 낸 목록: ${offer.split(',').filter((x) => !/^(ext-info-c|kex-strict-c-v00@openssh\.com)$/.test(x)).join(', ')}`], causes: ['클라이언트가 오래됨 (옛 장비·라이브러리, CentOS 6·Java 의 오래된 JSch 등): 클라이언트를 올리는 것이 먼저', '클라이언트가 -o 나 config 로 옛 알고리즘만 쓰도록 강제함', `서버가 ${label} 을 좁혀 둠 (강화 설정, crypto-policies). 서버에 옛 방식을 다시 켜는 것은 마지막 수단`], checks: [{ label: '서버가 받는 목록', cmd: `sudo sshd -T | grep -Ei '^(${key})'` }, { label: '클라이언트 쪽에서 원인 보기', cmd: 'ssh -vvv user@host   # "연결 로그" 탭에 붙여 넣기' }], lines: lns(g), tab: 'sshd' });
	}

	// 키 거부 (VERBOSE 면 지문이 남음)
	for (const g of groupBy(by('failed-pubkey', human), (x) => `${x.c.user}`)) {
		const fps = [...new Set(g.map((x) => x.r.detail).filter(Boolean))];
		const ok = a.conns.some((c) => c.result === 'ok' && c.user === g[0].c.user && c.method === 'publickey');
		put({ level: ok ? 'info' : 'error', title: `${g[0].c.user}: 등록되지 않은 키로 시도 (${fps.length}개)`, facts: [...fps.slice(0, 3).map((f) => `거부된 키: ${f}`), ...(ok ? ['같은 계정이 다른 키로는 로그인했습니다. 클라이언트가 여러 키를 차례로 내 본 것이면 정상입니다.'] : ['이 계정으로 키 로그인에 성공한 기록이 없습니다.'])], causes: ok ? [] : ['클라이언트가 낸 키가 이 계정의 authorized_keys 에 없음 (다른 키를 등록, 다른 계정에 등록)', 'AuthorizedKeysFile 이 다른 곳을 가리킴'], checks: [{ label: '서버에 등록된 키의 지문 (위 지문과 비교)', cmd: `sudo ssh-keygen -lf ~${g[0].c.user}/.ssh/authorized_keys` }, { label: '클라이언트에서: 내 키의 지문', cmd: 'ssh-keygen -lf ~/.ssh/id_ed25519.pub' }], lines: lns(g), tab: 'key' });
	}
	// INFO 로그에는 키 거부 이유가 남지 않는다
	const silent = human.filter((c) => c.result === 'fail' && c.reasons.length && c.reasons.every((r) => r.code === 'closed-auth') && !c.invalid);
	for (const g of groupBy(silent.map((c) => ({ c, r: c.reasons[0] })), (x) => `${x.c.user}`)) {
		const u = g[0].c.user!;
		const ok = a.conns.some((c) => c.result === 'ok' && c.user === u);
		put({ level: ok ? 'info' : 'warning', title: `${u}: 인증 중에 클라이언트가 끊음 — 서버 로그에 이유 없음 (${g.length}건)`, facts: [T(g[0].r.line), '"authenticating user" 는 계정은 있고 인증을 시도하던 중이라는 뜻입니다. 기본 LogLevel INFO 에서는 거부된 키를 적지 않습니다.', ...(ok ? [`같은 계정의 로그인 성공도 있습니다.`] : [])], causes: ['낸 키가 authorized_keys 에 없음 (가장 흔함)', '서버가 받지 않는 서명 방식의 키 (ssh-rsa SHA-1 등, PubkeyAcceptedAlgorithms)', '비밀번호 입력 창에서 사용자가 취소함'], checks: [{ label: '서버: 거부된 키 지문을 남기기 (sshd_config 에 추가 후 reload)', cmd: 'LogLevel VERBOSE' }, { label: '클라이언트: 어떤 키를 냈고 왜 거부됐는지', cmd: `ssh -vvv ${u}@서버   # "연결 로그" 탭에 붙여 넣기` }], lines: lns(g), tab: 'log' });
	}
	const maxT = by('max-tries', human);
	if (maxT.length) {
		const u = users(maxT);
		put({ level: 'warning', title: `${u.join(', ')}: 인증 시도 횟수 초과 (Too many authentication failures) ${maxT.length}건`, facts: [T(maxT[0].r.line)], causes: ['클라이언트가 ssh-agent·~/.ssh 의 키를 여러 개 차례로 내다가 MaxAuthTries(기본 6)를 넘김: 맞는 키가 뒤에 있으면 써 보지도 못함', '비밀번호를 여러 번 틀림'], checks: [{ label: '클라이언트: 쓸 키만 내기', cmd: 'ssh -i ~/.ssh/id_ed25519 -o IdentitiesOnly=yes user@서버' }, { label: '서버의 한도', cmd: "sudo sshd -T | grep -i maxauthtries" }], lines: lns(maxT), tab: 'log' });
	}
	// 비밀번호 틀림·없는 계정 (공격 아닌 주소)
	const pw = by('failed-password', human).filter((x) => !x.c.invalid);
	for (const g of groupBy(pw, (x) => `${x.c.user}`)) {
		const ok = a.conns.some((c) => c.result === 'ok' && c.user === g[0].c.user);
		put({ level: ok ? 'info' : 'warning', title: `${g[0].c.user}: 비밀번호 틀림 ${g.length}번${ok ? ' (같은 계정의 로그인 성공도 있음)' : ''}`, facts: [T(g[0].r.line), `주소: ${[...new Set(g.map((x) => x.c.ip))].join(', ')}`], causes: ok ? [] : ['비밀번호가 틀림, 키보드 배열·Caps Lock', '계정 만료·잠김은 다른 줄로 나오므로 여기서는 해당 없음'], checks: [{ label: '비밀번호 대신 키 로그인으로', cmd: 'ssh-copy-id user@서버' }], lines: lns(g) });
	}
	const inv = by('invalid-user', human);
	if (inv.length) {
		const u = users(inv);
		put({ level: 'warning', title: `서버에 없는 계정으로 접속 시도: ${u.join(', ')}`, facts: [T(inv[0].r.line), '계정이 없으면 sshd 는 비밀번호·키를 확인하는 척만 하고 거부합니다 (계정이 있는지 알려 주지 않으려고).'], causes: ['계정 이름 오타, 클라이언트가 내 PC 의 사용자 이름을 그대로 씀 (user@ 를 빠뜨림)', '이미지마다 기본 계정이 다름 (ubuntu, ec2-user, admin, debian, rocky)'], checks: [{ label: '서버에 그 계정이 있는지', cmd: `getent passwd ${u[0]}` }], lines: lns(inv) });
	}

	// ── 공격·스캐너
	grp = 'attack';
	const atk = a.ips.filter((s) => s.attacker);
	if (atk.length) {
		const fails = atk.reduce((n, s) => n + s.fail + s.dropped, 0);
		const breach = atk.filter((s) => s.ok > 0);
		const tried = [...new Set(atk.flatMap((s) => s.users))];
		const pwOn = a.conns.some((c) => c.reasons.some((r) => r.code === 'failed-password'));
		if (breach.length)
			put({ level: 'error', title: `실패가 많던 주소에서 로그인 성공: ${breach.map((s) => s.ip).join(', ')}`, facts: breach.map((s) => `${s.ip}: 실패 ${s.fail}번, 성공 ${s.ok}번 (${a.conns.filter((c) => c.ip === s.ip && c.result === 'ok').map((c) => `${c.user} ${c.method}`).join(', ')})`), causes: ['본인이 여러 번 틀린 뒤 들어온 것이면 정상', '아니라면 비밀번호가 뚫렸을 수 있음: 그 계정의 세션·명령 기록·authorized_keys 를 바로 확인'], checks: [{ label: '그 주소의 로그인 기록', cmd: `last -i | grep ${breach[0].ip}` }, { label: '지금 접속 중인 세션', cmd: 'who -a; sudo ss -tnp state established "( sport = :22 )"' }], lines: a.conns.filter((c) => breach.some((s) => s.ip === c.ip) && c.result === 'ok').flatMap((c) => c.reasons.filter((r) => r.code === 'accepted').map((r) => r.line)) });
		put({
			level: 'warning',
			title: `무차별 대입으로 보이는 시도: 주소 ${atk.length}곳, 실패 ${fails}번`,
			facts: [`많이 시도한 주소: ${atk.slice(0, 5).map((s) => `${s.ip}(${s.fail + s.dropped})`).join(', ')}`, `시도한 계정: ${tried.slice(0, 12).join(', ')}${tried.length > 12 ? ` 외 ${tried.length - 12}개` : ''}`, ...(breach.length ? [] : ['이 주소들에서 로그인에 성공한 기록은 없습니다.'])],
			causes: ['인터넷에 열린 22번 포트에는 늘 들어오는 자동 공격입니다. 키 로그인만 허용하면 성공할 수 없습니다'],
			checks: [
				...(pwOn ? [{ label: '비밀번호 로그인 끄기 (sshd_config.d 조각, 키 로그인 확인 뒤)', cmd: 'PasswordAuthentication no\nKbdInteractiveAuthentication no' }] : []),
				{ label: '허용할 계정만 (sshd_config)', cmd: 'AllowUsers deploy admin' },
				{ label: 'fail2ban (Debian·Ubuntu)', cmd: 'sudo apt install fail2ban && printf "[sshd]\\nenabled = true\\nmaxretry = 5\\nbantime = 1h\\n" | sudo tee /etc/fail2ban/jail.d/sshd.local && sudo systemctl restart fail2ban' },
				...(a.sessionProc ? [] : [{ label: 'OpenSSH 9.8+ 는 PerSourcePenalties 로 반복 실패 주소를 sshd 가 직접 잠시 막음', cmd: 'ssh -V' }])
			],
			lines: atk.slice(0, 3).flatMap((s) => a.conns.filter((c) => c.ip === s.ip).slice(0, 1).flatMap((c) => c.lines.slice(0, 1))),
			tab: 'sshd'
		});
	}
	const pen = by('penalty');
	if (pen.length) {
		const ips = [...new Set(pen.map((x) => x.c.ip))];
		const legit = ips.filter((ip) => !attackers.has(ip!) || a.conns.some((c) => c.ip === ip && c.result === 'ok'));
		put({ level: legit.length ? 'warning' : 'info', title: `PerSourcePenalties 로 끊긴 접속 ${pen.length}건 (주소 ${ips.length}곳)`, facts: [T(pen[0].r.line), ...a.server.filter((e) => e.code === 'penalise').slice(0, 2).map((e) => T(e.line)), 'OpenSSH 9.8+ 는 인증 실패·비정상 종료가 쌓인 주소를 잠시(기본 수십 초~) 받지 않습니다. 클라이언트에는 배너 전에 끊긴 것처럼 보입니다 (Connection closed by … port 22, kex_exchange_identification).'], causes: ['같은 주소에서 짧은 시간에 여러 번 실패 (공격이면 정상 동작)', '배포 도구·모니터링·NAT 뒤의 여러 사용자가 한 주소로 보임: 정상 사용자도 막힘'], checks: [{ label: '막지 않을 주소 (sshd_config)', cmd: 'PerSourcePenaltyExemptList 10.0.0.0/8,203.0.113.10' }, { label: '현재 값', cmd: "sudo sshd -T | grep -i persourcepenalt" }], lines: lns(pen).slice(0, 5), tab: 'sshd' });
	}
	const ms = by('maxstartups');
	if (ms.length) put({ level: 'warning', title: `MaxStartups 로 끊긴 접속 ${ms.length}건 — 인증 전 동시 접속이 너무 많음`, facts: [T(ms[0].r.line), ...a.server.filter((e) => e.code === 'throttle').slice(0, 2).map((e) => T(e.line)), '클라이언트에는 "kex_exchange_identification: Connection closed by remote host" 로 보입니다.'], causes: ['인증을 마치지 않은 접속이 MaxStartups(기본 10:30:100) 를 넘음: 무차별 대입 봇이 동시에 많이 붙을 때 흔함', 'Ansible·배포 도구가 동시에 많이 접속 (forks 가 큼)'], checks: [{ label: '현재 값', cmd: "sudo sshd -T | grep -Ei 'maxstartups|logingracetime'" }, { label: '정상 트래픽이면 한도 올리기 (sshd_config)', cmd: 'MaxStartups 30:30:100' }], lines: lns(ms).slice(0, 5), tab: 'sshd' });
	const tmo = by('timeout', human);
	if (tmo.length) put({ level: 'info', title: `인증 전 시간 초과 ${tmo.length}건 (LoginGraceTime)`, facts: [T(tmo[0].r.line)], causes: ['비밀번호 창에서 입력하지 않고 둠', '스캐너가 연결만 열어 둠'], checks: [], lines: lns(tmo) });
	const probes = a.conns.filter((c) => c.result === 'probe');
	if (probes.length) {
		const banner = probes.filter((c) => c.reasons.some((r) => r.code === 'banner'));
		put({ level: 'info', title: `SSH 가 아닌 접속·포트 확인 ${probes.length}건`, facts: [...(banner.length ? [`${T(banner[0].reasons.find((r) => r.code === 'banner')!.line)}`] : []), `주소: ${[...new Set(probes.map((c) => c.ip))].slice(0, 6).join(', ')}`], causes: ['포트 스캐너, 로드밸런서·모니터링의 TCP 상태 확인 (연결만 하고 끊음)', 'HTTP 등 다른 프로토콜로 22번에 접속 (invalid format, invalid protocol identifier)'], checks: [], lines: probes.slice(0, 5).flatMap((c) => c.lines.slice(0, 1)) });
	}
	grp = 'session';
	const fat = by('fatal');
	for (const g of groupBy(fat, (x) => x.r.detail!.replace(/\d+/g, 'N'))) put({ level: 'warning', title: `sshd 오류: ${g[0].r.detail}`, facts: [T(g[0].r.line), `${g.length}건`], causes: [], checks: [], lines: lns(g) });

	// ── 성공
	grp = 'ok';
	const ok = a.conns.filter((c) => c.result === 'ok');
	if (ok.length) {
		const m = new Map<string, Conn[]>();
		for (const c of ok) (m.get(`${c.user}|${c.method}`) ?? m.set(`${c.user}|${c.method}`, []).get(`${c.user}|${c.method}`)!).push(c);
		const pwLogin = ok.filter((c) => c.method === 'password' || c.method === 'keyboard-interactive/pam');
		put({ level: 'success', title: `로그인 성공 ${ok.length}건`, facts: [...m].map(([k, cs]) => `${k.replace('|', ' — ')} ${cs.length}번 (${[...new Set(cs.map((c) => c.ip))].slice(0, 3).join(', ')})${cs[0].key ? `, 키 ${cs[0].key}` : ''}`), causes: [], checks: [], lines: ok.slice(0, 5).flatMap((c) => c.reasons.filter((r) => r.code === 'accepted').map((r) => r.line)) });
		if (pwLogin.length) put({ level: 'info', title: `비밀번호로 로그인한 계정: ${[...new Set(pwLogin.map((c) => c.user))].join(', ')}`, facts: ['비밀번호 로그인이 켜져 있습니다. 무차별 대입의 대상이 됩니다.'], causes: [], checks: [{ label: '키 등록 후 비밀번호 로그인 끄기', cmd: 'ssh-copy-id user@서버   # 그 뒤 sshd_config.d 에 PasswordAuthentication no' }], lines: pwLogin.slice(0, 3).flatMap((c) => c.reasons.map((r) => r.line)), tab: 'sshd' });
	}
	const noise = a.lines.filter((l) => l.noise && /pam_systemd|pam_env/.test(l.msg));
	if (noise.length) put({ level: 'info', title: '무시해도 되는 줄', facts: [...new Set(noise.map((l) => l.msg.replace(/\d+/g, 'N')))].slice(0, 3).map((x) => x.replace(/N/g, '…')).concat('로그인 결과와 관계없는 PAM 모듈의 알림입니다 (컨테이너·최소 설치에서 흔함).'), causes: [], checks: [], lines: noise.slice(0, 2).map((l) => l.n) });
	return out;
}

/** 가리기: IP·계정·호스트 이름(로그 머리)·지문·홈 경로를 일관된 가짜 값으로 */
export function makeMasker(text: string): (s: string) => string {
	const { map, add } = labeler({ host: (n) => `host${n}`, ip: (n) => `192.0.2.${n}`, user: (n) => `user${n}`, fp: (n) => `SHA256:<지문${n}>` }, /^(localhost|127\.0\.0\.1|::1|root|sshd|invalid|authenticating)$/);
	for (const l of parseLines(text)) if (l.host && l.ssh) add(l.host, 'host');
	for (const m of text.matchAll(/\b(?:for(?: invalid user)?|[Uu]ser|by(?: invalid| authenticating)? user|user=|\(\w+:\w+\): .*? for user)\s?(?!invalid\b|authenticating\b)([A-Za-z0-9._-]+)/g)) add(m[1], 'user');
	for (const m of text.matchAll(/\/(?:home|Users)\/([^/\s'"]+)/g)) add(m[1], 'user');
	for (const m of ipv4Like(text)) add(m[0], 'ip');
	for (const m of text.matchAll(/SHA256:[A-Za-z0-9+/]{43}/g)) add(m[0], 'fp');
	return replacer(map, { ...WORD, wordStartOnly: true });
}
