// SSH 터널(-L·-R·-D, -J) 만들기와 풀어 보기.
// 폼 값 → ssh 명령, ~/.ssh/config 블록, systemd 서비스, autossh 명령. 붙여 넣은 ssh·autossh 명령 → 폼 값.
// 포워딩마다 "누가 어느 주소에서 기다리고, 연결이 어디를 지나 누가 목적지에 접속하는지"와 서버 쪽 조건을 풀어 준다.
// 규칙은 ssh(1)·sshd_config(5) 와 tests/docker/ssh.test.mjs 에서 실제 sshd 로 확인한 동작을 따른다:
//  - -L 의 목적지는 마지막 SSH 서버가 접속한다 (localhost = 그 서버 자신). -R 의 목적지는 내 PC 가 접속한다.
//  - -L 은 bind 주소가 없으면 내 PC 의 localhost 만 (-g 나 0.0.0.0 이면 모든 주소).
//  - -R 은 서버 GatewayPorts 가 no(기본)면 무엇을 적어도 서버의 localhost 에만 열린다.
//  - -J 점프 호스트도 다음 호스트로 가는 TCP 포워딩(direct-tcpip)을 허용해야 한다.

export type FwdKind = 'L' | 'R' | 'D';
export type Forward = { kind: FwdKind; bind: string; port: string; host: string; hostPort: string };
export type Tunnel = {
	user: string;
	host: string;
	port: string;
	identity: string;
	/** 점프 호스트 (user@host:port), 거치는 순서 */
	jumps: string[];
	forwards: Forward[];
	/** -N: 원격 명령 없이 포워딩만 */
	noShell: boolean;
	/** -f: 인증 뒤 백그라운드로 */
	background: boolean;
	exitOnFailure: boolean;
	/** ServerAliveInterval (초, 0 = 안 씀) */
	keepAlive: number;
	/** -g: -L 포트를 다른 컴퓨터에도 열기 */
	gateway: boolean;
	/** ~/.ssh/config 의 Host 이름 */
	alias: string;
	/** 원격 명령 (붙여 넣은 명령에 있던 것) */
	command: string;
	/** 이 도구가 다루지 않는 옵션 (그대로 붙인다) */
	extra: string[];
};

export const EMPTY: Tunnel = { user: '', host: '', port: '22', identity: '', jumps: [], forwards: [], noShell: true, background: false, exitOnFailure: true, keepAlive: 30, gateway: false, alias: '', command: '', extra: [] };

export type Preset = { id: string; label: string; desc: string; t: Partial<Tunnel> };
export const PRESETS: Preset[] = [
	{ id: 'db', label: '사설망 DB 접속', desc: '배스천 서버를 거쳐 내 PC 의 15432 로 사설망 PostgreSQL 에 접속', t: { user: 'ops', host: 'bastion.example.com', forwards: [{ kind: 'L', bind: '', port: '15432', host: 'db.internal', hostPort: '5432' }], alias: 'db-tunnel' } },
	{ id: 'admin', label: '서버 안에서만 열린 화면', desc: '서버의 localhost:8080 (관리 콘솔·Actuator 등)을 내 브라우저로', t: { user: 'deploy', host: 'app.example.com', forwards: [{ kind: 'L', bind: '', port: '8080', host: 'localhost', hostPort: '8080' }], alias: 'app-admin' } },
	{ id: 'jump', label: '점프 호스트 두 번', desc: '-J 로 배스천 → 내부 서버를 거쳐 Redis 에 접속', t: { user: 'deploy', host: 'app1.internal', jumps: ['ops@bastion.example.com:2222'], forwards: [{ kind: 'L', bind: '', port: '16379', host: 'redis.internal', hostPort: '6379' }], alias: 'redis-tunnel' } },
	{ id: 'reverse', label: '내 PC 를 서버에 공개 (-R)', desc: '내 PC 의 개발 서버(localhost:3000)를 서버의 8080 으로', t: { user: 'deploy', host: 'dev.example.com', forwards: [{ kind: 'R', bind: '', port: '8080', host: 'localhost', hostPort: '3000' }], alias: 'expose-dev' } },
	{ id: 'socks', label: 'SOCKS 프록시 (-D)', desc: '브라우저·curl 의 요청을 서버를 통해 내보내기', t: { user: 'ops', host: 'bastion.example.com', forwards: [{ kind: 'D', bind: '', port: '1080', host: '', hostPort: '' }], alias: 'socks' } }
];

