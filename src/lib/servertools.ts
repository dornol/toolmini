// 서버 작은 도구: chmod 권한 계산, .gitignore 만들기·검사, systemd 서비스 유닛, logrotate 설정.

// ════════ chmod ════════

/** 12비트 모드 (setuid 4000 · setgid 2000 · sticky 1000 · rwx 3자리) */
export type Mode = number;

export function parseOctal(s: string): Mode | undefined {
	const t = s.trim().replace(/^0o/i, '');
	if (!/^[0-7]{1,4}$/.test(t)) return;
	return parseInt(t, 8);
}

export const toOctal = (m: Mode) => (m & 0o7000 ? (m & 0o7777).toString(8).padStart(4, '0') : (m & 0o777).toString(8).padStart(3, '0'));

/** rwxr-x--- (9자) · ls -l 의 -rwxr-xr-x (10자, 맨 앞은 종류) · 끝에 . 이나 @ · + 가 붙어도 된다 */
export function parseSymbolic(s: string): { mode: Mode; type?: string } | undefined {
	let t = s.trim().replace(/[.@+]$/, '');
	let type: string | undefined;
	if (t.length === 10) {
		type = t[0];
		t = t.slice(1);
	}
	if (!/^[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(t)) return;
	let m = 0;
	for (let i = 0; i < 3; i++) {
		const [r, w, x] = t.slice(i * 3, i * 3 + 3);
		const shift = (2 - i) * 3;
		if (r === 'r') m |= 4 << shift;
		if (w === 'w') m |= 2 << shift;
		if (/[xst]/.test(x)) m |= 1 << shift;
		if (/[sS]/.test(x)) m |= i === 0 ? 0o4000 : 0o2000;
		if (/[tT]/.test(x)) m |= 0o1000;
	}
	return { mode: m, type };
}

export function toSymbolic(m: Mode): string {
	let s = '';
	for (let i = 0; i < 3; i++) {
		const shift = (2 - i) * 3;
		const b = (m >> shift) & 7;
		const special = i === 0 ? m & 0o4000 : i === 1 ? m & 0o2000 : m & 0o1000;
		const sx = i === 2 ? (b & 1 ? 't' : 'T') : b & 1 ? 's' : 'S';
		s += (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (special ? sx : b & 1 ? 'x' : '-');
	}
	return s;
}

/**
 * chmod 기호 식 적용: u+x, go-w, a=r, u=rwx,g=rx,o=, +X, u+s, o+t, g=u …
 * isDir: X(실행은 디렉터리이거나 이미 누가 실행 권한이 있을 때만)에 쓴다. umask: who 를 안 쓴 +·= 에 적용 (chmod 와 같음).
 */
export function applySymbolic(mode: Mode, expr: string, opt: { isDir?: boolean; umask?: number } = {}): Mode {
	let m = mode;
	for (const clause of expr.split(',')) {
		if (/^[0-7]{1,4}$/.test(clause.trim())) {
			m = parseInt(clause.trim(), 8);
			continue;
		}
		const c = /^([ugoa]*)((?:[-+=][rwxXstugo]*)+)$/.exec(clause.trim());
		if (!c) throw new Error(`이해할 수 없는 식: ${clause}`);
		const who = c[1] || '';
		const mask = (who.includes('a') || !who ? 'ugo' : who).split('');
		for (const op of c[2].matchAll(/([-+=])([rwxXstugo]*)/g)) {
			const sign = op[1];
			const perms = op[2];
			// 다른 칸 복사: g=u
			let bits = 0;
			const copy = /^[ugo]$/.test(perms) ? perms : undefined;
			const src = copy ? (m >> (copy === 'u' ? 6 : copy === 'g' ? 3 : 0)) & 7 : 0;
			for (const w of mask) {
				const shift = w === 'u' ? 6 : w === 'g' ? 3 : 0;
				let b = copy ? src : 0;
				if (!copy) {
					if (perms.includes('r')) b |= 4;
					if (perms.includes('w')) b |= 2;
					if (perms.includes('x')) b |= 1;
					if (perms.includes('X') && (opt.isDir || m & 0o111)) b |= 1;
				}
				bits |= b << shift;
				if (perms.includes('s') && w === 'u') bits |= 0o4000;
				if (perms.includes('s') && w === 'g') bits |= 0o2000;
				if (perms.includes('t') && (w === 'o' || !who || who.includes('a'))) bits |= 0o1000;
			}
			// who 를 안 쓰면 umask 에 있는 비트는 켜거나 끄지 않는다 (= 는 지운 뒤 umask 밖의 것만 켠다)
			const keep = !who && opt.umask !== undefined ? opt.umask & 0o777 : 0;
			bits &= ~keep;
			if (sign === '+') m |= bits;
			else if (sign === '-') m &= ~bits;
			else {
				let clear = 0;
				for (const w of mask) clear |= 7 << (w === 'u' ? 6 : w === 'g' ? 3 : 0);
				// = 는 setuid·setgid 를 그 칸에서 지운다 (디렉터리에서는 GNU chmod 가 둘 다 유지)
				if (mask.includes('u') && !opt.isDir) clear |= 0o4000;
				if (mask.includes('g') && !opt.isDir) clear |= 0o2000;
				if (mask.includes('o') && (!who || who.includes('a') || who.includes('o'))) clear |= 0o1000;
				m = (m & ~clear) | bits;
			}
		}
	}
	return m & 0o7777;
}

export type ModeNote = { level: 'error' | 'warning' | 'info'; msg: string };

export function explainMode(m: Mode, isDir = false): { lines: string[]; notes: ModeNote[] } {
	const who = ['소유자', '그룹', '다른 사용자'];
	const lines = who.map((w, i) => {
		const b = (m >> ((2 - i) * 3)) & 7;
		const can = isDir ? [b & 4 && '목록 보기', b & 2 && b & 1 && '파일 만들기·지우기', b & 1 && '들어가기(cd)'] : [b & 4 && '읽기', b & 2 && '쓰기', b & 1 && '실행'];
		const list = can.filter(Boolean).join(', ');
		return `${w}: ${list || '권한 없음'}`;
	});
	const notes: ModeNote[] = [];
	if (m & 0o4000) notes.push({ level: 'warning', msg: 'setuid: 실행하면 파일 소유자 권한으로 돈다 (passwd 같은 곳에만).' });
	if (m & 0o2000) notes.push({ level: 'info', msg: isDir ? 'setgid(디렉터리): 안에 만든 파일이 디렉터리의 그룹을 물려받는다 (공유 폴더에 쓰임).' : 'setgid: 실행하면 파일 그룹 권한으로 돈다.' });
	if (m & 0o1000) notes.push({ level: 'info', msg: isDir ? 'sticky: 안의 파일은 그 소유자만 지우거나 이름을 바꿀 수 있다 (/tmp 처럼).' : 'sticky 는 파일에는 거의 의미가 없다.' });
	if (m & 0o002) notes.push({ level: 'warning', msg: isDir && m & 0o1000 ? '아무나 쓸 수 있지만 sticky 라 남의 파일은 못 지운다.' : '다른 사용자 누구나 쓸 수 있습니다 (o+w). 꼭 필요한지 확인하세요.' });
	if ((m & 0o777) === 0o777) notes.push({ level: 'error', msg: '777 은 거의 언제나 잘못입니다. 웹 서버·앱 사용자를 그룹에 넣고 775·664 를 쓰세요.' });
	if (!isDir && (m & 0o077) !== 0 && (m & 0o400)) notes.push({ level: 'info', msg: '개인 키(~/.ssh/id_*, TLS 키)라면 600 이어야 합니다. ssh 는 그보다 넓으면 키를 거부합니다.' });
	if (isDir && !(m & 0o100)) notes.push({ level: 'warning', msg: '소유자에게 x 가 없어 디렉터리 안으로 들어갈 수 없습니다.' });
	if (isDir && m & 0o444 && !(m & 0o111)) notes.push({ level: 'info', msg: '디렉터리는 r 만으로는 안의 파일을 열 수 없고 x 가 있어야 합니다.' });
	return { lines, notes };
}

/** umask → 새 파일·디렉터리 권한 */
export function umaskResult(umask: number): { file: Mode; dir: Mode } {
	return { file: 0o666 & ~umask, dir: 0o777 & ~umask };
}

// ════════ .gitignore ════════

export const GITIGNORE_TEMPLATES: Record<string, { label: string; lines: string[] }> = {
	gradle: { label: 'Gradle', lines: ['.gradle/', 'build/', '!gradle/wrapper/gradle-wrapper.jar', '!**/src/main/**/build/', '!**/src/test/**/build/', '.kotlin/'] },
	maven: { label: 'Maven', lines: ['target/', '!.mvn/wrapper/maven-wrapper.jar', '!**/src/main/**/target/', '!**/src/test/**/target/', 'pom.xml.tag', 'pom.xml.releaseBackup', 'pom.xml.versionsBackup', 'release.properties', 'dependency-reduced-pom.xml'] },
	java: { label: 'Java', lines: ['*.class', '*.log', 'hs_err_pid*', 'replay_pid*', '*.jar', '*.war', '*.ear', '!gradle/wrapper/gradle-wrapper.jar', '!.mvn/wrapper/maven-wrapper.jar'] },
	spring: { label: 'Spring Boot (비밀 설정)', lines: ['.env', '.env.*', '!.env.example', 'application-local.yml', 'application-local.properties', 'application-secret.yml', 'HELP.md', 'logs/'] },
	intellij: { label: 'IntelliJ IDEA', lines: ['.idea/', '*.iws', '*.iml', '*.ipr', 'out/', '!**/src/main/**/out/', '!**/src/test/**/out/'] },
	vscode: { label: 'VS Code', lines: ['.vscode/*', '!.vscode/settings.json', '!.vscode/extensions.json', '!.vscode/launch.json', '.history/'] },
	eclipse: { label: 'Eclipse·STS', lines: ['.apt_generated', '.classpath', '.factorypath', '.project', '.settings', '.springBeans', '.sts4-cache', 'bin/', '!**/src/main/**/bin/', '!**/src/test/**/bin/'] },
	node: { label: 'Node.js', lines: ['node_modules/', 'npm-debug.log*', 'yarn-debug.log*', 'yarn-error.log*', 'pnpm-debug.log*', '.npm/', '.pnpm-store/', 'dist/', 'coverage/', '.eslintcache'] },
	python: { label: 'Python', lines: ['__pycache__/', '*.py[cod]', '.venv/', 'venv/', '*.egg-info/', '.pytest_cache/', '.mypy_cache/', '.ruff_cache/', '.ipynb_checkpoints/'] },
	docker: { label: 'Docker', lines: ['docker-compose.override.yml', '.docker/'] },
	terraform: { label: 'Terraform', lines: ['.terraform/', '*.tfstate', '*.tfstate.*', 'crash.log', '*.tfvars', '!example.tfvars', '.terraform.lock.hcl'] },
	macos: { label: 'macOS', lines: ['.DS_Store', '.AppleDouble', '.LSOverride', '._*'] },
	windows: { label: 'Windows', lines: ['Thumbs.db', 'ehthumbs.db', 'Desktop.ini', '$RECYCLE.BIN/'] },
	linux: { label: 'Linux', lines: ['*~', '.fuse_hidden*', '.directory', '.Trash-*', '.nfs*'] }
};

export function buildGitignore(keys: string[]): string {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const k of keys) {
		const t = GITIGNORE_TEMPLATES[k];
		if (!t) continue;
		const lines = t.lines.filter((l) => !seen.has(l));
		if (!lines.length) continue;
		out.push(`### ${t.label} ###`, ...lines, '');
		for (const l of lines) seen.add(l);
	}
	return out.join('\n');
}

type Rule = { line: number; text: string; negate: boolean; dirOnly: boolean; re: RegExp; dirSelf?: RegExp };

/** git 의 wildmatch 규칙을 정규식으로 */
function globToRe(p: string): string {
	let re = '';
	for (let i = 0; i < p.length; i++) {
		const c = p[i];
		if (c === '*') {
			if (p[i + 1] === '*') {
				const before = i === 0 || p[i - 1] === '/';
				const after = p[i + 2] === '/' || i + 2 === p.length;
				if (before && after) {
					if (i + 2 === p.length) re += '.*';
					else {
						re += '(?:.*/)?';
						i += 2;
						continue;
					}
					i++;
					continue;
				}
				// 그 밖의 ** 는 * 와 같다
				re += '[^/]*';
				i++;
				continue;
			}
			re += '[^/]*';
		} else if (c === '?') re += '[^/]';
		else if (c === '[') {
			const end = p.indexOf(']', i + 2);
			if (end < 0) re += '\\[';
			else {
				let cls = p.slice(i + 1, end);
				if (cls[0] === '!') cls = '^' + cls.slice(1);
				re += `[${cls.replace(/\\/g, '\\\\')}]`;
				i = end;
			}
		} else if (c === '\\' && i + 1 < p.length) {
			re += p[i + 1].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
			i++;
		} else re += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
	}
	return re;
}

export function parseGitignore(text: string): Rule[] {
	const rules: Rule[] = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		let s = raw;
		if (!s || s.startsWith('#')) return;
		// 끝 공백은 \ 로 감싸지 않으면 지운다
		// 끝 공백은 지우되 \ 로 이스케이프한 공백 하나는 남긴다 (정규식 /(?<!\\)\s+$/ 는 공백 덩어리 뒤 글자가 오면 제곱으로 느려진다)
		const t = s.trimEnd();
		s = t.length < s.length && t.endsWith('\\') ? s.slice(0, t.length + 1) : t;
		if (!s) return;
		let negate = false;
		if (s.startsWith('!')) {
			negate = true;
			s = s.slice(1);
		} else if (s.startsWith('\\!') || s.startsWith('\\#')) s = s.slice(1);
		let dirOnly = false;
		if (s.endsWith('/')) {
			dirOnly = true;
			s = s.slice(0, -1);
		}
		// 가운데나 앞에 / 가 있으면 .gitignore 위치 기준, 없으면 어느 깊이든
		const anchored = s.includes('/');
		if (s.startsWith('/')) s = s.slice(1);
		const body = globToRe(s);
		const pre = anchored ? '' : '(?:.*/)?';
		// "logs/**" 는 logs 디렉터리 자체에도 맞는다 (git 이 그렇게 본다: 그래서 그 아래를 ! 로 되살릴 수 없음)
		const dirSelf = s.endsWith('/**') && s.length > 3 ? new RegExp(`^${pre}${globToRe(s.slice(0, -3))}$`) : undefined;
		rules.push({ line: i + 1, text: raw.trim(), negate, dirOnly, re: new RegExp(`^${pre}${body}$`), dirSelf });
	});
	return rules;
}

