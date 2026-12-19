// 서버 sshd_config 분석과 강화 설정 만들기.
// 읽기: 본문과 sshd_config.d 조각(`head -n 1000 /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf` 출력)을 붙여 넣으면
// Include 를 그 자리에 펼치고, 접속(계정·그룹·주소)마다 `sshd -T -C` 처럼 실제로 적용되는 값과 그 값이 나온 줄, 무시된 줄을 보여 준다.
// sshd 규칙 (OpenSSH 9.6·10.0 의 sshd -T 로 확인, tests/fixtures/sshd):
//  - 같은 옵션은 처음 나온 값이 이긴다. Include 는 그 줄 자리에 펼쳐지므로 맨 위 Include 의 조각이 본문보다 먼저다.
//  - Match 는 다음 Match 나 파일 끝까지 이어진다(들여쓰기는 의미 없음). Include 한 파일 안의 Match 는 그 파일 끝에서 끝난다.
//  - 맞는 Match 의 값이 전역 값을 덮는다. 맞는 Match 가 여럿이면 그 안에서도 처음 값이 이긴다.
//  - Port·ListenAddress·HostKey·AllowUsers 등은 줄마다 쌓인다. Match 에서 정하면 전역 목록을 바꾼다.
// 만들기: sshd_config.d 에 넣을 강화 조각과 적용 순서(sshd -t, 재시작, 잠기지 않게 확인)를 만든다.
import { matchPatternList } from './sshconfig.js';
import { parseAddr, parseNet, maskOf } from './ip.js';

export type SFile = { path: string; text: string };
export type MatchCtx = { file: string; n: number; raw: string; criteria: { name: string; arg: string }[]; indented: boolean };
export type SEntry = { file: string; n: number; key: string; keyLc: string; args: string[]; raw: string; indented: boolean; ctx: MatchCtx | null };
export type SLint = { level: 'error' | 'warning' | 'info'; file?: string; n?: number; title: string; detail: string };
export type Flat = { files: SFile[]; main: string; entries: SEntry[]; matches: MatchCtx[]; includes: { file: string; n: number; pattern: string; hits: string[] }[]; unused: string[]; dump: boolean };

export const MAIN = '/etc/ssh/sshd_config';

/** OpenSSH 10.0 sshd_config(5) 옵션과 아직 읽는 옛 이름, 배포판 패치 옵션 (소문자) */
const KNOWN = new Set(
	`acceptenv addressfamily allowagentforwarding allowgroups allowstreamlocalforwarding allowtcpforwarding allowusers authenticationmethods authorizedkeyscommand authorizedkeyscommanduser authorizedkeysfile authorizedprincipalscommand authorizedprincipalscommanduser authorizedprincipalsfile banner casignaturealgorithms channeltimeout chrootdirectory ciphers clientalivecountmax clientaliveinterval compression denygroups denyusers disableforwarding exposeauthinfo fingerprinthash forcecommand gatewayports gssapiauthentication gssapicleanupcredentials gssapistrictacceptorcheck hostbasedacceptedalgorithms hostbasedauthentication hostbasedusesnamefrompacketonly hostcertificate hostkey hostkeyagent hostkeyalgorithms ignorerhosts ignoreuserknownhosts include ipqos kbdinteractiveauthentication kerberosauthentication kerberosgetafstoken kerberosorlocalpasswd kerberosticketcleanup kexalgorithms listenaddress logingracetime loglevel logverbose macs match maxauthtries maxsessions maxstartups moduli pamservicename passwordauthentication permitemptypasswords permitlisten permitopen permitrootlogin permittty permittunnel permituserenvironment permituserrc persourcemaxstartups persourcenetblocksize persourcepenalties persourcepenaltyexemptlist pidfile port printlastlog printmotd pubkeyacceptedalgorithms pubkeyauthentication pubkeyauthoptions rdomain refuseconnection rekeylimit requiredrsasize revokedkeys securitykeyprovider setenv sshdauthpath sshdsessionpath streamlocalbindmask streamlocalbindunlink strictmodes subsystem syslogfacility tcpkeepalive trustedusercakeys unusedconnectiontimeout usedns usepam versionaddendum x11displayoffset x11forwarding x11uselocalhost xauthlocation
	challengeresponseauthentication pubkeyacceptedkeytypes hostbasedacceptedkeytypes keepalive skeyauthentication
	gssapikeyexchange gssapikexalgorithms gssapistorecredentialsonrekey debianbanner`.split(/\s+/)
);
/** sshd -t 가 "Deprecated option" 이라 하고 무시하는 것, 조용히 무시하는 것 */
const DEPRECATED: Record<string, string> = {
	useprivilegeseparation: '7.5 부터 항상 켜져 있어 의미가 없습니다. sshd 가 "Deprecated option" 경고를 냅니다',
	rsaauthentication: 'SSH 프로토콜 1 용. "Deprecated option" 경고만 내고 무시됩니다',
	rhostsrsaauthentication: 'SSH 프로토콜 1 용. 무시됩니다',
	uselogin: '7.4 에서 없어졌습니다. 무시됩니다',
	serverkeybits: '프로토콜 1 용. 무시됩니다',
	keyregenerationinterval: '프로토콜 1 용. 무시됩니다',
	protocol: 'SSH 1 은 7.4 에서 없어져 조용히 무시됩니다. 지우세요',
	dsaauthentication: '없어졌습니다',
	challengeresponseauthentication: 'KbdInteractiveAuthentication 의 옛 이름입니다 (같은 뜻으로 읽음)',
	pubkeyacceptedkeytypes: 'PubkeyAcceptedAlgorithms 의 옛 이름입니다 (8.5 부터)',
	hostbasedacceptedkeytypes: 'HostbasedAcceptedAlgorithms 의 옛 이름입니다',
	keepalive: 'TCPKeepAlive 의 옛 이름입니다'
};
const ALIAS: Record<string, string> = { challengeresponseauthentication: 'kbdinteractiveauthentication', pubkeyacceptedkeytypes: 'pubkeyacceptedalgorithms', hostbasedacceptedkeytypes: 'hostbasedacceptedalgorithms', keepalive: 'tcpkeepalive', skeyauthentication: 'kbdinteractiveauthentication' };
const SILENT = new Set(['protocol', 'useprivilegeseparation', 'rsaauthentication', 'rhostsrsaauthentication', 'uselogin', 'serverkeybits', 'keyregenerationinterval', 'dsaauthentication']);
/** Match 안에서 쓸 수 있는 옵션 (sshd_config(5) Match 절) */
const IN_MATCH = new Set(
	`acceptenv allowagentforwarding allowgroups allowstreamlocalforwarding allowtcpforwarding allowusers authenticationmethods authorizedkeyscommand authorizedkeyscommanduser authorizedkeysfile authorizedprincipalscommand authorizedprincipalscommanduser authorizedprincipalsfile banner casignaturealgorithms channeltimeout chrootdirectory clientalivecountmax clientaliveinterval denygroups denyusers disableforwarding exposeauthinfo forcecommand gatewayports gssapiauthentication hostbasedacceptedalgorithms hostbasedauthentication hostbasedusesnamefrompacketonly ignorerhosts include ipqos kbdinteractiveauthentication kerberosauthentication loglevel logverbose maxauthtries maxsessions pamservicename passwordauthentication permitemptypasswords permitlisten permitopen permitrootlogin permittty permittunnel permituserrc pubkeyacceptedalgorithms pubkeyauthentication pubkeyauthoptions rdomain refuseconnection rekeylimit revokedkeys setenv streamlocalbindmask streamlocalbindunlink trustedusercakeys unusedconnectiontimeout x11displayoffset x11forwarding x11uselocalhost challengeresponseauthentication pubkeyacceptedkeytypes`.split(/\s+/)
);
/** 줄마다 쌓이는 옵션 */
const MULTI = new Set(['port', 'listenaddress', 'hostkey', 'hostcertificate', 'allowusers', 'denyusers', 'allowgroups', 'denygroups', 'acceptenv', 'subsystem']);