// ── 문자열 ↔ 포워딩 ──

/** [bind:]port:host:hostport 같은 명세를 콜론으로 나눈다. [IPv6] 는 한 덩어리, / 로 나눠 쓴 옛 문법도 받는다 */
function splitSpec(s: string): string[] {
	const out: string[] = [];
	let cur = '',
		br = false;
	const sep = s.includes(':') || s.includes('[') ? ':' : '/';
	for (const c of s) {
		if (c === '[') br = true;
		else if (c === ']') br = false;
		else if (c === sep && !br) {
			out.push(cur);
			cur = '';
			continue;
		}
		if (c !== '[' && c !== ']') cur += c;
	}
	out.push(cur);
	return out;
}
const isPath = (s: string) => s.startsWith('/');

export function parseForward(kind: FwdKind, spec: string): Forward | null {
	const p = splitSpec(spec.trim());
	const f: Forward = { kind, bind: '', port: '', host: '', hostPort: '' };
	if (kind === 'D' || (kind === 'R' && p.length <= 2 && !isPath(p[p.length - 1] ?? ''))) {
		// -D [bind:]port, -R [bind:]port (원격 SOCKS)
		if (p.length > 2) return null;
		if (p.length === 2) [f.bind, f.port] = p;
		else f.port = p[0];
		return f.port ? f : null;
	}
	if (p.length === 4) [f.bind, f.port, f.host, f.hostPort] = p;
	else if (p.length === 3) {
		// port:host:hostport, 또는 bind:port:/socket, 또는 /socket:host:hostport (unix 소켓)
		if (isPath(p[2])) [f.bind, f.port, f.host] = p;
		else [f.port, f.host, f.hostPort] = p;
	} else if (p.length === 2 && (isPath(p[0]) || isPath(p[1]))) [f.port, f.host] = p;
	else return null;
	return f.port && f.host ? f : null;
}

const br = (h: string) => (h.includes(':') && !h.startsWith('[') ? `[${h}]` : h);

/** -L·-R·-D 뒤에 붙는 명세 */
export function forwardSpec(f: Forward): string {
	const bind = f.bind ? `${br(f.bind)}:` : '';
	if (f.kind === 'D' || (f.kind === 'R' && !f.host)) return `${bind}${f.port}`;
	if (isPath(f.host)) return `${bind}${f.port}:${f.host}`;
	return `${bind}${f.port}:${br(f.host)}:${f.hostPort}`;
}
/** ~/.ssh/config 의 LocalForward 값 (듣는 곳과 목적지를 공백으로) */
export function forwardConfig(f: Forward): string {
	const bind = f.bind ? `${br(f.bind)}:` : '';
	if (f.kind === 'D' || (f.kind === 'R' && !f.host)) return `${bind}${f.port}`;
	if (isPath(f.host)) return `${bind}${f.port} ${f.host}`;
	return `${bind}${f.port} ${br(f.host)}:${f.hostPort}`;
}

// ── 셸 ──

