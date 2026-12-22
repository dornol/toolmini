// 운영체제 패키지 취약점 검사: /etc/os-release + 설치 목록(dpkg·apk·rpm) → OSV 생태계(Debian:12·Ubuntu:22.04:LTS·Alpine:v3.19·Rocky Linux:9·AlmaLinux:9)
// Debian·Ubuntu·Alpine 의 OSV 자료는 소스 패키지 이름(openssl)으로, Rocky·Alma 는 바이너리 이름(openssl-libs)으로 적혀 있다.
// 버전 비교는 배포판 규칙 그대로 (dpkg: ~ 가 가장 앞·epoch, rpm: rpmvercmp·epoch, apk: _rc·-r1)

export type OsInfo = {
	/** OSV 생태계 */
	eco: string;
	/** 화면 이름: Debian 12 · 배포판 이름만: Debian */
	label: string;
	name: string;
	/** endoflife.date 제품과 그 계열 이름 */
	eol: string;
	release: string;
	/** 패키지 관리자 (줄 읽는 법과 버전 비교) */
	kind: 'dpkg' | 'apk' | 'rpm';
	note?: string;
};

export type OsEntry = { name: string; version: string; line: number };
export type OsParsed = {
	os?: OsInfo;
	/** os-release 의 ID 는 있는데 OSV 자료가 없는 배포판 */
	unknownOs?: string;
	entries: OsEntry[];
	errors: { line: number; input: string; error: string }[];
	/** 바이너리 이름 목록이라 일부를 못 찾는다 등 */
	notes: string[];
	/** 어떤 목록이었나 (화면 표시) */
	format?: string;
};

// ── 버전 비교 ──

const isDigit = (c: string | undefined) => c != null && c >= '0' && c <= '9';
const isAlpha = (c: string | undefined) => c != null && /[A-Za-z]/.test(c);

/** dpkg 의 verrevcmp: ~ 는 끝보다도 앞, 글자는 글자 아닌 것보다 앞, 숫자는 값으로 */
function verrevcmp(a: string, b: string): number {
	const order = (c: string | undefined) => (c == null || c === '' || isDigit(c) ? 0 : c === '~' ? -1 : isAlpha(c) ? c.charCodeAt(0) : c.charCodeAt(0) + 256);
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		let first = 0;
		while ((i < a.length && !isDigit(a[i])) || (j < b.length && !isDigit(b[j]))) {
			const ac = order(a[i]);
			const bc = order(b[j]);
			if (ac !== bc) return ac - bc;
			i++;
			j++;
		}
		while (a[i] === '0') i++;
		while (b[j] === '0') j++;
		while (isDigit(a[i]) && isDigit(b[j])) {
			if (!first) first = a.charCodeAt(i) - b.charCodeAt(j);
			i++;
			j++;
		}
		if (isDigit(a[i])) return 1;
		if (isDigit(b[j])) return -1;
		if (first) return first;
	}
	return 0;
}

function splitDeb(v: string) {
	const c = v.indexOf(':');
	const epoch = c > 0 && /^\d+$/.test(v.slice(0, c)) ? +v.slice(0, c) : 0;
	const rest = c > 0 && /^\d+$/.test(v.slice(0, c)) ? v.slice(c + 1) : v;
	const d = rest.lastIndexOf('-');
	return { epoch, up: d >= 0 ? rest.slice(0, d) : rest, rev: d >= 0 ? rest.slice(d + 1) : '' };
}

/** Debian·Ubuntu 버전 비교 (epoch:upstream-revision) */
export function compareDeb(a: string, b: string): number {
	const x = splitDeb(a);
	const y = splitDeb(b);
	return Math.sign(x.epoch - y.epoch || verrevcmp(x.up, y.up) || verrevcmp(x.rev, y.rev));
}