/** OpenSSH 10.0 기본값 (빈 설정의 sshd -T). 배포판 기본 sshd_config 가 바꾸는 값은 그 파일을 붙여 넣으면 반영된다 */
export const DEFAULTS: Record<string, string> = {
	port: '22',
	listenaddress: '0.0.0.0 ::',
	permitrootlogin: 'prohibit-password',
	pubkeyauthentication: 'yes',
	passwordauthentication: 'yes',
	kbdinteractiveauthentication: 'yes',
	permitemptypasswords: 'no',
	usepam: 'no',
	authenticationmethods: 'any',
	maxauthtries: '6',
	maxsessions: '10',
	logingracetime: '120',
	clientaliveinterval: '0',
	clientalivecountmax: '3',
	allowtcpforwarding: 'yes',
	allowagentforwarding: 'yes',
	allowstreamlocalforwarding: 'yes',
	gatewayports: 'no',
	permitopen: 'any',
	permitlisten: 'any',
	permittunnel: 'no',
	disableforwarding: 'no',
	x11forwarding: 'no',
	permittty: 'yes',
	strictmodes: 'yes',
	usedns: 'no',
	authorizedkeysfile: '.ssh/authorized_keys .ssh/authorized_keys2',
	forcecommand: 'none',
	chrootdirectory: 'none',
	banner: 'none',
	loglevel: 'INFO',
	maxstartups: '10:30:100',
	hostbasedauthentication: 'no',
	ignorerhosts: 'yes',
	permituserenvironment: 'no',
	printmotd: 'yes'
};

/** 이름 표기 (화면용) */
export const NAME: Record<string, string> = Object.fromEntries(
	'Port ListenAddress PermitRootLogin PubkeyAuthentication PasswordAuthentication KbdInteractiveAuthentication PermitEmptyPasswords UsePAM AuthenticationMethods MaxAuthTries MaxSessions LoginGraceTime ClientAliveInterval ClientAliveCountMax AllowTcpForwarding AllowAgentForwarding AllowStreamLocalForwarding GatewayPorts PermitOpen PermitListen PermitTunnel DisableForwarding X11Forwarding PermitTTY StrictModes UseDNS AuthorizedKeysFile ForceCommand ChrootDirectory Banner LogLevel MaxStartups HostbasedAuthentication IgnoreRhosts PermitUserEnvironment PrintMotd AllowUsers DenyUsers AllowGroups DenyGroups Subsystem HostKey Ciphers MACs KexAlgorithms HostKeyAlgorithms PubkeyAcceptedAlgorithms AcceptEnv SetEnv'
		.split(' ')
		.map((k) => [k.toLowerCase(), k])
);

// ── 붙여 넣은 글 나누기 ──

/** `head` 의 `==> 경로 <==` 표시나 `grep -Hn` 의 `경로:번호:내용` 으로 파일을 나눈다. 표시가 없으면 본문 하나 */
export function splitFiles(text: string): SFile[] {
	const lines = text.replace(/\r\n/g, '\n').split('\n');
	if (lines.some((l) => /^==> .+ <==$/.test(l))) {
		const out: { path: string; lines: string[] }[] = [];
		for (const l of lines) {
			const m = /^==> (.+) <==$/.exec(l);
			if (m) out.push({ path: m[1].trim(), lines: [] });
			else out[out.length - 1]?.lines.push(l);
		}
		// head 는 파일 사이에 빈 줄 하나를 넣는다
		return out.map((f) => ({ path: f.path, text: f.lines.join('\n').replace(/\n$/, '') }));
	}
	const nonEmpty = lines.filter((l) => l.trim());
	const g = nonEmpty.map((l) => /^(\/[^:\s]+):(?:(\d+)[:-])?(.*)$/.exec(l));
	if (nonEmpty.length && g.filter(Boolean).length >= nonEmpty.length * 0.8) {
		const by = new Map<string, string[]>();
		for (const m of g) {
			if (!m) continue;
			const arr = by.get(m[1]) ?? [];
			if (m[2]) arr[+m[2] - 1] = m[3];
			else arr.push(m[3]);
			by.set(m[1], arr);
		}
		return [...by].map(([path, arr]) => ({ path, text: Array.from(arr, (x) => x ?? '').join('\n') }));
	}
	return [{ path: MAIN, text }];
}