// ~ 는 맨 앞에 두면 셸이 홈으로 풀어야 하므로 따옴표로 막지 않는다
const SAFE = /^~?[\w@%+=:,./[\]-]+$/;
export const q = (s: string) => (s === '' ? "''" : SAFE.test(s) && !/^\[|\]$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** 셸 명령 나누기: 따옴표, 백슬래시 줄 이음, 맨 앞 $ 프롬프트 */
export function tokenize(cmd: string): string[] {
	const s = cmd.replace(/\\\r?\n/g, ' ').replace(/^\s*[$#>]\s+/, '').trim();
	const out: string[] = [];
	let cur = '',
		has = false,
		qc = '';
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (qc) {
			if (c === qc) qc = '';
			else if (c === '\\' && qc === '"' && i + 1 < s.length) cur += s[++i];
			else cur += c;
		} else if (c === "'" || c === '"') ((qc = c), (has = true));
		else if (c === '\\' && i + 1 < s.length) ((cur += s[++i]), (has = true));
		else if (/\s/.test(c)) {
			if (has) out.push(cur);
			((cur = ''), (has = false));
		} else if ((c === ';' || c === '&' || c === '|') && !has) break;
		else ((cur += c), (has = true));
	}
	if (has) out.push(cur);
	return out;
}

const ARG_FLAGS = 'BbcDEeFIiJLlmOopPQRSWw';
const BOOL_FLAGS = '46AaCfGgKkMNnqsTtVvXxYy';

export type Parsed = { t: Tunnel; notes: string[] };

/** 붙여 넣은 ssh·autossh 명령 → 폼 값 */
export function parseCommand(cmd: string): Parsed | null {
	let a = tokenize(cmd);
	const notes: string[] = [];
	while (a[0] && /^(sudo|exec|nohup|command)$/.test(a[0])) a = a.slice(1);
	if (!a[0]) return null;
	let autossh = false;
	const prog = a[0].split('/').pop()!;
	if (prog === 'autossh') {
		autossh = true;
		a = a.slice(1);
		// autossh 의 -M 포트, -f 는 autossh 것
		const rest: string[] = [];
		for (let i = 0; i < a.length; i++) {
			if (a[i] === '-M') i++;
			else if (/^-M\d+$/.test(a[i])) continue;
			else rest.push(a[i]);
		}
		a = rest;
	} else if (prog === 'ssh' || prog === 'ssh.exe') a = a.slice(1);
	else return null;
	const t: Tunnel = { ...EMPTY, noShell: false, exitOnFailure: false, keepAlive: 0, forwards: [], jumps: [], extra: [] };
	let target = '';
	const rest: string[] = [];
	const opt = (k: string, v: string) => {
		const kl = k.toLowerCase();
		const yes = /^(yes|true)$/i.test(v);
		if (kl === 'localforward' || kl === 'remoteforward' || kl === 'dynamicforward') {
			const kind = kl[0].toUpperCase() as FwdKind;
			const f = parseForward(kind, v.trim().replace(/\s+/, ':'));
			if (f) t.forwards.push(f);
			else notes.push(`${k} ${v}: 읽지 못함`);
		} else if (kl === 'proxyjump') t.jumps.push(...v.split(',').filter((x) => x && x !== 'none'));
		else if (kl === 'port') t.port = v;
		else if (kl === 'user') t.user = v;
		else if (kl === 'identityfile') t.identity = v;
		else if (kl === 'exitonforwardfailure') t.exitOnFailure = yes;
		else if (kl === 'serveraliveinterval') t.keepAlive = +v || 0;
		else if (kl === 'gatewayports') t.gateway = yes;
		else if (kl === 'sessiontype' && v.toLowerCase() === 'none') t.noShell = true;
		else if (kl === 'forkafterauthentication') t.background = yes;
		else if (kl === 'serveralivecountmax' || kl === 'batchmode') {
			/* 만들 때 다시 붙인다 */
		} else t.extra.push('-o', `${k}=${v}`);
	};
	for (let i = 0; i < a.length; i++) {
		const x = a[i];
		if (target) {
			rest.push(x);
			continue;
		}
		if (x === '--') {
			target = a[++i] ?? '';
			continue;
		}
		if (!x.startsWith('-') || x === '-') {
			target = x;
			continue;
		}
		// -fNL 8080:… 처럼 붙여 쓴 것
		for (let j = 1; j < x.length; j++) {
			const c = x[j];
			if (ARG_FLAGS.includes(c)) {
				const v = j + 1 < x.length ? x.slice(j + 1) : (a[++i] ?? '');
				if (c === 'L' || c === 'R' || c === 'D') {
					const f = parseForward(c, v);
					if (f) t.forwards.push(f);
					else notes.push(`-${c} ${v}: 읽지 못함`);
				} else if (c === 'J') t.jumps.push(...v.split(',').filter(Boolean));
				else if (c === 'p') t.port = v;
				else if (c === 'l') t.user = v;
				else if (c === 'i') t.identity = v;
				else if (c === 'o') {
					const m = /^\s*([A-Za-z]+)\s*(?:=\s*|\s+)(.*)$/.exec(v);
					if (m) opt(m[1], m[2]);
				} else t.extra.push(`-${c}`, v);
				break;
			} else if (BOOL_FLAGS.includes(c)) {
				if (c === 'N') t.noShell = true;
				else if (c === 'f') t.background = true;
				else if (c === 'g') t.gateway = true;
				else if (c === 'v' || c === 'q' || c === 'T' || c === 'n' || c === 'C') {
					if (c === 'C') t.extra.push('-C');
				} else t.extra.push(`-${c}`);
			} else notes.push(`-${c}: 모르는 옵션`);
		}
	}
	if (autossh) {
		t.background = false;
		notes.push('autossh 명령입니다. 끊기면 다시 붙도록 systemd 서비스로 두는 방법도 아래에 있습니다.');
	}
	if (!target) return t.forwards.length ? { t, notes: [...notes, '접속할 호스트가 없습니다'] } : null;
	const u = /^ssh:\/\/(?:([^@/]+)@)?(\[[^\]]+\]|[^:/]+)(?::(\d+))?\/?$/.exec(target);
	if (u) {
		if (u[1]) t.user = u[1];
		t.host = u[2].replace(/^\[|\]$/g, '');
		if (u[3]) t.port = u[3];
	} else {
		const at = target.lastIndexOf('@');
		if (at > 0) t.user = target.slice(0, at);
		t.host = target.slice(at + 1);
	}
	t.command = rest.map(q).join(' ');
	t.alias = /^[\w.-]+$/.test(t.host) && !/\./.test(t.host) ? t.host + '-tunnel' : 'tunnel';
	return { t, notes };
}

// ── 만들기 ──

const dest = (t: Tunnel) => `${t.user ? t.user + '@' : ''}${t.host || '서버'}`;
const keepOpts = (t: Tunnel) => (t.keepAlive ? ['-o', `ServerAliveInterval=${t.keepAlive}`, '-o', 'ServerAliveCountMax=3'] : []);

function sshArgs(t: Tunnel, o: { background: boolean; batch?: boolean }): string[] {
	const a: string[] = [];
	if (o.background) a.push('-f');
	if (t.noShell) a.push('-N');
	if (t.gateway) a.push('-g');
	if (t.port && t.port !== '22') a.push('-p', t.port);
	if (t.identity) a.push('-i', t.identity);
	if (t.jumps.length) a.push('-J', t.jumps.join(','));
	for (const f of t.forwards) a.push(`-${f.kind}`, forwardSpec(f));
	if (t.exitOnFailure) a.push('-o', 'ExitOnForwardFailure=yes');
	a.push(...keepOpts(t));
	if (o.batch) a.push('-o', 'BatchMode=yes');
	a.push(...t.extra);
	a.push(dest(t));
	return a;
}

/** 여러 줄로 보기 좋게: 옵션과 값은 같은 줄, 길면 옵션마다 줄을 바꾼다. pre·tail 은 이미 셸 문법인 조각 */
function render(prog: string, args: string[], pre: string[] = [], tail = ''): string {
	const parts = [...pre];
	for (let i = 0; i < args.length; i++) {
		const x = args[i];
		if (/^-[A-Za-z]$/.test(x) && ARG_FLAGS.includes(x[1]) && i + 1 < args.length) parts.push(`${x} ${q(args[++i])}`);
		else parts.push(q(x));
	}
	if (tail) parts[parts.length - 1] += ' ' + tail;
	const one = [prog, ...parts].join(' ');
	if (one.length <= 100) return one;
	// 짧은 깃발(-f -N)은 첫 줄에, 나머지는 한 줄씩
	const head = [prog];
	let k = 0;
	while (k < parts.length && /^-[A-Za-z]$/.test(parts[k])) head.push(parts[k++]);
	return [head.join(' '), ...parts.slice(k)].join(' \\\n  ');
}
const tailOf = (t: Tunnel) => (t.command && !t.noShell ? t.command : '');

export function buildCommand(t: Tunnel): string {
	return render('ssh', sshArgs(t, { background: t.background }), [], tailOf(t));
}

export function buildAutossh(t: Tunnel): string {
	// autossh 는 -M 0 (자체 감시 포트 없이 ServerAlive 로 끊김 판단), -f 는 autossh 의 것
	const tt = { ...t, keepAlive: t.keepAlive || 30, exitOnFailure: true, noShell: true };
	return render('autossh', sshArgs(tt, { background: false }), ['-M 0', ...(t.background ? ['-f'] : [])]);
}

export function buildConfig(t: Tunnel): string {
	const L = [`Host ${t.alias || 'tunnel'}`];
	const add = (k: string, v: string) => L.push(`    ${k} ${v}`);
	add('HostName', t.host || '서버');
	if (t.user) add('User', t.user);
	if (t.port && t.port !== '22') add('Port', t.port);
	if (t.identity) ((add('IdentityFile', t.identity), add('IdentitiesOnly', 'yes')));
	if (t.jumps.length) add('ProxyJump', t.jumps.join(','));
	for (const f of t.forwards) add(f.kind === 'L' ? 'LocalForward' : f.kind === 'R' ? 'RemoteForward' : 'DynamicForward', forwardConfig(f));
	if (t.gateway) add('GatewayPorts', 'yes');
	if (t.exitOnFailure) add('ExitOnForwardFailure', 'yes');
	if (t.keepAlive) ((add('ServerAliveInterval', String(t.keepAlive)), add('ServerAliveCountMax', '3')));
	for (let i = 0; i < t.extra.length; i += 2) if (t.extra[i] === '-o') add(...(t.extra[i + 1].split('=') as [string, string]));
	return L.join('\n') + '\n';
}
/** config 를 쓸 때 치는 명령 */
export const configUsage = (t: Tunnel) => `ssh ${t.background ? '-f ' : ''}${t.noShell ? '-N ' : ''}${t.alias || 'tunnel'}`;

/** systemd 사용자 서비스 (끊기면 다시 붙음). 키는 암호 없는 키나 에이전트가 필요 */
export function buildSystemd(t: Tunnel): { path: string; unit: string; cmds: string } {
	const name = `ssh-tunnel-${(t.alias || 'tunnel').replace(/[^\w.-]/g, '-')}`;
	const tt = { ...t, keepAlive: t.keepAlive || 30, exitOnFailure: true, noShell: true, command: '' };
	// systemd 는 ~ 를 풀지 않는다: 홈은 %h
	const exec = ['/usr/bin/ssh', ...sshArgs(tt, { background: false, batch: true })].map((x, i) => (i ? q(x.replace(/^~\//, '%h/')) : x)).join(' ');
	const unit = `[Unit]
Description=SSH tunnel ${t.alias || dest(t)}
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${exec}
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`;
	const path = `~/.config/systemd/user/${name}.service`;
	const cmds = `mkdir -p ~/.config/systemd/user
# 위 내용을 ${path} 에 저장한 뒤
systemctl --user daemon-reload
systemctl --user enable --now ${name}
systemctl --user status ${name}
# 로그아웃해도 계속 돌게 (한 번만)
sudo loginctl enable-linger $USER`;
	return { path, unit, cmds };
}

// ── 풀어 보기 ──

export type Node = { label: string; sub?: string; role: 'app' | 'client' | 'jump' | 'server' | 'dest' | 'any'; listen?: boolean };
export type Link = { kind: 'tcp' | 'ssh'; label: string };
export type Note = { level: 'error' | 'warning' | 'info'; text: string };
export type Explained = { f: Forward; title: string; summary: string; nodes: Node[]; links: Link[]; notes: Note[]; server: string[]; check: { label: string; cmd: string }[]; use?: string };

const LOOP = /^(localhost|127\.\d+\.\d+\.\d+|::1|ip6-localhost)$/i;
const ALL = /^(\*|0\.0\.0\.0|::|)$/;
const USE: Record<string, (p: string) => string> = {
	'5432': (p) => `psql -h 127.0.0.1 -p ${p} -U 계정 DB이름`,
	'3306': (p) => `mysql -h 127.0.0.1 -P ${p} -u 계정 -p`,
	'6379': (p) => `redis-cli -h 127.0.0.1 -p ${p}`,
	'27017': (p) => `mongosh "mongodb://127.0.0.1:${p}"`,
	'1521': (p) => `jdbc:oracle:thin:@//127.0.0.1:${p}/서비스이름`,
	'9092': (p) => `kafka 는 브로커가 알려 주는 주소(advertised.listeners)로 다시 접속하므로 터널 하나로는 부족합니다 (127.0.0.1:${p})`,
	'22': (p) => `ssh -p ${p} 계정@127.0.0.1`
};
const portNum = (p: string) => (/^\d+$/.test(p) ? +p : NaN);

/** 포워딩 하나를 풀어 설명 */
export function explain(t: Tunnel, f: Forward): Explained {
	const server = t.host || '서버';
	const hops: Node[] = [...t.jumps.map((j) => ({ label: j.replace(/^[^@]+@/, ''), sub: '점프 호스트', role: 'jump' as const })), { label: server, sub: 'SSH 서버 (sshd)', role: 'server' as const }];
	const sshLinks = (label: string): Link[] => hops.map((_, i) => ({ kind: 'ssh' as const, label: i === 0 ? label : 'SSH (-J)' }));
	const notes: Note[] = [];
	const check: Explained['check'] = [];
	const srv: string[] = [];
	const lp = portNum(f.port);
	const hp = f.hostPort;
	if (f.kind === 'L') {
		const all = t.gateway || (f.bind !== '' && ALL.test(f.bind));
		const listenAddr = `${all ? (f.bind && f.bind !== '*' ? f.bind : '0.0.0.0') : f.bind && !ALL.test(f.bind) ? f.bind : '127.0.0.1'}:${f.port}`;
		const self = LOOP.test(f.host);
		const dst = isPath(f.host) ? f.host : `${f.host}:${hp}`;
		const nodes: Node[] = [{ label: '접속하는 프로그램', sub: all ? '내 PC 또는 같은 망의 다른 PC' : '내 PC', role: 'app' }, { label: '내 PC', sub: `${listenAddr} 에서 ssh 가 기다림`, role: 'client', listen: true }, ...hops, { label: self ? `${server} 자신` : dst, sub: self ? `${dst} (서버 기준 localhost)` : `${server} 가 접속`, role: 'dest' }];
		const links: Link[] = [{ kind: 'tcp', label: `TCP ${listenAddr}` }, ...sshLinks('SSH 안으로'), { kind: 'tcp', label: self ? '서버 안에서' : `TCP ${dst}` }];
		if (!isPath(f.host) && self) notes.push({ level: 'info', text: `목적지 ${f.host} 는 내 PC 가 아니라 ${server} 기준입니다. 서버에서만 열린(127.0.0.1 로 bind 한) 서비스를 볼 때 이렇게 씁니다.` });
		else if (!isPath(f.host)) notes.push({ level: 'info', text: `${f.host} 는 ${server} 가 이름을 풀고 접속합니다. 내 PC 에서는 풀리지 않는 사설 이름이어도 됩니다.` });
		if (all) notes.push({ level: 'warning', text: `${t.gateway ? '-g 때문에' : `bind 주소 ${f.bind} 때문에`} 내 PC 의 모든 네트워크 주소에서 받습니다. 같은 와이파이·사내망의 누구나 이 포트로 ${dst} 에 닿습니다.` });
		if (lp < 1024 && lp > 0) notes.push({ level: 'warning', text: `${lp}번은 1024 미만 포트라 리눅스에서는 root 로만 열 수 있습니다 ("bind [127.0.0.1]:${lp}: Permission denied", "Could not request local forwarding."). 10000 이상 번호를 쓰세요.` });
		if (f.port === hp && !self && USE[hp]) notes.push({ level: 'info', text: `내 PC 에서 이미 ${hp}번을 쓰는 프로그램(로컬 DB 등)이 있으면 "bind [127.0.0.1]:${f.port}: Address already in use" 가 납니다. 그 프로그램이 IPv4 만 쓰면 ssh 는 ::1 에만 열고 계속 돌아(ExitOnForwardFailure 도 끝내지 않음) 127.0.0.1 로 접속하면 그 프로그램으로 갑니다. 1${hp} 처럼 다른 번호가 안전합니다.` });
		srv.push(`AllowTcpForwarding yes 또는 local (Alpine 기본 설정은 no)`, `PermitOpen 이 any 이거나 ${isPath(f.host) ? f.host : `${f.host}:${hp}`} 를 포함`, `authorized_keys 의 이 키에 restrict·no-port-forwarding 이 없음 (있으면 permitopen="…" 로 허용)`);
		check.push({ label: '내 PC 에서 포트가 열렸는지', cmd: `lsof -nP -iTCP:${f.port} -sTCP:LISTEN   # 리눅스: ss -ltn 'sport = :${f.port}'` }, { label: '연결해 보기', cmd: `nc -vz 127.0.0.1 ${f.port}` });
		const use = USE[hp]?.(f.port) ?? (/^(80|8080|8000|3000|5000|9090|8443|443|15672|9200|5601)$/.test(hp) ? `브라우저에서 ${hp === '443' || hp === '8443' ? 'https' : 'http'}://localhost:${f.port}/` : `127.0.0.1:${f.port} 로 접속`);
		if (hp === '443' || hp === '8443') notes.push({ level: 'info', text: `HTTPS 는 인증서 이름이 localhost 와 달라 경고가 납니다. 원래 이름으로 접속하려면 curl --resolve ${f.host}:${f.port}:127.0.0.1 https://${f.host}:${f.port}/ 처럼 씁니다.` });
		return { f, title: `-L ${forwardSpec(f)}`, summary: `내 PC ${listenAddr} 로 들어온 연결을 SSH 안으로 보내 ${server} 가 ${self ? '자기 자신의 ' : ''}${dst} 에 접속합니다.`, nodes, links, notes, server: srv, check, use };
	}
	if (f.kind === 'D') {
		const all = t.gateway || (f.bind !== '' && ALL.test(f.bind));
		const listenAddr = `${all ? '0.0.0.0' : f.bind || '127.0.0.1'}:${f.port}`;
		const nodes: Node[] = [{ label: '브라우저·curl', sub: 'SOCKS5 프록시로 설정', role: 'app' }, { label: '내 PC', sub: `${listenAddr} 에서 ssh 가 SOCKS5 로 기다림`, role: 'client', listen: true }, ...hops, { label: '요청한 주소 아무 곳', sub: `${server} 가 접속`, role: 'any' }];
		const links: Link[] = [{ kind: 'tcp', label: `SOCKS5 ${listenAddr}` }, ...sshLinks('SSH 안으로'), { kind: 'tcp', label: '요청마다' }];
		notes.push({ level: 'info', text: `이름 풀기도 서버에서 하려면 socks5h(curl --socks5-hostname)를 쓰세요. socks5 로 두면 내 PC 가 이름을 풀어 사설 이름이 안 풀립니다.` });
		if (all) notes.push({ level: 'warning', text: '모든 주소에서 받는 SOCKS 프록시는 같은 망의 누구나 서버를 통해 밖으로 나갈 수 있게 합니다.' });
		srv.push('AllowTcpForwarding yes 또는 local', 'PermitOpen any (목적지를 미리 알 수 없음)');
		check.push({ label: '프록시로 요청해 보기', cmd: `curl --socks5-hostname 127.0.0.1:${f.port} -sI http://내부주소/` });
		return { f, title: `-D ${forwardSpec(f)}`, summary: `내 PC ${listenAddr} 에 SOCKS5 프록시를 열고, 프록시로 온 요청은 ${server} 가 대신 접속합니다.`, nodes, links, notes, server: srv, check, use: `curl --socks5-hostname 127.0.0.1:${f.port} http://내부주소/   # 브라우저: SOCKS v5 127.0.0.1:${f.port}` };
	}
	// -R
	const dyn = !f.host;
	const wants = f.bind && !LOOP.test(f.bind);
	const listen = `${f.bind && !ALL.test(f.bind) ? f.bind : wants ? '0.0.0.0' : '127.0.0.1'}:${f.port}`;
	const self = LOOP.test(f.host);
	const dst = isPath(f.host) ? f.host : `${f.host}:${hp}`;
	const nodes: Node[] = dyn
		? [{ label: `${server} 의 프로그램`, sub: 'SOCKS5 프록시로 설정', role: 'app' }, { label: server, sub: `${listen} 에서 sshd 가 SOCKS5 로 기다림`, role: 'server', listen: true }, ...[...hops].reverse().slice(1), { label: '내 PC', sub: 'ssh 가 대신 접속', role: 'client' }, { label: '요청한 주소 아무 곳', sub: '내 PC 가 접속', role: 'any' }]
		: [{ label: wants ? '외부 사용자' : `${server} 의 프로그램`, sub: wants ? 'GatewayPorts 가 허용할 때만' : '서버 안에서만', role: 'app' }, { label: server, sub: `${listen} 에서 sshd 가 기다림`, role: 'server', listen: true }, ...[...hops].reverse().slice(1), { label: '내 PC', sub: 'ssh 가 받아서 접속', role: 'client' }, { label: self ? '내 PC 자신' : dst, sub: self ? `${dst} (내 PC 기준 localhost)` : '내 PC 가 접속', role: 'dest' }];
	const links: Link[] = [{ kind: 'tcp', label: `TCP ${listen}` }, ...sshLinks('SSH 거꾸로').reverse(), { kind: 'tcp', label: dyn ? '요청마다' : self ? '내 PC 안에서' : `TCP ${dst}` }];
	if (!dyn && !self && !isPath(f.host)) notes.push({ level: 'info', text: `${f.host} 는 내 PC 가 이름을 풀고 접속합니다 (내 PC 에서 닿는 주소여야 함).` });
	if (t.jumps.length) notes.push({ level: 'info', text: `포트는 점프 호스트가 아니라 마지막 서버 ${server} 에 열립니다.` });
	if (wants)
		notes.push({ level: 'warning', text: `서버 GatewayPorts 가 no(기본)면 ${f.bind} 를 적어도 서버의 127.0.0.1:${f.port} 에만 열립니다. 외부에 열려면 서버에 GatewayPorts clientspecified 가 필요하고, 그러면 누구나 내 PC 의 ${dst} 에 닿습니다.` });
	else notes.push({ level: 'info', text: `서버의 127.0.0.1 에만 열립니다. 외부에서 받으려면 bind 주소(0.0.0.0)를 적고 서버에 GatewayPorts clientspecified 가 필요합니다. 보통은 서버의 nginx 가 127.0.0.1:${f.port} 로 프록시하게 두는 편이 안전합니다.` });
	if (lp < 1024 && lp > 0) notes.push({ level: 'warning', text: `서버의 ${lp}번(1024 미만)은 root 로 접속해야만 열 수 있습니다.` });
	if (lp === 0) notes.push({ level: 'info', text: '포트 0 은 서버가 빈 포트를 골라 "Allocated port … for remote forward" 로 알려 줍니다.' });
	srv.push('AllowTcpForwarding yes 또는 remote', 'PermitListen 이 any 이거나 이 포트를 포함', ...(wants ? ['GatewayPorts clientspecified (또는 yes)'] : []), '서버에 이미 그 포트를 쓰는 프로그램이 없음 (있으면 "remote port forwarding failed")');
	check.push({ label: `${server} 에서 열린 주소 보기`, cmd: `ss -ltn 'sport = :${f.port}'   # 127.0.0.1:${f.port} 면 서버 안에서만` });
	if (!dyn) check.push({ label: `${server} 에서 연결해 보기`, cmd: `curl -sI http://127.0.0.1:${f.port}/   # 또는 nc -vz 127.0.0.1 ${f.port}` });
	return { f, title: `-R ${forwardSpec(f)}`, summary: dyn ? `${server} 의 ${listen} 에 SOCKS5 프록시를 열고, 요청은 내 PC 가 대신 접속합니다 (OpenSSH 7.6+ 클라이언트).` : `${server} 의 ${listen} 로 들어온 연결을 SSH 로 거꾸로 받아 내 PC 가 ${self ? '자기 자신의 ' : ''}${dst} 에 접속합니다.`, nodes, links, notes, server: srv, check };
}

/** 명령 전체 점검 */
export function lintTunnel(t: Tunnel): Note[] {
	const out: Note[] = [];
	if (!t.host) out.push({ level: 'error', text: '접속할 SSH 서버가 없습니다.' });
	if (!t.forwards.length) out.push({ level: 'info', text: '포워딩(-L·-R·-D)이 없습니다. 추가하세요.' });
	if (t.background && !t.noShell && !t.command) out.push({ level: 'error', text: '-f 만 있고 -N 도 원격 명령도 없으면 "Cannot fork into background without a command to execute" 로 실패합니다. -N 을 켜세요.' });
	if (t.background && !t.exitOnFailure) out.push({ level: 'warning', text: '-f 로 뒤에서 돌 때 포트를 열지 못해도(이미 사용 중 등) ssh 가 살아 있어 알아채기 어렵습니다. ExitOnForwardFailure=yes 를 켜세요.' });
	if (!t.noShell && !t.command) out.push({ level: 'info', text: '-N 이 없으면 서버 셸이 열린 채 유지됩니다. 셸을 닫으면 터널도 닫힙니다.' });
	const seen = new Map<string, number>();
	for (const f of t.forwards) {
		if (!/^\d+$/.test(f.port) && !isPath(f.port)) out.push({ level: 'error', text: `-${f.kind} ${forwardSpec(f)}: 듣는 포트 "${f.port}" 가 숫자가 아닙니다.` });
		else if (+f.port > 65535) out.push({ level: 'error', text: `-${f.kind}: 포트 ${f.port} 는 65535 를 넘습니다.` });
		if ((f.kind === 'L' || (f.kind === 'R' && f.host)) && !isPath(f.host) && !/^\d+$/.test(f.hostPort)) out.push({ level: 'error', text: `-${f.kind} ${forwardSpec(f)}: 목적지 포트가 없습니다 (host:port).` });
		const k = `${f.kind === 'R' ? 'R' : 'LD'}:${f.port}`;
		if (seen.has(k)) out.push({ level: 'error', text: `${f.kind === 'R' ? '서버' : '내 PC'} 의 ${f.port}번을 두 번 엽니다. 두 번째는 "Address already in use" 로 실패합니다.` });
		seen.set(k, 1);
	}
	for (const j of t.jumps) if (/\s/.test(j)) out.push({ level: 'error', text: `점프 호스트 "${j}" 에 공백이 있습니다. 여러 개는 쉼표로.` });
	return out;
}