export type IgnoreResult = { path: string; ignored: boolean; rule?: { line: number; text: string }; via?: string };

/**
 * 경로가 무시되는지 (git check-ignore 와 같은 규칙). 디렉터리는 끝에 / 를 붙여 넘긴다.
 * 부모 디렉터리가 무시되면 그 안은 ! 로 되살릴 수 없다.
 */
export function checkIgnore(rules: Rule[], path0: string): IgnoreResult {
	const isDir = path0.endsWith('/');
	const path = path0.replace(/^\.?\//, '').replace(/\/+$/, '');
	const parts = path.split('/');
	for (let k = 1; k < parts.length; k++) {
		const dir = parts.slice(0, k).join('/');
		const r = match(rules, dir, true);
		if (r && !r.negate) return { path: path0, ignored: true, rule: { line: r.line, text: r.text }, via: dir + '/' };
	}
	const r = match(rules, path, isDir);
	return { path: path0, ignored: !!r && !r.negate, rule: r ? { line: r.line, text: r.text } : undefined };
}

function match(rules: Rule[], path: string, isDir: boolean): Rule | undefined {
	for (let i = rules.length - 1; i >= 0; i--) {
		const r = rules[i];
		if (r.dirOnly && !isDir) continue;
		if (r.re.test(path) || (isDir && r.dirSelf?.test(path))) return r;
	}
}

// ════════ systemd ════════

export type UnitOptions = {
	name: string;
	description: string;
	user: string;
	group?: string;
	workingDir: string;
	execStart: string;
	environmentFile?: string;
	env: [string, string][];
	restart: 'always' | 'on-failure' | 'no';
	restartSec: number;
	after: string;
	memoryMax?: string;
	limitNofile?: string;
	successExit143: boolean;
	hardening: boolean;
	timeoutStopSec?: number;
};

export const SPRING_UNIT: UnitOptions = {
	name: 'myapp',
	description: 'My Spring Boot app',
	user: 'app',
	workingDir: '/opt/myapp',
	execStart: '/usr/bin/java -Xms512m -Xmx512m -jar /opt/myapp/myapp.jar --spring.profiles.active=prod',
	environmentFile: '/etc/myapp/myapp.env',
	env: [],
	restart: 'on-failure',
	restartSec: 5,
	after: 'network-online.target',
	memoryMax: '1G',
	limitNofile: '65536',
	successExit143: true,
	hardening: true,
	timeoutStopSec: 30
};

/** systemd 는 %p·%H 같은 지정자와 \t 같은 C 이스케이프를 풀어 버린다: 적은 그대로 앱에 가도록 %% · \\ 로 */
const sdLiteral = (s: string) => s.replace(/\\/g, '\\\\').replace(/%/g, '%%');

export function buildUnit(o: UnitOptions): { unit: string; commands: string; notes: string[] } {
	const notes: string[] = [];
	const u: string[] = ['[Unit]', `Description=${o.description.replace(/%/g, '%%')}`];
	if (o.after) {
		u.push(`After=${o.after}`);
		if (/network-online\.target/.test(o.after)) u.push('Wants=network-online.target');
	}
	u.push('', '[Service]', 'Type=simple', `User=${o.user}`);
	if (o.group) u.push(`Group=${o.group}`);
	if (o.workingDir) u.push(`WorkingDirectory=${o.workingDir}`);
	if (o.environmentFile) u.push(`EnvironmentFile=-${o.environmentFile.replace(/^-/, '')}`);
	for (const [k, v] of o.env) if (k) u.push(`Environment="${k}=${sdLiteral(v).replace(/"/g, '\\"')}"`);
	if (!o.execStart.startsWith('/')) notes.push('ExecStart 의 실행 파일은 절대 경로여야 합니다 (예: /usr/bin/java). which java 로 확인하세요.');
	u.push(`ExecStart=${sdLiteral(o.execStart)}`);
	if ([o.execStart, ...o.env.map(([, v]) => v)].some((x) => /[%\\]/.test(x)))
		notes.push('systemd 는 % 를 지정자(%p 유닛 이름, %H 호스트 이름 등)로, \\ 를 이스케이프(\\t 탭)로 풀기 때문에 적은 그대로 가도록 %%·\\\\ 로 바꿔 적었습니다. 지정자를 쓰려면 유닛 파일에서 직접 고치세요.');
	if (o.successExit143) u.push('SuccessExitStatus=143');
	if (o.timeoutStopSec) u.push(`TimeoutStopSec=${o.timeoutStopSec}`);
	u.push(`Restart=${o.restart}`);
	if (o.restart !== 'no') u.push(`RestartSec=${o.restartSec}`);
	if (o.memoryMax) u.push(`MemoryMax=${o.memoryMax}`);
	if (o.limitNofile) u.push(`LimitNOFILE=${o.limitNofile}`);
	if (o.hardening) {
		u.push('NoNewPrivileges=true', 'PrivateTmp=true', 'ProtectSystem=full', 'ProtectHome=true');
		notes.push('ProtectSystem=full 은 /usr·/boot·/etc 를 읽기 전용으로 만듭니다. 앱이 그 아래에 쓴다면 ReadWritePaths= 를 더하세요. ProtectHome=true 면 /home 아래의 jar·설정을 못 읽습니다.');
	}
	u.push('', '[Install]', 'WantedBy=multi-user.target');
	if (/-Xmx(\d+)([gGmM])/.test(o.execStart) && o.memoryMax) {
		const [, n, unit] = /-Xmx(\d+)([gGmM])/.exec(o.execStart)!;
		const xmx = +n * (/g/i.test(unit) ? 1024 : 1);
		const mm = /^(\d+(?:\.\d+)?)([KMGT])?$/i.exec(o.memoryMax);
		if (mm) {
			const lim = +mm[1] * ({ K: 1 / 1024, M: 1, G: 1024, T: 1024 * 1024 }[(mm[2] ?? 'M').toUpperCase() as 'M'] ?? 1);
			if (xmx > lim * 0.8) notes.push(`MemoryMax(${o.memoryMax}) 가 -Xmx 와 너무 가깝습니다. JVM 은 힙 말고도 메타스페이스·스레드 스택·다이렉트 메모리를 써서 OOM 으로 죽을 수 있습니다. 힙의 1.3배 이상을 주세요.`);
		}
	}
	if (o.successExit143) notes.push('SuccessExitStatus=143: systemctl stop 의 SIGTERM 으로 JVM 이 143 으로 끝나도 실패로 보지 않게 합니다.');
	const commands = [
		`sudo cp ${o.name}.service /etc/systemd/system/`,
		'sudo systemctl daemon-reload',
		`sudo systemctl enable --now ${o.name}`,
		`systemctl status ${o.name}`,
		`journalctl -u ${o.name} -f`
	].join('\n');
	return { unit: u.join('\n') + '\n', commands, notes };
}

// ════════ logrotate ════════

export type LogrotateOptions = {
	paths: string;
	frequency: 'daily' | 'weekly' | 'monthly';
	rotate: number;
	maxsize?: string;
	compress: boolean;
	delaycompress: boolean;
	dateext: boolean;
	method: 'copytruncate' | 'create' | 'none';
	createMode?: string;
	createOwner?: string;
	postrotate?: string;
	su?: string;
	missingok: boolean;
	notifempty: boolean;
};

export const DEFAULT_LOGROTATE: LogrotateOptions = {
	paths: '/var/log/myapp/*.log',
	frequency: 'daily',
	rotate: 14,
	maxsize: '100M',
	compress: true,
	delaycompress: true,
	dateext: true,
	method: 'copytruncate',
	createMode: '0640',
	createOwner: 'app app',
	missingok: true,
	notifempty: true,
	su: 'app app'
};

export function buildLogrotate(o: LogrotateOptions): { conf: string; notes: string[] } {
	const I = '    ';
	const notes: string[] = [];
	const paths = o.paths.split(/\s+/).filter(Boolean);
	const lines = [`${paths.join(' ')} {`, `${I}${o.frequency}`, `${I}rotate ${o.rotate}`];
	if (o.maxsize) lines.push(`${I}maxsize ${o.maxsize}`);
	if (o.missingok) lines.push(`${I}missingok`);
	if (o.notifempty) lines.push(`${I}notifempty`);
	if (o.compress) lines.push(`${I}compress`);
	if (o.compress && o.delaycompress) lines.push(`${I}delaycompress`);
	if (o.dateext) lines.push(`${I}dateext`, `${I}dateformat -%Y%m%d-%s`);
	if (o.su) lines.push(`${I}su ${o.su}`);
	if (o.method === 'copytruncate') {
		lines.push(`${I}copytruncate`);
		notes.push('copytruncate: 파일을 복사한 뒤 비웁니다. 앱이 파일을 계속 열고 쓰는 경우(nohup java … > app.log)에 맞지만, 복사와 비우기 사이의 몇 줄은 잃을 수 있습니다.');
	} else if (o.method === 'create') {
		lines.push(`${I}create ${o.createMode ?? '0640'} ${o.createOwner ?? 'root root'}`);
		if (o.postrotate?.trim()) lines.push(`${I}sharedscripts`, `${I}postrotate`, ...o.postrotate.trim().split('\n').map((l) => `${I}${I}${l}`), `${I}endscript`);
		else notes.push('create 방식은 이름을 바꾼 뒤 새 파일을 만듭니다. 앱이 옛 파일(이름이 바뀐 것)에 계속 쓰지 않게 postrotate 로 다시 열라고 알려야 합니다 (nginx: kill -USR1).');
	}
	lines.push('}');
	if (paths.some((p) => !p.startsWith('/'))) notes.push('경로는 절대 경로여야 합니다.');
	if (o.dateext && o.maxsize) notes.push('maxsize 로 하루에 여러 번 돌 수 있어 dateformat 에 %s(초)를 넣어 이름이 겹치지 않게 했습니다.');
	notes.push('Spring Boot 의 logging.file.name 을 쓰면 logback 이 스스로 나눕니다 (logging.logback.rollingpolicy.*). 그 파일에 logrotate 를 같이 걸지 마세요.');
	notes.push('/etc/logrotate.d/ 에 두면 cron·systemd 타이머가 하루 한 번 돌립니다. maxsize 를 쓰려면 더 자주 돌려야 합니다 (logrotate.timer 의 OnCalendar=hourly).');
	return { conf: lines.join('\n') + '\n', notes };
}