/** rpm 의 rpmvercmp: 숫자·글자 마디를 차례로, ~ 는 앞, ^ 는 뒤 */
function rpmvercmp(a: string, b: string): number {
	if (a === b) return 0;
	const sep = (c: string | undefined) => c != null && !/[A-Za-z0-9~^]/.test(c);
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		while (sep(a[i])) i++;
		while (sep(b[j])) j++;
		if (a[i] === '~' || b[j] === '~') {
			if (a[i] !== '~') return 1;
			if (b[j] !== '~') return -1;
			i++;
			j++;
			continue;
		}
		if (a[i] === '^' || b[j] === '^') {
			if (i >= a.length) return -1;
			if (j >= b.length) return 1;
			if (a[i] !== '^') return 1;
			if (b[j] !== '^') return -1;
			i++;
			j++;
			continue;
		}
		if (!(i < a.length && j < b.length)) break;
		const si = i;
		const sj = j;
		const num = isDigit(a[i]);
		const same = num ? isDigit : isAlpha;
		while (same(a[i])) i++;
		while (same(b[j])) j++;
		const x = a.slice(si, i);
		const y = b.slice(sj, j);
		if (!y) return num ? 1 : -1;
		if (num) {
			const xx = x.replace(/^0+/, '');
			const yy = y.replace(/^0+/, '');
			if (xx.length !== yy.length) return xx.length > yy.length ? 1 : -1;
			if (xx !== yy) return xx > yy ? 1 : -1;
		} else if (x !== y) return x > y ? 1 : -1;
	}
	if (i >= a.length && j >= b.length) return 0;
	return i >= a.length ? -1 : 1;
}

/** Rocky·Alma 버전 비교 (epoch:version-release, epoch 없으면 0) */
export function compareRpm(a: string, b: string): number {
	const p = (v: string) => {
		const m = /^(?:(\d+):)?(.*?)(?:-([^-]*))?$/.exec(v)!;
		return { e: +(m[1] ?? 0), v: m[2], r: m[3] ?? '' };
	};
	const x = p(a);
	const y = p(b);
	return Math.sign(x.e - y.e || rpmvercmp(x.v, y.v) || (x.r && y.r ? rpmvercmp(x.r, y.r) : 0));
}

const APK_SUFFIX: Record<string, number> = { alpha: -4, beta: -3, pre: -2, rc: -1, cvs: 1, svn: 2, git: 3, hg: 4, p: 5 };
/** Alpine 버전 비교 (1.2.3a_rc1_p2-r4): 숫자 마디 → 끝 글자 → 접미사(_rc 는 앞, _p 는 뒤) → -r 번호 */
export function compareApk(a: string, b: string): number {
	const p = (v: string) => {
		const m = /^(\d+(?:\.\d+)*)([a-z]?)((?:_[a-z]+\d*)*)(?:~[0-9a-f]+)?(?:-r(\d+))?$/.exec(v);
		if (!m) return null;
		return {
			nums: m[1].split('.').map(Number),
			letter: m[2],
			suf: [...m[3].matchAll(/_([a-z]+)(\d*)/g)].map((s) => [APK_SUFFIX[s[1]] ?? 0, +(s[2] || 0)] as const),
			rev: +(m[4] ?? 0)
		};
	};
	const x = p(a);
	const y = p(b);
	if (!x || !y) return a < b ? -1 : a > b ? 1 : 0;
	for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
		if (x.nums[i] == null) return -1;
		if (y.nums[i] == null) return 1;
		if (x.nums[i] !== y.nums[i]) return x.nums[i] > y.nums[i] ? 1 : -1;
	}
	if (x.letter !== y.letter) return x.letter > y.letter ? 1 : -1;
	for (let i = 0; i < Math.max(x.suf.length, y.suf.length); i++) {
		const s = x.suf[i] ?? [0, 0];
		const t = y.suf[i] ?? [0, 0];
		if (s[0] !== t[0]) return s[0] > t[0] ? 1 : -1;
		if (s[1] !== t[1]) return s[1] > t[1] ? 1 : -1;
	}
	return Math.sign(x.rev - y.rev);
}

/** OSV 생태계 이름 → 그 배포판 버전 비교 (운영체제가 아니면 null) */
export function osCompare(eco: string): ((a: string, b: string) => number) | null {
	if (/^(Debian|Ubuntu):/.test(eco)) return compareDeb;
	if (/^Alpine:/.test(eco)) return compareApk;
	if (/^(Rocky Linux|AlmaLinux):/.test(eco)) return compareRpm;
	return null;
}
export const isOsEco = (eco: string) => osCompare(eco) != null;

// ── /etc/os-release ──