const SSHD_MSG = /^\/\S+:? line \d+:/;
/** `sshd -T` 출력인가 (소문자 옵션 한 줄씩, Match·Include 없음) */
export function isDump(text: string): boolean {
	// sshd -T 는 경고(/etc/ssh/sshd_config line 2: Deprecated option …)를 앞에 찍기도 한다
	const ls = text.split(/\r?\n/).filter((l) => l.trim() && !SSHD_MSG.test(l));
	return ls.length >= 15 && ls.every((l) => /^[a-z0-9]+( |$)/.test(l)) && /^permitrootlogin /m.test(text) && /^(port|listenaddress) /m.test(text);
}

function splitArgs(s: string): string[] {
	const out: string[] = [];
	let cur = '',
		q = false,
		has = false;
	for (const c of s) {
		if (c === '"') ((q = !q), (has = true));
		else if (!q && /\s/.test(c)) {
			if (has) out.push(cur);
			((cur = ''), (has = false));
		} else ((cur += c), (has = true));
	}
	if (has) out.push(cur);
	return out;
}

/** glob(3): * ? [..] 은 / 를 넘지 않는다 */
function globRe(p: string): RegExp {
	let s = '';
	for (let i = 0; i < p.length; i++) {
		const c = p[i];
		if (c === '*') s += '[^/]*';
		else if (c === '?') s += '[^/]';
		else if (c === '[') {
			const j = p.indexOf(']', i + 1);
			if (j < 0) s += '\\[';
			else ((s += '[' + p.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'), (i = j));
		} else s += c.replace(/[.+^${}()|\\]/g, '\\$&');
	}
	return new RegExp('^' + s + '$');
}

/** Include 를 펼쳐 처음부터 끝까지 sshd 가 읽는 순서로 늘어놓는다 */
export function flatten(files: SFile[]): Flat {
	const dump = files.length === 1 && isDump(files[0].text);
	const main = files.find((f) => f.path === MAIN)?.path ?? files.find((f) => /sshd_config$/.test(f.path))?.path ?? files[0]?.path ?? MAIN;
	const entries: SEntry[] = [];
	const matches: MatchCtx[] = [];
	const includes: Flat['includes'] = [];
	const used = new Set<string>();
	const walk = (path: string, outer: MatchCtx | null, depth: number) => {
		const f = files.find((x) => x.path === path);
		if (!f || depth > 16) return;
		used.add(path);
		let ctx = outer;
		f.text.split(/\r?\n/).forEach((line, i) => {
			const t = line.trim();
			if (!t || t.startsWith('#') || (dump && SSHD_MSG.test(t))) return;
			const m = /^(\S+?)(?:\s*=\s*|\s+)(.*)$/.exec(t) ?? [t, t, ''];
			const key = m[1];
			const keyLc = key.toLowerCase();
			const args = splitArgs(m[2].replace(/\s+#.*$/, ''));
			const indented = /^\s/.test(line);
			if (keyLc === 'match') {
				const criteria: MatchCtx['criteria'] = [];
				for (let k = 0; k < args.length; k++) {
					const name = args[k].toLowerCase();
					criteria.push({ name, arg: name === 'all' ? '' : (args[++k] ?? '') });
				}
				ctx = { file: path, n: i + 1, raw: t, criteria, indented };
				matches.push(ctx);
				return;
			}
			if (keyLc === 'include') {
				for (const p of args) {
					const abs = p.startsWith('/') ? p : '/etc/ssh/' + p;
					const re = globRe(abs);
					const hits = files.map((x) => x.path).filter((x) => re.test(x)).sort();
					includes.push({ file: path, n: i + 1, pattern: abs, hits });
					for (const h of hits) walk(h, ctx, depth + 1);
				}
				return;
			}
			entries.push({ file: path, n: i + 1, key, keyLc, args, raw: t, indented, ctx });
		});
	};
	walk(main, null, 0);
	return { files, main, entries, matches, includes, unused: files.map((f) => f.path).filter((p) => !used.has(p)), dump };
}

// ── 접속마다 적용되는 값 ──

export type Conn = { user: string; groups: string[]; addr: string; host?: string; lport?: string; laddr?: string };

function addrIn(list: string, addr: string): boolean | null {
	let a;
	try {
		a = parseAddr(addr);
	} catch {
		return null;
	}
	let hit = false;
	for (let p of list.split(',')) {
		const neg = p.startsWith('!');
		if (neg) p = p.slice(1);
		let ok = false;
		if (p.includes('/')) {
			try {
				const n = parseNet(p).net;
				ok = n.v === a.v && (a.n & maskOf(n.v, n.len)) === (n.n & maskOf(n.v, n.len));
			} catch {
				ok = false;
			}
		} else ok = matchPatternList([p], addr);
		if (ok) {
			if (neg) return false;
			hit = true;
		}
	}
	return hit;
}

/** Match 한 줄이 이 접속에 맞는가. 판단할 수 없으면 null */
export function matchCtx(c: MatchCtx, conn: Conn): boolean | null {
	for (const k of c.criteria) {
		let r: boolean | null;
		switch (k.name) {
			case 'all':
				r = true;
				break;
			case 'user':
				r = matchPatternList([k.arg], conn.user);
				break;
			case 'group':
				r = conn.groups.some((g) => matchPatternList([k.arg], g));
				break;
			case 'host':
				r = matchPatternList([k.arg], conn.host || conn.addr);
				break;
			case 'address':
				r = addrIn(k.arg, conn.addr);
				break;
			case 'localaddress':
				r = conn.laddr ? addrIn(k.arg, conn.laddr) : null;
				break;
			case 'localport':
				r = conn.lport ? k.arg.split(',').includes(conn.lport) : null;
				break;
			default:
				r = null;
		}
		if (r !== true) return r;
	}
	return true;
}

export type SValue = { key: string; values: string[]; from: SEntry[]; viaMatch: boolean };
export type SResolved = { conn: Conn; values: Map<string, SValue>; matched: MatchCtx[]; ignored: { entry: SEntry; winner: SEntry }[]; unknownMatch: MatchCtx[] };

export function resolve(flat: Flat, conn: Conn): SResolved {
	const matched: MatchCtx[] = [];
	const unknownMatch: MatchCtx[] = [];
	for (const m of flat.matches) {
		const r = matchCtx(m, conn);
		if (r) matched.push(m);
		else if (r === null) unknownMatch.push(m);
	}
	const values = new Map<string, SValue>();
	const ignored: SResolved['ignored'] = [];
	const glob = new Map<string, SValue>();
	const mat = new Map<string, SValue>();
	for (const e of flat.entries) {
		const k = ALIAS[e.keyLc] ?? e.keyLc;
		if (SILENT.has(k)) continue;
		if (e.ctx && !matched.includes(e.ctx)) continue;
		const target = e.ctx ? mat : glob;
		const v = target.get(k);
		const val = e.args.join(' ');
		if (!v) target.set(k, { key: NAME[k] ?? e.key, values: [val], from: [e], viaMatch: !!e.ctx });
		else if (MULTI.has(k)) (v.values.push(val), v.from.push(e));
		else ignored.push({ entry: e, winner: v.from[0] });
	}
	for (const [k, v] of glob) values.set(k, v);
	for (const [k, v] of mat) {
		const g = values.get(k);
		if (g && !MULTI.has(k)) ignored.push({ entry: g.from[0], winner: v.from[0] });
		values.set(k, v);
	}
	return { conn, values, matched, ignored, unknownMatch };
}

/** 적용되는 값 (없으면 기본값). sshd -T 와 같은 꼴로 줄인 값 */
export function effective(r: SResolved, key: string): string | undefined {
	const v = r.values.get(key)?.values;
	if (!v) return DEFAULTS[key];
	return MULTI.has(key) ? v.join(' ') : v[0];
}

/** sshd -T 표기로 바꾸기 (시험·비교용) */
export function normalize(key: string, value: string): string {
	const v = value.trim();
	if (key === 'permitrootlogin') return /^(prohibit-password|without-password)$/i.test(v) ? 'without-password' : v.toLowerCase();
	if (key === 'allowtcpforwarding') return v.toLowerCase() === 'all' ? 'yes' : v.toLowerCase();
	if (/^(clientaliveinterval|logingracetime)$/.test(key)) return String(seconds(v));
	if (/^(yes|no|local|remote|clientspecified|any|none)$/i.test(v)) return v.toLowerCase();
	return v;
}
/** 5m, 1h30m 같은 시간 → 초 */
export function seconds(v: string): number {
	let t = 0;
	for (const m of v.matchAll(/(\d+)([smhdw]?)/gi)) t += +m[1] * ({ '': 1, s: 1, m: 60, h: 3600, d: 86400, w: 604800 } as Record<string, number>)[m[2].toLowerCase()];
	return t;
}

const yes = (r: SResolved, k: string) => /^(yes|all)$/i.test(effective(r, k) ?? '');
const where = (e: SEntry) => `${short(e.file)} ${e.n}번 줄`;
export const short = (p: string) => (p === MAIN ? 'sshd_config' : p.replace(/^\/etc\/ssh\//, ''));

/** 약한 알고리즘 이름 */
const WEAK: [RegExp, string][] = [
	[/(^|[,+^-])(?:[\w-]*-cbc|3des[\w-]*|arcfour\w*|blowfish[\w-]*|cast128[\w-]*)/i, 'CBC·3DES·RC4 암호'],
	[/hmac-md5|hmac-sha1|umac-64|hmac-ripemd/i, 'MD5·SHA-1·64비트 MAC'],
	[/diffie-hellman-group1-sha1|diffie-hellman-group14-sha1|diffie-hellman-group-exchange-sha1/i, 'SHA-1 키 교환'],
	[/(^|[,+^])ssh-(rsa|dss)(,|$)/i, 'SHA-1 서명(ssh-rsa)·DSA']
];

/** 점검. conn 은 지금 보는 접속 (적용 값 점검에 쓴다) */
export function lint(flat: Flat, conn: Conn): SLint[] {
	const out: SLint[] = [];
	const r = resolve(flat, conn);
	const rRoot = resolve(flat, { ...conn, user: 'root', groups: ['root'] });
	if (!flat.dump) {
		for (const e of flat.entries) {
			const at = { file: e.file, n: e.n };
			if (DEPRECATED[e.keyLc]) out.push({ level: 'warning', ...at, title: `${e.key}: 없어졌거나 옛 이름`, detail: DEPRECATED[e.keyLc] });
			else if (!KNOWN.has(e.keyLc)) {
				const near = [...KNOWN].find((k) => lev(k, e.keyLc) <= 2);
				out.push({ level: 'error', ...at, title: `모르는 옵션 ${e.key}`, detail: `sshd 가 "Bad configuration option" 으로 시작하지 않습니다${near ? ` (혹시 ${NAME[near] ?? near}?)` : ''}. 재시작 전에 sshd -t 로 확인하세요.` });
			}
			if (e.ctx && KNOWN.has(e.keyLc) && !IN_MATCH.has(e.keyLc) && !DEPRECATED[e.keyLc])
				out.push({ level: 'error', ...at, title: `${e.key} 는 Match 블록 안에서 못 씀`, detail: `${short(e.ctx.file)} ${e.ctx.n}번 줄 ${e.ctx.raw} 블록 안에 있습니다. Match 는 다음 Match 나 파일 끝까지 이어지므로(들여쓰기는 의미 없음) 이 줄은 Match 에 속하고, sshd 는 "Directive '${e.key}' is not allowed within a Match block" 으로 시작하지 않습니다. 전역 설정은 첫 Match 위로 옮기세요.` });
		}
		// Match 아래에 들여쓰기 없이 덧붙인 줄 (Match 에서 쓸 수는 있지만 전역으로 생각했을 것)
		for (const m of flat.matches) {
			const inBlock = flat.entries.filter((e) => e.ctx === m);
			const firstIndented = inBlock[0]?.indented;
			const stray = inBlock.filter((e, i) => i > 0 && firstIndented && !e.indented && IN_MATCH.has(e.keyLc));
			if (stray.length)
				out.push({ level: 'warning', file: stray[0].file, n: stray[0].n, title: `들여쓰기 없는 줄이 ${m.raw} 블록 안에 있음`, detail: `${stray.map((e) => `${e.n}번 줄 ${e.key}`).join(', ')} 는 전역 설정처럼 보이지만 ${m.n}번 줄 Match 에 맞는 접속에만 적용됩니다. 전역으로 쓰려면 첫 Match 위로 옮기세요.` });
		}
		// 같은 옵션, 다른 값: 뒤의 것은 무시됨 (특히 Include 조각이 본문을 이기는 경우)
		const firstGlobal = new Map<string, SEntry>();
		for (const e of flat.entries) {
			const k = ALIAS[e.keyLc] ?? e.keyLc;
			if (e.ctx || MULTI.has(k) || SILENT.has(k)) continue;
			const w = firstGlobal.get(k);
			if (!w) firstGlobal.set(k, e);
			else if (w.args.join(' ').toLowerCase() !== e.args.join(' ').toLowerCase()) {
				const other = w.file !== e.file;
				out.push({
					level: 'warning',
					file: e.file,
					n: e.n,
					title: `${e.key} ${e.args.join(' ')} 는 무시됨`,
					detail: `${where(w)} 의 ${w.key} ${w.args.join(' ')} 가 먼저 읽혀 이깁니다 (sshd 는 처음 값을 씀).${other ? ` ${short(w.file)} 는 본문의 Include 자리에서 먼저 읽힙니다. cloud-init 이 만든 50-cloud-init.conf 의 PasswordAuthentication yes 가 흔한 경우입니다. 그 조각을 고치거나, 이름이 더 앞서는 조각(예: 00-hardening.conf)에 원하는 값을 두세요.` : ' 아래 줄을 지우거나 위 줄을 고치세요.'}`
				});
			}
		}
		// Include
		for (const inc of flat.includes)
			if (!inc.hits.length)
				out.push({ level: 'info', file: inc.file, n: inc.n, title: `Include ${inc.pattern}: 붙여 넣은 파일 중 맞는 것 없음`, detail: `그 디렉터리에 파일이 있다면 함께 붙여 넣으세요: sudo head -n 1000 /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf. 조각이 본문보다 먼저 적용되는 일이 많습니다.` });
		for (const u of flat.unused)
			out.push({ level: 'warning', file: u, title: `${short(u)} 는 읽히지 않음`, detail: `본문의 어느 Include 에도 걸리지 않습니다. 본문 맨 위에 Include /etc/ssh/sshd_config.d/*.conf 가 있어야 합니다 (OpenSSH 8.2 미만 — RHEL 8·Amazon Linux 2 — 는 Include 자체를 모름).` });
		const ports = flat.entries.filter((e) => e.keyLc === 'port' && !e.ctx);
		if (new Set(ports.map((e) => e.file)).size > 1)
			out.push({ level: 'info', file: ports[1].file, n: ports[1].n, title: `Port 가 여러 파일에 (${ports.map((e) => e.args[0]).join(', ')})`, detail: 'Port 는 덮어쓰지 않고 쌓입니다. 모든 포트에서 받습니다. 포트를 바꾸려던 것이면 다른 쪽 Port 줄을 지우세요.' });
	}
	// 적용되는 값으로 보는 점검
	const at = (k: string) => {
		const e = r.values.get(k)?.from[0];
		return e && !flat.dump ? { file: e.file, n: e.n } : {};
	};
	const who = `${conn.user}@${conn.addr}`;
	const root = normalize('permitrootlogin', effective(rRoot, 'permitrootlogin') ?? '');
	if (root === 'yes') out.push({ level: 'warning', ...at('permitrootlogin'), title: 'PermitRootLogin yes', detail: 'root 가 비밀번호로도 로그인할 수 있습니다. 무차별 대입의 첫 표적입니다. 키로만 받으려면 prohibit-password, 막으려면 no (그 전에 sudo 되는 계정으로 접속되는지 먼저 확인).' });
	const pw = yes(r, 'passwordauthentication');
	const kbd = yes(r, 'kbdinteractiveauthentication');
	const pam = yes(r, 'usepam');
	if (yes(r, 'permitemptypasswords') && (pw || (kbd && pam))) out.push({ level: 'error', ...at('permitemptypasswords'), title: 'PermitEmptyPasswords yes', detail: '비밀번호가 빈 계정은 아무 입력 없이 로그인됩니다. no 로 두세요.' });
	if (pw) {
		const v = r.values.get('passwordauthentication');
		out.push({ level: 'info', ...at('passwordauthentication'), title: `비밀번호 로그인 켜짐 (${who})`, detail: v ? `${where(v.from[0])} 에서 정했습니다${v.viaMatch ? ' (Match 블록)' : ''}. 인터넷에 열린 서버면 끄고 키로만 받으세요.` : '설정한 줄이 없어 기본값(yes)입니다. 끄려면 PasswordAuthentication no.' });
	} else if (kbd && pam)
		out.push({ level: 'warning', ...at('kbdinteractiveauthentication'), title: 'PasswordAuthentication no 인데 비밀번호 로그인이 여전히 됨', detail: `KbdInteractiveAuthentication 이 yes${r.values.get('kbdinteractiveauthentication') ? '' : '(기본값)'} 이고 UsePAM yes 라 PAM 이 "Password:" 를 물어 봅니다. KbdInteractiveAuthentication no 도 함께 두세요.` });
	const pub = yes(r, 'pubkeyauthentication');
	if (!pub && !pw && !(kbd && pam) && !/gssapi|hostbased/.test(effective(r, 'authenticationmethods') ?? '')) out.push({ level: 'error', ...at('pubkeyauthentication'), title: `로그인 방법이 없음 (${who})`, detail: '공개키·비밀번호·키보드 입력 인증이 모두 꺼졌습니다. 이 접속은 로그인할 수 없습니다.' });
	if (/^no$/i.test(effective(r, 'strictmodes') ?? '')) out.push({ level: 'warning', ...at('strictmodes'), title: 'StrictModes no', detail: '홈·.ssh·authorized_keys 를 다른 사람이 쓸 수 있어도 받아들입니다. 권한 문제는 chmod 700 ~/.ssh, 600 authorized_keys 로 고치고 yes 로 두세요.' });
	const tries = +(effective(r, 'maxauthtries') ?? 6);
	if (tries > 10) out.push({ level: 'warning', ...at('maxauthtries'), title: `MaxAuthTries ${tries}`, detail: '연결 하나에서 비밀번호를 그만큼 시도할 수 있습니다. 6 이하를 권합니다.' });
	else if (tries < 3) out.push({ level: 'info', ...at('maxauthtries'), title: `MaxAuthTries ${tries}`, detail: '에이전트에 키가 여러 개면 맞는 키를 내기 전에 "Too many authentication failures" 로 끊깁니다. 클라이언트에 IdentitiesOnly yes 가 필요합니다.' });
	if (yes(r, 'usedns')) out.push({ level: 'info', ...at('usedns'), title: 'UseDNS yes', detail: '접속마다 클라이언트 주소의 역방향 DNS 를 찾습니다. DNS 가 느리면 로그인 직전에 수 초~수십 초 멈춥니다.' });
	if (yes(r, 'x11forwarding')) out.push({ level: 'info', ...at('x11forwarding'), title: 'X11Forwarding yes', detail: 'GUI 프로그램을 쓰지 않는 서버면 no 로 두세요 (Debian·Ubuntu 기본 설정 파일이 yes 로 켭니다).' });
	if (/^yes$/i.test(effective(r, 'permittunnel') ?? '')) out.push({ level: 'info', ...at('permittunnel'), title: 'PermitTunnel yes', detail: 'ssh -w 로 tun 장치(VPN 같은 망 연결)를 만들 수 있습니다.' });
	const fwd = normalize('allowtcpforwarding', effective(r, 'allowtcpforwarding') ?? 'yes');
	if (yes(r, 'disableforwarding')) out.push({ level: 'info', ...at('disableforwarding'), title: `DisableForwarding yes (${who})`, detail: 'ssh -L·-R·-D, ProxyJump 로 이 서버를 거치는 접속, 에이전트·X11 포워딩이 모두 안 됩니다.' });
	else if (fwd === 'no') out.push({ level: 'info', ...at('allowtcpforwarding'), title: `TCP 포워딩 꺼짐 (${who})`, detail: 'ssh -L·-R·-D 터널과, 이 서버를 점프 호스트로 쓰는 ProxyJump(-J)가 "administratively prohibited" 로 실패합니다. Alpine 기본 설정이 이렇습니다.' });
	const gp = normalize('gatewayports', effective(r, 'gatewayports') ?? 'no');
	if (gp === 'yes') out.push({ level: 'warning', ...at('gatewayports'), title: 'GatewayPorts yes', detail: 'ssh -R 로 연 포트가 클라이언트가 무엇을 적든 모든 주소(0.0.0.0)에서 열립니다. 필요한 경우만 clientspecified 로 두고 -R 에 주소를 적게 하세요.' });
	const users = r.values.get('allowusers'),
		groups = r.values.get('allowgroups');
	if (users || groups) {
		const okU = users ? users.values.join(' ').split(/\s+/).some((p) => { const [u, h] = p.split('@'); return matchPatternList([u], conn.user) && (!h || addrIn(h, conn.addr) !== false); }) : true;
		const okG = groups ? groups.values.join(' ').split(/\s+/).some((p) => conn.groups.some((g) => matchPatternList([p], g))) : true;
		const allowed = okU && okG;
		out.push({ level: allowed ? 'info' : 'warning', ...at(users ? 'allowusers' : 'allowgroups'), title: `${users ? 'AllowUsers' : 'AllowGroups'} 로 제한됨 — ${who} ${allowed ? '허용' : '거부'}`, detail: `목록에 없는 계정은 키가 맞아도 "User … not allowed because not listed in ${users ? 'AllowUsers' : 'AllowGroups'}" 로 거부됩니다${allowed ? '' : '. 지금 보는 접속이 그렇습니다'}. 바꾸기 전에 내 계정이 목록에 있는지 확인하세요.` });
	}
	const deny = r.values.get('denyusers');
	if (deny && deny.values.join(' ').split(/\s+/).some((p) => matchPatternList([p.split('@')[0]], conn.user))) out.push({ level: 'warning', ...at('denyusers'), title: `DenyUsers 가 ${conn.user} 를 막음`, detail: `${where(deny.from[0])}.` });
	const chroot = effective(r, 'chrootdirectory');
	if (chroot && chroot !== 'none') out.push({ level: 'info', ...at('chrootdirectory'), title: `ChrootDirectory ${chroot}`, detail: '그 디렉터리와 위의 모든 디렉터리가 root 소유이고 그룹·다른 사람이 쓸 수 없어야 합니다. 아니면 로그인 직후 "bad ownership or modes for chroot directory" 로 끊깁니다. 쓸 곳은 그 아래에 계정 소유 디렉터리를 따로 만드세요.' });
	for (const k of ['ciphers', 'macs', 'kexalgorithms', 'hostkeyalgorithms', 'pubkeyacceptedalgorithms']) {
		const v = r.values.get(k);
		if (!v) continue;
		const val = v.values[0];
		if (val.startsWith('-')) continue;
		const bad = WEAK.filter(([re]) => re.test(val)).map(([, l]) => l);
		if (bad.length) out.push({ level: 'warning', ...at(k), title: `${v.key} 에 약한 알고리즘 (${bad.join(', ')})`, detail: `${val}. 오래된 클라이언트 때문에 켰다면 그 클라이언트를 바꾸고 지우세요. 기본값을 그대로 쓰는 것이 가장 안전합니다.` });
	}
	for (const e of flat.entries.filter((x) => x.keyLc === 'hostkey' && /dsa_key/.test(x.args[0] ?? '') && !/ecdsa/.test(x.args[0])))
		out.push({ level: 'warning', file: e.file, n: e.n, title: 'DSA 호스트 키', detail: 'OpenSSH 10.0 에서 DSA 가 없어져 읽지 못합니다. 지우세요.' });
	const port = (effective(r, 'port') ?? '22').split(' ');
	if (!flat.dump && port.some((p) => p !== '22'))
		out.push({ level: 'info', ...at('port'), title: `Port ${port.join(', ')}`, detail: '포트를 바꾸면 방화벽(ufw·firewalld·보안 그룹)도 열어야 합니다. RHEL 계열은 SELinux 에 등록(semanage port -a -t ssh_port_t -p tcp 포트), Ubuntu 22.10 이후는 ssh.socket 이 포트를 잡으므로 systemctl daemon-reload 후 ssh.socket 을 다시 시작해야 합니다.' });
	for (const m of r.unknownMatch) out.push({ level: 'info', file: m.file, n: m.n, title: `${m.raw}: 판단 못 함`, detail: '이 조건은 브라우저에서 알 수 없어(LocalAddress·LocalPort 미입력, RDomain 등) 맞지 않는 것으로 보았습니다.' });
	const lvl = { error: 0, warning: 1, info: 2 };
	return out.sort((a, b) => lvl[a.level] - lvl[b.level] || (a.file ?? '').localeCompare(b.file ?? '') || (a.n ?? 0) - (b.n ?? 0));
}

function lev(a: string, b: string): number {
	if (Math.abs(a.length - b.length) > 2) return 9;
	const d = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let prev = d[0];
		d[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const t = d[j];
			d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = t;
		}
	}
	return d[b.length];
}

/** 접속 입력의 후보: 설정에 나온 계정·그룹·주소 */
export function suggestions(flat: Flat): { users: string[]; groups: string[]; addrs: string[] } {
	const users = new Set<string>(),
		groups = new Set<string>(),
		addrs = new Set<string>();
	const plain = (s: string) => !/[*?!]/.test(s) && s;
	for (const m of flat.matches)
		for (const c of m.criteria)
			for (const p of c.arg.split(',')) {
				if (c.name === 'user' && plain(p)) users.add(p);
				if (c.name === 'group' && plain(p)) groups.add(p);
				if (c.name === 'address' && !p.startsWith('!')) addrs.add(p.replace(/\/\d+$/, '').replace(/\.0$/, '.10'));
			}
	for (const e of flat.entries) {
		if (e.keyLc === 'allowusers') e.args.forEach((a) => plain(a.split('@')[0]) && users.add(a.split('@')[0]));
		if (e.keyLc === 'allowgroups') e.args.forEach((a) => plain(a) && groups.add(a));
	}
	return { users: [...users], groups: [...groups], addrs: [...addrs] };
}

// ── 만들기: sshd_config.d 강화 조각 ──

export type Harden = {
	/** 조각 파일 이름 (sshd_config.d 안). 이름 순서로 읽으므로 50-cloud-init.conf 보다 앞서야 이긴다 */
	fileName: string;
	port: number;
	rootLogin: 'no' | 'prohibit-password' | 'keep';
	/** 비밀번호 로그인: 끔, 사내망 주소에서만, 그대로 */
	password: 'no' | 'lan' | 'keep';
	lan: string;
	allowUsers: string;
	allowGroups: string;
	tcpForwarding: 'no' | 'local' | 'yes';
	gatewayPorts: 'no' | 'clientspecified';
	agentForwarding: boolean;
	x11: boolean;
	sftpGroup: string;
	maxAuthTries: number;
	loginGraceTime: number;
	/** 응답 없는 클라이언트를 끊을 때까지 (초, 0 = 안 씀) */
	clientAlive: number;
	crypto: boolean;
};
export const HARDEN_DEFAULTS: Harden = { fileName: '00-hardening.conf', port: 22, rootLogin: 'no', password: 'no', lan: '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16', allowUsers: '', allowGroups: '', tcpForwarding: 'local', gatewayPorts: 'no', agentForwarding: false, x11: false, sftpGroup: '', maxAuthTries: 4, loginGraceTime: 30, clientAlive: 300, crypto: true };

export function buildHardening(o: Harden): string {
	const L: string[] = [`# /etc/ssh/sshd_config.d/${o.fileName}`, '# sshd 는 같은 옵션의 처음 값을 씁니다. 이 파일은 이름 순서로 50-cloud-init.conf 등보다 먼저 읽혀 이깁니다.', ''];
	if (o.port !== 22) L.push(`# 본문에 주석 없는 Port 줄이 있으면 두 포트 모두 열립니다 (Port 는 쌓임)`, `Port ${o.port}`, '');
	L.push('# 인증');
	if (o.rootLogin !== 'keep') L.push(`PermitRootLogin ${o.rootLogin}`);
	L.push('PubkeyAuthentication yes');
	if (o.password !== 'keep') L.push('PasswordAuthentication no', '# UsePAM yes 면 이것도 꺼야 비밀번호를 묻지 않습니다', 'KbdInteractiveAuthentication no');
	L.push('PermitEmptyPasswords no');
	if (o.maxAuthTries) L.push(`MaxAuthTries ${o.maxAuthTries}`);
	if (o.loginGraceTime) L.push(`LoginGraceTime ${o.loginGraceTime}`);
	const users = o.allowUsers.trim().split(/[\s,]+/).filter(Boolean);
	const groups = o.allowGroups.trim().split(/[\s,]+/).filter(Boolean);
	if (o.sftpGroup.trim() && groups.length && !groups.includes(o.sftpGroup.trim())) groups.push(o.sftpGroup.trim());
	if (users.length) L.push(`AllowUsers ${users.join(' ')}`);
	if (groups.length) L.push(`AllowGroups ${groups.join(' ')}`);
	L.push('', '# 포워딩');
	L.push(`AllowTcpForwarding ${o.tcpForwarding}`);
	if (o.tcpForwarding !== 'no' && o.tcpForwarding !== 'local') L.push(`GatewayPorts ${o.gatewayPorts}`);
	L.push(`AllowAgentForwarding ${o.agentForwarding ? 'yes' : 'no'}`);
	L.push(`X11Forwarding ${o.x11 ? 'yes' : 'no'}`);
	if (o.clientAlive) {
		const iv = o.clientAlive >= 120 ? 60 : Math.max(15, Math.round(o.clientAlive / 3));
		L.push('', `# 응답 없는 연결을 약 ${o.clientAlive}초 뒤 끊기`, `ClientAliveInterval ${iv}`, `ClientAliveCountMax ${Math.max(1, Math.round(o.clientAlive / iv))}`);
	}
	if (o.crypto) {
		L.push('', '# 기본 목록에서 오래된 알고리즘만 뺍니다 (- 는 OpenSSH 7.x 부터, 버전이 달라도 그대로 동작)');
		L.push('Ciphers -*-cbc', 'MACs -*-sha1*,hmac-md5*,umac-64*', 'KexAlgorithms -*-sha1', 'HostKeyAlgorithms -ssh-rsa,ssh-dss*', 'PubkeyAcceptedAlgorithms -ssh-rsa,ssh-dss*');
	}
	// 아래부터 Match: Include 한 파일 안의 Match 는 이 파일 끝에서 끝난다 (본문으로 새지 않음)
	if (o.password === 'lan' && o.lan.trim()) L.push('', `# 사내망에서만 비밀번호 허용 (Match 는 이 파일 끝까지)`, `Match Address ${o.lan.trim().replace(/\s+/g, '')}`, '    PasswordAuthentication yes');
	if (o.sftpGroup.trim()) {
		L.push('', `# ${o.sftpGroup.trim()} 그룹은 SFTP 만 (셸·포워딩 없음, 자기 디렉터리에 가둠)`, `Match Group ${o.sftpGroup.trim()}`, '    ChrootDirectory /srv/sftp/%u', '    ForceCommand internal-sftp', '    AllowTcpForwarding no', '    X11Forwarding no', '    PermitTTY no');
	}
	return L.join('\n') + '\n';
}

export type Os = 'debian' | 'rhel' | 'alpine';
export type Step = { title: string; cmd?: string; note?: string };
/** 적용 순서: 파일 넣기 → Include 확인 → sshd -t → 실제 값 확인 → 다시 읽기 → 새 창에서 접속 확인 */
export function applySteps(o: Harden, os: Os, conf: string): Step[] {
	const f = `/etc/ssh/sshd_config.d/${o.fileName}`;
	const svc = os === 'debian' ? 'ssh' : 'sshd';
	const S: Step[] = [];
	S.push({ title: '지금 접속한 창은 끝까지 닫지 마세요', note: '설정이 잘못되어도 이 세션은 유지됩니다. 확인은 새 터미널에서 합니다.' });
	if (o.password !== 'keep') S.push({ title: '키로 접속되는지 먼저 확인', cmd: 'ssh -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no 계정@서버 true && echo 키 로그인 OK', note: '비밀번호를 끄기 전에 내 공개키가 ~/.ssh/authorized_keys 에 있어야 합니다.' });
	if (o.rootLogin === 'no') S.push({ title: 'sudo 되는 일반 계정이 있는지 확인', cmd: 'sudo -l -U 계정' });
	S.push({ title: '조각 파일 넣기', cmd: `sudo tee ${f} > /dev/null <<'EOF'\n${conf}EOF` });
	S.push({
		title: '본문 맨 위에 Include 가 있는지 확인',
		cmd: `grep -n '^Include' /etc/ssh/sshd_config || sudo sed -i '1i Include /etc/ssh/sshd_config.d/*.conf' /etc/ssh/sshd_config`,
		note: os === 'rhel' ? 'RHEL 9·Rocky 9·Amazon Linux 2023 은 기본으로 있습니다. OpenSSH 8.2 미만(RHEL 8·Amazon Linux 2)은 Include 를 모르므로 조각 내용을 /etc/ssh/sshd_config 맨 위에 직접 넣으세요.' : 'Include 가 맨 위에 있어야 조각이 본문보다 먼저 읽혀 이깁니다.'
	});
	if (o.sftpGroup.trim()) S.push({ title: `SFTP 전용 그룹과 디렉터리`, cmd: `sudo groupadd -f ${o.sftpGroup.trim()}\n# 계정마다: root 소유 /srv/sftp/계정 아래에 쓸 수 있는 upload 디렉터리\nsudo mkdir -p /srv/sftp/계정/upload && sudo chown root:root /srv/sftp /srv/sftp/계정 && sudo chmod 755 /srv/sftp /srv/sftp/계정 && sudo chown 계정: /srv/sftp/계정/upload\nsudo usermod -aG ${o.sftpGroup.trim()} 계정` });
	S.push({ title: '문법 검사 (아무것도 안 나오면 통과)', cmd: 'sudo sshd -t' });
	S.push({ title: '실제로 적용되는 값 확인', cmd: `sudo sshd -T -C user=$USER,host=$(hostname),addr=203.0.113.10 | grep -Ei '^(port|permitrootlogin|passwordauthentication|kbdinteractiveauthentication|allowtcpforwarding|allowusers|allowgroups|maxauthtries) '`, note: '위 결과를 읽기 탭에 붙여 넣어도 됩니다. 사내망 예외가 있으면 addr 를 사내 주소로 바꿔 한 번 더 보세요.' });
	if (o.port !== 22) {
		if (os === 'rhel') S.push({ title: 'SELinux·방화벽에 새 포트 열기', cmd: `sudo semanage port -a -t ssh_port_t -p tcp ${o.port}\nsudo firewall-cmd --permanent --add-port=${o.port}/tcp && sudo firewall-cmd --reload` });
		else if (os === 'debian') S.push({ title: '방화벽에 새 포트 열기', cmd: `sudo ufw allow ${o.port}/tcp`, note: '클라우드라면 보안 그룹에도 여세요.' });
		else S.push({ title: '방화벽·보안 그룹에 새 포트 열기', note: `${o.port}/tcp` });
	}
	if (os === 'debian')
		S.push({ title: '다시 읽기', cmd: o.port !== 22 ? `sudo systemctl daemon-reload\nsudo systemctl restart ssh.socket 2>/dev/null || sudo systemctl restart ssh` : 'sudo systemctl reload ssh', note: o.port !== 22 ? 'Ubuntu 22.10 이후는 ssh.socket 이 포트를 잡습니다. daemon-reload 가 sshd_config 의 Port 를 읽어 소켓을 다시 만듭니다.' : undefined });
	else if (os === 'rhel') S.push({ title: '다시 읽기', cmd: 'sudo systemctl reload sshd' });
	else S.push({ title: '다시 읽기', cmd: 'sudo rc-service sshd reload' });
	S.push({ title: '새 터미널에서 접속 확인', cmd: `ssh ${o.port !== 22 ? `-p ${o.port} ` : ''}계정@서버`, note: '안 되면 열어 둔 세션에서 조각 파일을 지우고(sudo rm ' + f + ') 다시 읽으면 원래대로 돌아갑니다.' });
	return S;
}
