// ~/.ssh/config 분석: 호스트를 넣으면 `ssh -G` 처럼 실제로 적용되는 값과 그 값이 나온 줄, 앞 블록 때문에 무시된 설정,
// 흔한 실수(Host * 를 위에 둠, 모르는 옵션, IdentitiesOnly 없이 키 여러 개, ForwardAgent·StrictHostKeyChecking no)를 짚는다.
// OpenSSH 규칙: 같은 옵션은 처음 나온 값이 이긴다. IdentityFile·LocalForward 같은 몇 가지는 쌓인다.
// Include 한 파일과 Match exec 는 브라우저에서 따라갈 수 없어 표시만 한다.

export type Entry = { key: string; keyLc: string; args: string[]; raw: string; n: number };
export type Block = { kind: 'global' | 'host' | 'match'; n: number; patterns: string[]; criteria: { name: string; arg?: string; negate: boolean }[]; entries: Entry[]; raw: string };
export type Lint = { level: 'error' | 'warning' | 'info'; n: number; title: string; detail: string };

/** 쌓이는 옵션 */
const MULTI = new Set(['identityfile', 'certificatefile', 'localforward', 'remoteforward', 'dynamicforward', 'sendenv', 'setenv']);

/** OpenSSH 10 ssh_config(5) 의 옵션 (소문자) */
const KNOWN = new Set(
	`addkeystoagent addressfamily batchmode bindaddress bindinterface canonicaldomains canonicalizefallbacklocal canonicalizehostname canonicalizemaxdots canonicalizepermittedcnames casignaturealgorithms certificatefile channeltimeout checkhostip ciphers clearallforwardings compression connectionattempts connecttimeout controlmaster controlpath controlpersist dynamicforward enableescapecommandline enablesshkeysign escapechar exitonforwardfailure fingerprinthash forkafterauthentication forwardagent forwardx11 forwardx11timeout forwardx11trusted gatewayports globalknownhostsfile gssapiauthentication gssapidelegatecredentials hashknownhosts host hostbasedacceptedalgorithms hostbasedauthentication hostkeyalgorithms hostkeyalias hostname identitiesonly identityagent identityfile ignoreunknown include ipqos kbdinteractiveauthentication kbdinteractivedevices kexalgorithms knownhostscommand localcommand localforward loglevel logverbose macs match nohostauthenticationforlocalhost numberofpasswordprompts obscurekeystroketiming passwordauthentication permitlocalcommand permitremoteopen pkcs11provider port preferredauthentications proxycommand proxyjump proxyusefdpass pubkeyacceptedalgorithms pubkeyacceptedkeytypes pubkeyauthentication rekeylimit remotecommand remoteforward requesttty requiredrsasize revokedhostkeys securitykeyprovider sendenv serveralivecountmax serveraliveinterval sessiontype setenv stdinnull streamlocalbindmask streamlocalbindunlink stricthostkeychecking syslogfacility tag tcpkeepalive tunnel tunneldevice updatehostkeys user userknownhostsfile verifyhostkeydns versionaddendum visualhostkey warnweakcrypto xauthlocation`.split(
		/\s+/
	)
);
/** 없어졌거나 이름이 바뀐 옵션 → 설명 */
const GONE: Record<string, string> = {
	useroaming: 'OpenSSH 7.2 에서 없어졌습니다 (CVE-2016-0777 뒤 기능 자체 제거). 지우세요',
	rsaauthentication: 'SSH 프로토콜 1 용. OpenSSH 7.4 에서 없어졌습니다',
	rhostsrsaauthentication: 'SSH 프로토콜 1 용. 없어졌습니다',
	protocol: 'SSH 1 은 7.4 에서 없어져 의미가 없습니다',
	cipher: '프로토콜 1 용. Ciphers 를 쓰세요',
	useprivilegedport: '7.5 에서 없어졌습니다',
	compressionlevel: '프로토콜 1 용. 없어졌습니다',
	challengeresponseauthentication: 'KbdInteractiveAuthentication 의 옛 이름입니다 (아직 읽지만 바꾸세요)',
	pubkeyacceptedkeytypes: 'PubkeyAcceptedAlgorithms 의 옛 이름입니다 (8.5 부터, 아직 읽음)',
	hostbasedkeytypes: 'HostbasedAcceptedAlgorithms 의 옛 이름입니다',
	keepalive: 'TCPKeepAlive 의 옛 이름입니다',
	gssapikeyexchange: '배포판(Debian·RHEL) 패치에만 있는 옵션입니다. 다른 OpenSSH(macOS·Windows)에서는 "Bad configuration option" 으로 시작하지 못합니다'
};