/** os-release 의 ID·VERSION_ID → OSV 생태계. RHEL·CentOS Stream 은 같은 소스로 다시 빌드한 AlmaLinux 자료로 본다 */
export function osOf(id: string, versionId: string, idLike = ''): OsInfo | string {
	const ids = [id, ...idLike.split(/\s+/)].map((x) => x.toLowerCase()).filter(Boolean);
	const v = versionId.trim();
	const major = v.split('.')[0];
	if (ids[0] === 'debian' && /^\d+$/.test(major)) return { eco: `Debian:${major}`, label: `Debian ${major}`, name: 'Debian', eol: 'debian', release: major, kind: 'dpkg' };
	if (ids[0] === 'ubuntu' && /^\d+\.\d+$/.test(v)) {
		const lts = +major % 2 === 0 && v.endsWith('.04');
		return { eco: `Ubuntu:${v}${lts ? ':LTS' : ''}`, label: `Ubuntu ${v}${lts ? ' LTS' : ''}`, name: 'Ubuntu', eol: 'ubuntu', release: v, kind: 'dpkg' };
	}
	if (ids[0] === 'alpine' && /^\d+\.\d+/.test(v)) {
		const mm = v.split('.').slice(0, 2).join('.');
		return { eco: `Alpine:v${mm}`, label: `Alpine ${mm}`, name: 'Alpine', eol: 'alpine-linux', release: mm, kind: 'apk' };
	}
	if (ids[0] === 'rocky' && /^\d+$/.test(major)) return { eco: `Rocky Linux:${major}`, label: `Rocky Linux ${major}`, name: 'Rocky Linux', eol: 'rocky-linux', release: major, kind: 'rpm' };
	if (ids[0] === 'almalinux' && /^\d+$/.test(major)) return { eco: `AlmaLinux:${major}`, label: `AlmaLinux ${major}`, name: 'AlmaLinux', eol: 'almalinux', release: major, kind: 'rpm' };
	if ((ids[0] === 'rhel' || ids[0] === 'centos') && /^(8|9|10)$/.test(major))
		return {
			eco: `AlmaLinux:${major}`,
			label: `${ids[0] === 'rhel' ? 'RHEL' : 'CentOS Stream'} ${major}`,
			name: ids[0] === 'rhel' ? 'RHEL' : 'CentOS Stream',
			eol: ids[0] === 'rhel' ? 'rhel' : 'almalinux',
			release: major,
			kind: 'rpm',
			note: '같은 소스로 다시 빌드한 AlmaLinux 의 보안 공지로 봅니다 (패키지 이름·버전이 같고, 고쳐진 버전도 대개 같습니다)'
		};
	// Ubuntu 를 바탕으로 한 것(Mint 등)은 판 번호가 달라서 알 수 없다
	return `${id}${v ? ' ' + v : ''}`;
}