function splitArgs(s: string): string[] {
	const out: string[] = [];
	let cur = '',
		q = false,
		has = false;
	for (const c of s) {
		if (c === '"') {
			q = !q;
			has = true;
		} else if (!q && /\s/.test(c)) {
			if (has) out.push(cur);
			cur = '';
			has = false;
		} else {
			cur += c;
			has = true;
		}
	}
	if (has) out.push(cur);
	return out;
}

export function parse(text: string): Block[] {
	const blocks: Block[] = [{ kind: 'global', n: 0, patterns: [], criteria: [], entries: [], raw: '' }];
	text.split(/\r?\n/).forEach((line, i) => {
		const t = line.trim();
		if (!t || t.startsWith('#')) return;
		const m = /^(\S+?)(?:\s*=\s*|\s+)(.*)$/.exec(t) ?? [t, t, ''];
		const key = m[1];
		const keyLc = key.toLowerCase();
		const args = splitArgs(m[2].replace(/\s+#.*$/, ''));
		if (keyLc === 'host') blocks.push({ kind: 'host', n: i + 1, patterns: args, criteria: [], entries: [], raw: t });
		else if (keyLc === 'match') {
			const criteria: Block['criteria'] = [];
			for (let k = 0; k < args.length; k++) {
				let name = args[k].toLowerCase();
				const negate = name.startsWith('!');
				if (negate) name = name.slice(1);
				const noArg = name === 'all' || name === 'canonical' || name === 'final';
				criteria.push({ name, negate, arg: noArg ? undefined : args[++k] });
			}
			blocks.push({ kind: 'match', n: i + 1, patterns: [], criteria, entries: [], raw: t });
		} else blocks[blocks.length - 1].entries.push({ key, keyLc, args, raw: t, n: i + 1 });
	});
	return blocks;
}

/** ssh 의 패턴: * ? 와 쉼표 목록, ! 부정 */
export function matchPatternList(list: string[], s: string): boolean {
	let hit = false;
	for (const p of list.flatMap((x) => x.split(','))) {
		const neg = p.startsWith('!');
		const re = new RegExp('^' + (neg ? p.slice(1) : p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
		if (re.test(s)) {
			if (neg) return false;
			hit = true;
		}
	}
	return hit;
}

export type Value = { key: string; values: string[]; from: { n: number; raw: string }[] };
export type Resolved = {
	host: string;
	/** 옵션 소문자 → 값 */
	values: Map<string, Value>;
	/** 이 호스트에 적용된 블록 */
	applied: Block[];
	/** 앞에서 이미 정해져 무시된 줄 */
	ignored: { entry: Entry; winner: number }[];
	notes: string[];
};

export function resolve(blocks: Block[], host: string, opts: { localUser?: string } = {}): Resolved {
	const values = new Map<string, Value>();
	const applied: Block[] = [];
	const ignored: Resolved['ignored'] = [];
	const notes: string[] = [];
	const hostnameNow = () => values.get('hostname')?.values[0]?.replace(/%h/g, host) ?? host;
	for (const b of blocks) {
		let ok = b.kind === 'global';
		if (b.kind === 'host') ok = matchPatternList(b.patterns, host);
		else if (b.kind === 'match') {
			ok = true;
			for (const c of b.criteria) {
				let r: boolean | null;
				switch (c.name) {
					case 'all':
						r = true;
						break;
					case 'host':
						r = matchPatternList([c.arg ?? ''], hostnameNow());
						break;
					case 'originalhost':
						r = matchPatternList([c.arg ?? ''], host);
						break;
					case 'user':
						r = matchPatternList([c.arg ?? ''], values.get('user')?.values[0] ?? opts.localUser ?? '');
						break;
					case 'localuser':
						r = opts.localUser ? matchPatternList([c.arg ?? ''], opts.localUser) : null;
						break;
					case 'canonical':
					case 'final':
						r = false;
						break;
					default:
						r = null;
				}
				if (r === null) {
					notes.push(`${b.n}번 줄 Match ${c.name}: 브라우저에서 판단할 수 없어 맞지 않는 것으로 보았습니다`);
					r = false;
				}
				if (c.negate) r = !r;
				if (!r) {
					ok = false;
					break;
				}
			}
		}
		if (!ok) continue;
		applied.push(b);
		for (const e of b.entries) {
			if (e.keyLc === 'include') {
				notes.push(`${e.n}번 줄 Include ${e.args.join(' ')}: 그 파일은 볼 수 없습니다. 그 내용도 함께 붙여 넣으세요`);
				continue;
			}
			const v = values.get(e.keyLc);
			if (MULTI.has(e.keyLc)) {
				if (v) {
					v.values.push(e.args.join(' '));
					v.from.push({ n: e.n, raw: e.raw });
				} else values.set(e.keyLc, { key: e.key, values: [e.args.join(' ')], from: [{ n: e.n, raw: e.raw }] });
			} else if (v) ignored.push({ entry: e, winner: v.from[0].n });
			else values.set(e.keyLc, { key: e.key, values: [e.args.join(' ')], from: [{ n: e.n, raw: e.raw }] });
		}
	}
	return { host, values, applied, ignored, notes };
}

/** 값 하나 (기본값 포함, ssh -G 와 같은 형태) */
export function effective(r: Resolved, key: string, localUser = '(내 계정)'): string | undefined {
	const v = r.values.get(key)?.values[0];
	switch (key) {
		case 'hostname':
			return (v ?? r.host).replace(/%h/g, r.host);
		case 'user':
			return v ?? localUser;
		case 'port':
			return v ?? '22';
		case 'identitiesonly':
		case 'forwardagent':
			return v?.toLowerCase() ?? 'no';
		case 'stricthostkeychecking':
			return v?.toLowerCase() ?? 'ask';
		case 'controlpersist': {
			if (!v) return undefined;
			const m = /^(\d+)([smhdw]?)$/i.exec(v);
			if (!m) return v.toLowerCase() === 'yes' ? '0' : v;
			return String(+m[1] * ({ '': 1, s: 1, m: 60, h: 3600, d: 86400, w: 604800 } as Record<string, number>)[m[2].toLowerCase()]);
		}
	}
	return v;
}

/** %h %p %r %n 같은 토큰 풀기 (ControlPath·ProxyCommand 미리보기용) */
export function expandTokens(s: string, r: Resolved, localUser = 'me'): string {
	return s.replace(/%([%hprnul])/g, (_, c) => ({ '%': '%', h: effective(r, 'hostname')!, p: effective(r, 'port')!, r: effective(r, 'user', localUser)!, n: r.host, u: localUser, l: 'localhost' })[c as string] ?? _);
}

export function lint(blocks: Block[]): Lint[] {
	const out: Lint[] = [];
	const ignoreUnknown = blocks.flatMap((b) => b.entries).find((e) => e.keyLc === 'ignoreunknown')?.args.join(',') ?? '';
	const specific = blocks.filter((b) => b.kind === 'host' && !b.patterns.every((p) => p === '*'));
	for (const b of blocks) {
		const star = b.kind === 'host' && b.patterns.length === 1 && b.patterns[0] === '*';
		if (star) {
			const later = specific.filter((s) => s.n > b.n);
			const shadow = later.flatMap((s) => s.entries.filter((e) => !MULTI.has(e.keyLc) && b.entries.some((x) => x.keyLc === e.keyLc)).map((e) => `${e.n}번 줄 ${e.key}`));
			if (shadow.length)
				out.push({ level: 'error', n: b.n, title: 'Host * 가 더 구체적인 Host 보다 위에 있음', detail: `처음 나온 값이 이기므로 아래 블록의 같은 옵션이 무시됩니다: ${shadow.slice(0, 6).join(', ')}${shadow.length > 6 ? ' …' : ''}. Host * 는 파일 맨 아래로 옮기세요.` });
		}
		for (const e of b.entries) {
			if (GONE[e.keyLc]) out.push({ level: e.keyLc === 'gssapikeyexchange' ? 'warning' : 'warning', n: e.n, title: `${e.key}: 없어졌거나 옛 이름`, detail: GONE[e.keyLc] });
			else if (!KNOWN.has(e.keyLc) && !matchPatternList([ignoreUnknown || '-'], e.keyLc)) out.push({ level: 'error', n: e.n, title: `모르는 옵션 ${e.key}`, detail: 'ssh 가 "Bad configuration option" 으로 시작조차 하지 않습니다. 오타인지 보세요 (다른 버전용이면 맨 위에 IgnoreUnknown 으로 적기).' });
			const v = e.args.join(' ').toLowerCase();
			if (e.keyLc === 'stricthostkeychecking' && v === 'no') out.push({ level: 'warning', n: e.n, title: 'StrictHostKeyChecking no', detail: '처음 보는 호스트 키를 묻지 않고 받습니다. 중간자 공격을 알아채지 못합니다. 처음만 자동으로 받으려면 accept-new 를 쓰세요.' });
			if (e.keyLc === 'userknownhostsfile' && /\/dev\/null/.test(v)) out.push({ level: 'warning', n: e.n, title: 'UserKnownHostsFile /dev/null', detail: '호스트 키를 저장하지 않아 매번 처음 보는 서버가 됩니다 (바뀌어도 모름).' });
			if (e.keyLc === 'forwardagent' && v === 'yes' && b.kind === 'host' && b.patterns.includes('*')) out.push({ level: 'warning', n: e.n, title: '모든 호스트에 ForwardAgent yes', detail: '접속한 서버의 root 가 내 에이전트로 다른 서버에 로그인할 수 있습니다. 믿는 호스트에만 켜고, 점프 호스트는 ProxyJump 를 쓰세요.' });
			if ((e.keyLc === 'hostkeyalgorithms' || e.keyLc === 'pubkeyacceptedalgorithms' || e.keyLc === 'pubkeyacceptedkeytypes') && /ssh-rsa|ssh-dss/.test(v)) out.push({ level: 'info', n: e.n, title: `${e.key} ${e.args.join(' ')}`, detail: 'SHA-1 서명(ssh-rsa)을 다시 켭니다. 오래된 서버용이니 그 Host 에만 두세요.' });
			if (e.keyLc === 'hostname' && /[*?]/.test(v)) out.push({ level: 'error', n: e.n, title: 'HostName 에 와일드카드', detail: 'HostName 은 실제 주소 하나여야 합니다. 원래 이름을 쓰려면 %h.' });
			if (e.keyLc === 'port' && !/^\d+$/.test(v)) out.push({ level: 'error', n: e.n, title: `Port ${e.args.join(' ')}`, detail: '숫자가 아닙니다.' });
			if (e.keyLc === 'identityfile' && /\.pub$/.test(v)) out.push({ level: 'warning', n: e.n, title: 'IdentityFile 에 .pub', detail: '개인키 파일(확장자 없음)을 적어야 합니다. 공개키만 있으면 에이전트에 그 키가 있을 때만 됩니다.' });
		}
		const ids = b.entries.filter((e) => e.keyLc === 'identityfile');
		if (ids.length >= 3 && !b.entries.some((e) => e.keyLc === 'identitiesonly')) out.push({ level: 'warning', n: b.n || ids[0].n, title: `IdentityFile ${ids.length}개, IdentitiesOnly 없음`, detail: '에이전트의 키와 이 키들을 차례로 시도하다 서버의 MaxAuthTries(기본 6)를 넘으면 "Too many authentication failures" 가 납니다. Host 마다 IdentityFile 하나 + IdentitiesOnly yes 를 권합니다.' });
		if (b.kind === 'match' && b.criteria.some((c) => c.name === 'exec')) out.push({ level: 'info', n: b.n, title: 'Match exec', detail: '명령 결과에 따라 적용됩니다. 이 도구는 실행할 수 없어 적용 안 됨으로 봅니다.' });
		if (b.kind === 'host' && !b.entries.length) out.push({ level: 'warning', n: b.n, title: `빈 Host 블록 (${b.patterns.join(' ')})`, detail: '아래 줄이 다음 Host 에 붙었거나 들여쓰기만 하고 Host 를 빠뜨렸는지 보세요.' });
	}
	// 같은 이름 Host 두 번
	const seen = new Map<string, number>();
	for (const b of blocks.filter((x) => x.kind === 'host')) {
		const k = b.patterns.join(' ');
		if (seen.has(k)) out.push({ level: 'warning', n: b.n, title: `Host ${k} 가 두 번`, detail: `${seen.get(k)}번 줄에 이미 있습니다. 겹치는 옵션은 위의 값이 이깁니다.` });
		else seen.set(k, b.n);
	}
	return out.sort((a, b) => a.n - b.n);
}

/** config 에 나온 구체적인 호스트 이름 (선택 목록용) */
export function hostNames(blocks: Block[]): string[] {
	return [...new Set(blocks.filter((b) => b.kind === 'host').flatMap((b) => b.patterns).filter((p) => !/[*?!]/.test(p)))];
}