function parseOsRelease(lines: string[]): { id?: string; version?: string; like?: string; at: Set<number> } {
	const kv: Record<string, string> = {};
	const at = new Set<number>();
	lines.forEach((l, i) => {
		const m = /^\s*([A-Z][A-Z0-9_]*)=("?)(.*)\2\s*$/.exec(l);
		if (m) {
			kv[m[1]] = m[3];
			at.add(i);
		}
	});
	return { id: kv.ID, version: kv.VERSION_ID, like: kv.ID_LIKE, at };
}

// ── 설치 목록 ──

/**
 * 붙여 넣은 글에서 배포판과 설치 패키지를 읽는다. 배포판 정보·패키지 목록 둘 다 없으면 null (다른 형식)
 * 알아듣는 목록:
 * - dpkg-query -W -f='${source:Package} ${source:Version}\n' (권장: 소스 패키지) · dpkg -l · dpkg-query -W (바이너리: 일부 못 찾음)
 * - apk list --installed (소스 이름이 {} 안에) · apk info -v (바이너리)
 * - rpm -qa --qf '%{NAME} %{EPOCHNUM}:%{VERSION}-%{RELEASE}\n' (권장) · rpm -qa (epoch 없음)
 */
export function osPackages(text: string): OsParsed | null {
	const lines = text.split(/\r?\n/);
	const rel = parseOsRelease(lines);
	const out: OsParsed = { entries: [], errors: [], notes: [] };
	if (rel.id) {
		const o = osOf(rel.id, rel.version ?? '', rel.like);
		if (typeof o === 'string') out.unknownOs = o;
		else out.os = o;
	}
	let bin = 0;
	let noEpoch = 0;
	const formats = new Set<string>();
	const seen = new Set<string>();
	const add = (name: string, raw: string, line: number) => {
		// epoch 0 은 OSV 자료에 적지 않는다
		const version = raw.replace(/^0:/, '');
		const k = `${name}@${version}`;
		if (seen.has(k)) return;
		seen.add(k);
		out.entries.push({ name, version, line });
	};
	lines.forEach((raw, i) => {
		if (rel.at.has(i)) return;
		const l = raw.trim();
		if (/^gpg-pubkey\b/.test(l)) return;
		if (!l || l.startsWith('#') || /^(Desired=|\| Status=|\|\/ Err\?=|\|\|\/ Name|\+\+\+-=)/.test(l) || /^(WARNING|Listing)\b/.test(l)) return;
		let m: RegExpExecArray | null;
		// dpkg -l: ii  libssl3:amd64  3.0.11-1~deb12u2  amd64  설명
		if ((m = /^([a-z][a-zA-Z]{1,2})\s+([^\s:]+)(?::[a-z0-9]+)?\s+(\S+)\s+(\S+)(?:\s+.*)?$/.exec(l)) && /^(ii|hi|iU|iF|rc|un|pn)$/.test(m[1])) {
			formats.add('dpkg -l');
			if (m[1] === 'ii' || m[1] === 'hi') {
				bin++;
				add(m[2], m[3], i + 1);
			}
			return;
		}
		// apk list --installed: openssl-3.1.4-r0 x86_64 {openssl} (Apache-2.0) [installed]
		if ((m = /^(\S+)-(\d[^-\s]*-r\d+)\s+\S+\s+\{([^}]+)\}/.exec(l))) {
			formats.add('apk list --installed');
			add(m[3], m[2], i + 1);
			return;
		}
		// apk info -v: libcrypto3-3.1.4-r0
		if ((m = /^([a-z0-9][\w.+-]*?)-(\d[\w.]*(?:_[a-z]+\d*)*-r\d+)$/.exec(l))) {
			formats.add('apk info -v');
			bin++;
			add(m[1], m[2], i + 1);
			return;
		}
		// rpm -qa: openssl-libs-3.0.7-24.el9.x86_64 (epoch 없음)
		if ((m = /^([\w.+-]+?)-(\d[\w.+~^]*)-([\w.+~^]+?)\.(x86_64|aarch64|noarch|i686|ppc64le|s390x|src)$/.exec(l))) {
			formats.add('rpm -qa');
			noEpoch++;
			add(m[1], `${m[2]}-${m[3]}`, i + 1);
			return;
		}
		// 이름 버전 (dpkg-query·rpm --qf 로 뽑은 두 칸, 탭이나 공백)
		if ((m = /^([a-z0-9][\w.+:-]*?)(?::[a-z0-9]+)?[\t ]+((?:\d+:)?\d[\w.+~^:-]*)$/i.exec(l))) {
			formats.add('이름 버전');
			add(m[1], m[2], i + 1);
			return;
		}
		out.errors.push({ line: i + 1, input: l.length > 80 ? l.slice(0, 80) + '…' : l, error: '패키지 줄로 읽지 못했습니다' });
	});
	if (!out.os && !out.unknownOs && !out.entries.length) return null;
	// 다른 형식(requirements 등)을 가로채지 않게: 배포판 정보가 없으면 dpkg·apk·rpm 고유 형식일 때만
	if (!rel.id && !(formats.has('dpkg -l') || formats.has('apk list --installed') || formats.has('apk info -v') || formats.has('rpm -qa'))) return null;
	out.format = [...formats].join('·') || undefined;
	const k = out.os?.kind;
	if (bin && (k === 'dpkg' || k === 'apk'))
		out.notes.push(
			k === 'dpkg'
				? "dpkg -l 은 바이너리 패키지 이름이라(libssl3 → 소스 openssl) 일부를 찾지 못합니다. 빠짐없이 보려면 dpkg-query -W -f='${source:Package} ${source:Version}\\n' | sort -u 의 출력을 넣으세요"
				: 'apk info -v 는 바이너리 패키지 이름이라(libcrypto3 → 소스 openssl) 일부를 찾지 못합니다. 빠짐없이 보려면 apk list --installed 의 출력을 넣으세요'
		);
	if (noEpoch && k === 'rpm')
		out.notes.push("rpm -qa 에는 epoch 가 없어(openssl 은 1:) 이미 고친 것도 걸린다고 나올 수 있습니다. rpm -qa --qf '%{NAME} %{EPOCHNUM}:%{VERSION}-%{RELEASE}\\n' 의 출력을 넣으세요");
	if (out.os?.note) out.notes.push(out.os.note);
	return out;
}

/** 화면 안내용 명령 (배포판별) */
export const OS_COMMANDS = {
	dpkg: "cat /etc/os-release; dpkg-query -W -f='${source:Package} ${source:Version}\\n' | sort -u",
	apk: 'cat /etc/os-release; apk list --installed',
	rpm: "cat /etc/os-release; rpm -qa --qf '%{NAME} %{EPOCHNUM}:%{VERSION}-%{RELEASE}\\n'"
};
