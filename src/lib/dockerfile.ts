/**
 * Dockerfile 점검 + Spring Boot Dockerfile 만들기.
 * BuildKit 규칙(이름이 영어 대문자로 시작하는 것)은 docker buildx build --call=check 결과와 대조해 맞췄고,
 * 나머지(이름이 DF로 시작)는 hadolint 등에서 널리 쓰는 모범 사례를 옮긴 것이다.
 */

export type Level = 'error' | 'warn' | 'info';
export type Finding = { line: number; rule: string; level: Level; message: string; fix?: string; buildkit?: boolean };
export type Instr = {
	line: number; // 시작 줄 (1부터)
	endLine: number;
	cmd: string; // 원래 대소문자
	name: string; // 소문자
	args: string; // 줄 이음을 합친 인자
	json: string[] | null; // exec(JSON) 형식이면 배열
	flags: Record<string, string>; // --from=… 같은 플래그
	rest: string; // 플래그를 뺀 인자
	heredoc: boolean;
};
export type Stage = { from: Instr; base: string; name: string | null; index: number; instrs: Instr[] };
export type Parsed = { instrs: Instr[]; meta: Instr[]; stages: Stage[]; escape: string; errors: Finding[]; emptyCont: number[] };

const KNOWN = new Set(['from', 'run', 'cmd', 'label', 'maintainer', 'expose', 'env', 'add', 'copy', 'entrypoint', 'volume', 'user', 'workdir', 'arg', 'onbuild', 'stopsignal', 'healthcheck', 'shell']);

function parseJson(s: string): string[] | null {
	const t = s.trim();
	if (!t.startsWith('[')) return null;
	try {
		const v = JSON.parse(t);
		return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
	} catch {
		return null;
	}
}

function splitFlags(args: string): { flags: Record<string, string>; rest: string } {
	const flags: Record<string, string> = {};
	let rest = args.trimStart();
	let m: RegExpExecArray | null;
	while ((m = /^--([A-Za-z][\w-]*)(?:=("[^"]*"|\S*))?(?:\s+|$)/.exec(rest))) {
		flags[m[1].toLowerCase()] = (m[2] ?? '').replace(/^"(.*)"$/, '$1');
		rest = rest.slice(m[0].length);
	}
	return { flags, rest };
}

export function parseDockerfile(src: string): Parsed {
	const lines = src.replace(/\r\n?/g, '\n').split('\n');
	let escape = '\\';
	const errors: Finding[] = [];
	const emptyCont: number[] = [];
	// 파서 지시문: 맨 위의 # key=value 주석들
	for (const l of lines) {
		const m = /^\s*#\s*([a-zA-Z][a-zA-Z0-9]*)\s*=\s*(\S+)\s*$/.exec(l);
		if (!m) break;
		if (m[1].toLowerCase() === 'escape') {
			if (m[2] === '`' || m[2] === '\\') escape = m[2];
			else errors.push({ line: 1, rule: 'DF000', level: 'error', message: `escape 지시문에는 \\ 또는 \` 만 쓸 수 있습니다` });
		}
	}
	const instrs: Instr[] = [];
	let i = 0;
	while (i < lines.length) {
		const raw = lines[i];
		if (/^\s*$/.test(raw) || /^\s*#/.test(raw)) {
			i++;
			continue;
		}
		const start = i;
		let text = '';
		let cur = raw;
		let pendingEmpty: number[] = [];
		let hadEmpty = false;
		// 줄 이음
		for (;;) {
			const t = cur.replace(/\s+$/, '');
			if (t.endsWith(escape)) {
				text += t.slice(0, -1);
				i++;
				// 이어지는 줄에서 주석은 건너뛰고, 빈 줄은 기록
				while (i < lines.length && (/^\s*#/.test(lines[i]) || /^\s*$/.test(lines[i]))) {
					if (/^\s*$/.test(lines[i])) pendingEmpty.push(i + 1);
					i++;
				}
				if (i >= lines.length) break;
				if (pendingEmpty.length) {
					hadEmpty = true;
					pendingEmpty = [];
				}
				cur = lines[i];
			} else {
				text += cur;
				i++;
				break;
			}
		}
		// BuildKit 은 명령마다 한 번, 그 명령의 마지막 줄에 알린다
		if (hadEmpty) emptyCont.push(i);
		const m = /^\s*(\S+)\s*([\s\S]*)$/.exec(text);
		if (!m) continue;
		const cmd = m[1];
		const name = cmd.toLowerCase();
		const args = m[2].trim();
		let heredoc = false;
		// heredoc: <<EOF, <<-EOF, <<"EOF" … 줄들은 본문이다
		if (['run', 'copy', 'add'].includes(name)) {
			const re = /<<(-?)(["']?)([A-Za-z_][\w]*)\2/g;
			const words: { word: string; strip: boolean }[] = [];
			let h: RegExpExecArray | null;
			while ((h = re.exec(args))) words.push({ word: h[3], strip: h[1] === '-' });
			for (const w of words) {
				heredoc = true;
				while (i < lines.length) {
					const l = w.strip ? lines[i].replace(/^\t+/, '') : lines[i];
					i++;
					if (l === w.word) break;
				}
			}
		}
		const { flags, rest } = splitFlags(args);
		instrs.push({ line: start + 1, endLine: i, cmd, name, args, json: heredoc ? null : parseJson(rest), flags, rest, heredoc });
		if (!KNOWN.has(name)) errors.push({ line: start + 1, rule: 'DF001', level: 'error', message: `알 수 없는 명령어 ${cmd} — 빌드가 실패합니다` });
	}
	const meta: Instr[] = [];
	const stages: Stage[] = [];
	for (const ins of instrs) {
		if (ins.name === 'from') {
			const parts = ins.rest.split(/\s+/).filter(Boolean);
			const asIdx = parts.findIndex((p) => p.toLowerCase() === 'as');
			stages.push({ from: ins, base: parts[0] ?? '', name: asIdx >= 0 ? (parts[asIdx + 1] ?? null) : null, index: stages.length, instrs: [] });
			if (!parts.length) errors.push({ line: ins.line, rule: 'DF002', level: 'error', message: 'FROM 에 이미지가 없습니다' });
		} else if (!stages.length) {
			if (ins.name === 'arg') meta.push(ins);
			else errors.push({ line: ins.line, rule: 'DF003', level: 'error', message: `FROM 보다 앞에는 ARG 만 올 수 있습니다 (${ins.cmd})` });
		} else stages[stages.length - 1].instrs.push(ins);
	}
	if (!stages.length && instrs.length) errors.push({ line: 1, rule: 'DF002', level: 'error', message: 'FROM 이 없습니다' });
	return { instrs, meta, stages, escape, errors, emptyCont };
}

// ── 변수 ──

const BUILTIN_ARGS = ['TARGETPLATFORM', 'TARGETOS', 'TARGETARCH', 'TARGETVARIANT', 'BUILDPLATFORM', 'BUILDOS', 'BUILDARCH', 'BUILDVARIANT'];

/** $X, ${X}, ${X:-y} 등에서 변수 이름들. 기본값이 있는 것은 따로 */
function varRefs(s: string, escape: string): { name: string; hasDefault: boolean }[] {
	const out: { name: string; hasDefault: boolean }[] = [];
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === escape) {
			i++;
			continue;
		}
		if (c === "'") {
			// 작은따옴표 안은 펼치지 않는다
			const e = s.indexOf("'", i + 1);
			if (e > 0) i = e;
			continue;
		}
		if (c !== '$') continue;
		let m = /^\$\{([A-Za-z_][A-Za-z0-9_]*)(:?[-+?][^}]*)?\}/.exec(s.slice(i));
		if (m) {
			out.push({ name: m[1], hasDefault: !!m[2] });
			i += m[0].length - 1;
			continue;
		}
		m = /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(s.slice(i));
		if (m) {
			out.push({ name: m[1], hasDefault: false });
			i += m[0].length - 1;
		}
	}
	return out;
}

/** ENV/ARG/LABEL 의 key=value 들 (따옴표 고려) */
function kvPairs(rest: string): { key: string; value: string | null }[] {
	const out: { key: string; value: string | null }[] = [];
	const re = /([^\s=]+)(?:=("(?:[^"\\]|\\.)*"|'[^']*'|\S*))?/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(rest))) out.push({ key: m[1], value: m[2] === undefined ? null : m[2].replace(/^(["'])([\s\S]*)\1$/, '$2') });
	return out;
}

/** "ENV key value" 옛 형식인가: 첫 낱말(따옴표 고려)에 = 가 없다 */
function isLegacyKV(rest: string): boolean {
	const m = /^(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s="']+)+/.exec(rest.trim());
	const first = m ? m[0] : '';
	return !rest.trim().slice(first.length).startsWith('=') && /\s/.test(rest.trim());
}
/** ENV/ARG 가 정의하는 이름들 (ENV key value 옛 형식 포함) */
function envKeys(ins: Instr): string[] {
	if (ins.name === 'env' && isLegacyKV(ins.rest)) return [ins.rest.trim().split(/\s+/)[0]];
	return kvPairs(ins.rest).map((kv) => kv.key);
}
/** key=value 의 값 부분을 따옴표 그대로 (작은따옴표 안은 변수를 펼치지 않으므로) */
function rawValues(rest: string): string[] {
	if (isLegacyKV(rest)) return [rest.trim().split(/\s+/).slice(1).join(' ')];
	const out: string[] = [];
	const re = /[^\s=]+(?:=("(?:[^"\\]|\\.)*"|'[^']*'|\S*))?/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(rest))) if (m[1]) out.push(m[1]);
	return out;
}

const SECRET_RE = /(?:_|^)(?:apikey|auth|credential|credentials|key|password|pword|passwd|secret|token)(?:_|$)/i;
const SECRET_ALLOW = /(?:_|^)(?:public|file)(?:_|$)/i;

function levenshtein(a: string, b: string): number {
	const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
	for (let j = 1; j <= b.length; j++) d[0][j] = j;
	for (let i = 1; i <= a.length; i++)
		for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
	return d[a.length][b.length];
}

export type LintOptions = {
	/** 베이스 이미지에 이미 있는 ENV (UndefinedVar 판단용). 모르면 흔한 것만 가정 */
	baseEnv?: string[];
};
const COMMON_BASE_ENV = ['PATH', 'HOME', 'HOSTNAME', 'LANG', 'LC_ALL', 'JAVA_HOME', 'JAVA_VERSION', 'NODE_VERSION', 'PYTHON_VERSION', 'GOPATH', 'GOLANG_VERSION', 'TZ', 'USER'];

// ── 점검 ──

export function lintDockerfile(src: string, opt: LintOptions = {}): { findings: Finding[]; parsed: Parsed } {
	const p = parseDockerfile(src);
	const f: Finding[] = [...p.errors];
	const bk = (line: number, rule: string, message: string, fix?: string) => f.push({ line, rule, level: 'warn', message, fix, buildkit: true });
	const df = (line: number, rule: string, level: Level, message: string, fix?: string) => f.push({ line, rule, level, message, fix });

	// NoEmptyContinuation
	for (const l of p.emptyCont) bk(l, 'NoEmptyContinuation', '줄 이음(\\) 사이에 빈 줄이 있습니다. 지금은 무시되지만 앞으로 오류가 될 수 있습니다', '빈 줄을 지우세요');

	// ConsistentInstructionCasing
	// 첫 FROM 앞의 ARG 는 BuildKit 이 세지도 알리지도 않는다
	const all = p.stages.flatMap((s) => [s.from, ...s.instrs]).filter((x) => KNOWN.has(x.name));
	const selfConsistent = (s: string) => s === s.toLowerCase() || s === s.toUpperCase();
	let lower = 0,
		upper = 0;
	for (const x of all) if (selfConsistent(x.cmd)) x.cmd === x.cmd.toLowerCase() ? lower++ : upper++;
	const majorityLower = lower > upper;
	for (const x of all) {
		if (!selfConsistent(x.cmd) || (majorityLower && x.cmd === x.cmd.toUpperCase()) || (!majorityLower && x.cmd === x.cmd.toLowerCase()))
			bk(x.line, 'ConsistentInstructionCasing', `명령어 ${x.cmd} 의 대소문자가 다른 명령어들(${majorityLower ? '소문자' : '대문자'})과 다릅니다`, majorityLower ? x.cmd.toLowerCase() : x.cmd.toUpperCase());
	}

	// 단계 이름
	const metaArgs = new Map<string, string | null>();
	for (const a of p.meta) for (const kv of kvPairs(a.rest)) metaArgs.set(kv.key, kv.value);
	const seenStage = new Set<string>();
	for (const s of p.stages) {
		const fromWord = s.from.cmd;
		const parts = s.from.rest.split(/\s+/).filter(Boolean);
		const asWord = parts.find((x) => x.toLowerCase() === 'as');
		if (asWord && s.name) {
			const fl = fromWord === fromWord.toLowerCase(),
				fu = fromWord === fromWord.toUpperCase();
			const al = asWord === asWord.toLowerCase(),
				au = asWord === asWord.toUpperCase();
			if ((fl && !al) || (fu && !au)) bk(s.from.line, 'FromAsCasing', `'${asWord}' 와 '${fromWord}' 의 대소문자가 다릅니다`, fu ? 'AS' : 'as');
		}
		if (s.name) {
			if (s.name !== s.name.toLowerCase()) bk(s.from.line, 'StageNameCasing', `단계 이름 '${s.name}' 은 소문자로 쓰세요`, s.name.toLowerCase());
			const ln = s.name.toLowerCase();
			if (seenStage.has(ln)) bk(s.from.line, 'DuplicateStageName', `단계 이름 "${ln}" 이 겹칩니다`);
			seenStage.add(ln);
			if (ln === 'context' || ln === 'scratch') bk(s.from.line, 'ReservedStageName', `"${ln}" 은 예약된 이름이라 단계 이름으로 쓰지 마세요`);
		}
		// FROM --platform
		const plat = s.from.flags.platform;
		if (plat !== undefined) {
			if (/^\$\{?TARGETPLATFORM\}?$/.test(plat)) bk(s.from.line, 'RedundantTargetPlatform', '--platform=$TARGETPLATFORM 은 기본 동작이라 필요 없습니다', '--platform 을 지우세요');
			else if (!plat.includes('$')) {
				const words = (s.name ?? '').split(/[-_.]/);
				const pp = plat.split('/');
				if (!(s.name && pp.some((x) => words.includes(x)))) bk(s.from.line, 'FromPlatformFlagConstDisallowed', `FROM --platform 에 고정값(${plat})을 쓰지 마세요`, '--platform=$BUILDPLATFORM 같은 변수를 쓰세요');
			}
		}
		// FROM 의 변수
		const builtinOk = new Set([...BUILTIN_ARGS, ...metaArgs.keys()]);
		for (const r of varRefs(s.from.rest + ' ' + (plat ?? ''), p.escape)) {
			if (!builtinOk.has(r.name)) bk(s.from.line, 'UndefinedArgInFrom', `FROM 에서 쓴 ARG ${r.name} 이 첫 FROM 앞에 선언되지 않았습니다`);
		}
		const baseVars = varRefs(s.base, p.escape);
		if (baseVars.length) {
			// 기본값 없는 ARG 를 빈 값으로 펼쳤을 때 이미지 이름이 깨지는가
			const expanded = s.base.replace(/\$\{([A-Za-z_]\w*)(?::?-([^}]*))?\}|\$([A-Za-z_]\w*)/g, (_, a, d, b) => {
				const n = a ?? b;
				const v = metaArgs.get(n);
				return v ?? d ?? (BUILTIN_ARGS.includes(n) ? 'x' : '');
			});
			if (!expanded || /:$|@$|^[:@/]|\/$/.test(expanded) || /[:/]{2}/.test(expanded))
				bk(s.from.line, 'InvalidDefaultArgInFrom', `ARG 기본값이 없으면 FROM 이미지가 "${expanded}" 로 펼쳐져 잘못된 이름이 됩니다`, 'ARG 에 기본값을 주세요');
		}
	}

	for (const s of p.stages) {
		const count: Record<string, Instr[]> = {};
		const declared = new Set<string>(opt.baseEnv ?? COMMON_BASE_ENV);
		// 앞 단계(FROM 단계이름)에서 이어받는 ENV 와 SHELL
		const chain: Stage[] = [];
		for (let cur: Stage | undefined = s; cur; ) {
			const b = cur.base.toLowerCase();
			const at: number = cur.index;
			cur = p.stages.find((x) => x.name && x.name.toLowerCase() === b && x.index < at);
			if (cur) chain.unshift(cur);
		}
		let shellSet = chain.some((c) => c.instrs.some((x) => x.name === 'shell'));
		let workdirSet = chain.some((c) => c.instrs.some((x) => x.name === 'workdir'));
		for (const c of chain) for (const ins of c.instrs) if (ins.name === 'env') envKeys(ins).forEach((k) => declared.add(k));
		for (const ins of s.instrs) {
			(count[ins.name] ??= []).push(ins);
			switch (ins.name) {
				case 'maintainer':
					bk(ins.line, 'MaintainerDeprecated', 'MAINTAINER 는 더 이상 쓰지 않습니다', `LABEL org.opencontainers.image.authors="${ins.rest}"`);
					break;
				case 'shell':
					shellSet = true;
					break;
				case 'env':
				case 'label': {
					if (ins.rest && isLegacyKV(ins.rest)) {
						const [k, ...v] = ins.rest.trim().split(/\s+/);
						bk(ins.line, 'LegacyKeyValueFormat', `"${ins.cmd} key value" 대신 "${ins.cmd} key=value" 형식을 쓰세요`, `${ins.cmd} ${k}=${JSON.stringify(v.join(' '))}`);
					}
					break;
				}
				case 'workdir': {
					const path = ins.rest.replace(/^["']|["']$/g, '');
					if (!path.startsWith('/') && !path.startsWith('$') && !workdirSet) bk(ins.line, 'WorkdirRelativePath', `상대 경로 WORKDIR "${path}" 는 베이스 이미지가 바뀌면 다른 곳이 됩니다`, `WORKDIR /${path}`);
					workdirSet = true;
					break;
				}
				case 'expose': {
					for (const port of ins.rest.split(/\s+/).filter(Boolean)) {
						if (/:/.test(port.replace(/^\$\{[^}]*\}|\$\w+/, ''))) bk(ins.line, 'ExposeInvalidFormat', `EXPOSE ${port}: IP 나 호스트 포트를 적지 마세요 (포트 연결은 docker run -p 에서)`);
						const proto = port.split('/')[1];
						if (proto && proto !== proto.toLowerCase()) bk(ins.line, 'ExposeProtoCasing', `EXPOSE ${port}: 프로토콜은 소문자로 쓰세요`, port.toLowerCase());
					}
					break;
				}
				case 'cmd':
				case 'entrypoint':
					if (!ins.json && !shellSet && ins.rest) bk(ins.line, 'JSONArgsRecommended', `${ins.cmd} 는 JSON(exec) 형식을 쓰세요. 쉘 형식이면 sh 가 PID 1 이 되어 SIGTERM 이 앱에 전달되지 않습니다`, `${ins.cmd} ${JSON.stringify(ins.rest.split(/\s+/))}`);
					break;
			}
			// SecretsUsedInArgOrEnv
			if (ins.name === 'arg' || ins.name === 'env')
				for (const kv of kvPairs(ins.rest)) {
					const key = ins.name === 'env' && !ins.rest.includes('=') ? ins.rest.trim().split(/\s+/)[0] : kv.key;
					if (SECRET_RE.test(key) && !SECRET_ALLOW.test(key)) bk(ins.line, 'SecretsUsedInArgOrEnv', `${ins.cmd} "${key}" 처럼 민감한 값을 ARG/ENV 로 넘기면 이미지 기록에 남습니다`, 'RUN --mount=type=secret 을 쓰세요');
					if (ins.name === 'env' && !ins.rest.includes('=')) break;
				}
			// UndefinedVar: RUN 밖에서 쓴 변수 (RUN 등은 쉘이 펼친다). 기본값(${X:-y})이 있어도 알린다
			if (!['run', 'cmd', 'entrypoint', 'healthcheck', 'onbuild', 'shell', 'expose', 'maintainer'].includes(ins.name) && !ins.heredoc) {
				let text = Object.entries(ins.flags).filter(([k]) => k !== 'from').map(([, v]) => v).join(' ') + ' ' + ins.rest;
				if (ins.name === 'env' || ins.name === 'arg' || ins.name === 'label') text = rawValues(ins.rest).join(' ');
				for (const r of varRefs(text, p.escape)) {
					if (declared.has(r.name)) continue;
					const near = [...declared].filter((d) => levenshtein(d.toLowerCase(), r.name.toLowerCase()) <= 2).sort((a, b) => levenshtein(a, r.name) - levenshtein(b, r.name))[0];
					bk(ins.line, 'UndefinedVar', `정의되지 않은 변수 $${r.name} 을 썼습니다${near ? ` ($${near} 의 오타?)` : ''}`);
				}
			}
			if (ins.name === 'env' || ins.name === 'arg') envKeys(ins).forEach((k) => declared.add(k));
		}
		for (const k of ['cmd', 'entrypoint', 'healthcheck']) {
			const list = count[k] ?? [];
			for (const ins of list.slice(0, -1)) bk(ins.line, 'MultipleInstructionsDisallowed', `한 단계에 ${ins.cmd} 가 여러 번 있으면 마지막 것만 쓰입니다`);
		}
	}

	// ── 모범 사례 (DF) ──
	const names = new Set(p.stages.map((s) => s.name?.toLowerCase()).filter(Boolean) as string[]);
	const last = p.stages[p.stages.length - 1];
	for (const s of p.stages) {
		const base = s.base;
		const isStageRef = names.has(base.toLowerCase()) && p.stages.some((x) => x.name?.toLowerCase() === base.toLowerCase() && x.index < s.index);
		if (!isStageRef && base && base !== 'scratch' && !base.includes('$')) {
			const noDigest = !base.includes('@');
			const tag = /:([^/:]+)$/.exec(base)?.[1];
			if (noDigest && !tag) df(s.from.line, 'DF100', 'warn', `${base} 에 태그가 없어 :latest 가 쓰입니다. 언제 바뀔지 모릅니다`, `${base}:<버전>`);
			else if (noDigest && tag === 'latest') df(s.from.line, 'DF101', 'warn', ':latest 는 언제 바뀔지 모릅니다. 버전 태그를 쓰세요');
		}
		if (s === last && last && /(^|\/)(openjdk|eclipse-temurin|amazoncorretto|bellsoft\/liberica[\w-]*|sapmachine|azul\/zulu-openjdk[\w-]*)(:|$)/.test(base) && /jdk/.test(base) && !/jre/.test(base) && p.stages.length > 1)
			df(s.from.line, 'DF200', 'info', '실행 단계에 JDK 이미지를 쓰고 있습니다. JRE 이미지면 더 작습니다', base.replace(/jdk/, 'jre'));
		// 정식 판 태그(8·11·17·21, -jre-slim 등)는 Docker Hub 에서 지워져 받을 수 없다 (2026-12 확인: tests/fixtures/baseimage/openjdk.txt). 남은 것은 early access(-ea) 뿐
		if (/^(docker\.io\/)?(library\/)?openjdk(:|$)/.test(base) && !/:[\w.-]*-ea\b/.test(base))
			df(s.from.line, 'DF201', 'error', 'openjdk 공식 이미지는 2022년에 지원이 끝났고, 정식 판 태그는 Docker Hub 에서 지워져 이미지를 받지 못합니다 (빌드 실패: not found)', base.replace(/^(docker\.io\/)?(library\/)?openjdk(:(\d+))?.*$/, (_m, _a, _b, _c, v) => `eclipse-temurin:${v ?? '21'}-jre`));

		const users: Instr[] = [];
		let aptUpdateAlone: Instr | null = null;
		const hasPipefail = s.instrs.some((x) => x.name === 'shell' && /pipefail/.test(x.args));
		for (const ins of s.instrs) {
			if (ins.name === 'user') users.push(ins);
			if (ins.name === 'add') {
				const src = ins.rest.split(/\s+/).slice(0, -1);
				const isUrl = src.some((x) => /^https?:\/\//.test(x));
				const isArchive = src.some((x) => /\.(tar|tar\.gz|tgz|tar\.bz2|tbz2?|tar\.xz|txz|tar\.zst)$/.test(x));
				const isGit = src.some((x) => /^git@|\.git(#|$)/.test(x));
				if (!isUrl && !isArchive && !isGit) df(ins.line, 'DF300', 'warn', '압축을 풀거나 URL 을 받는 게 아니면 ADD 대신 COPY 를 쓰세요', ins.args.replace(/^/, 'COPY '));
				else if (isUrl && !ins.flags.checksum) df(ins.line, 'DF301', 'info', 'URL 을 ADD 할 때는 --checksum=sha256:… 으로 무결성을 확인하세요');
			}
			if (ins.name === 'copy' && /^\.\s+\.?\/?\s*$|^\.\s+\S+$/.test(ins.rest) && !ins.flags.from) df(ins.line, 'DF302', 'info', 'COPY . 은 빌드 문맥 전체를 넣습니다. .dockerignore 로 .git, build/, node_modules 등을 빼세요');
			if (ins.name === 'copy' && ins.flags.from && /^\d+$/.test(ins.flags.from)) df(ins.line, 'DF303', 'info', `COPY --from=${ins.flags.from} 처럼 번호 대신 단계 이름(FROM … AS 이름)을 쓰면 순서가 바뀌어도 안전합니다`);
			if (ins.name === 'copy' && ins.flags.from && !/^\d+$/.test(ins.flags.from) && !ins.flags.from.includes('/') && !ins.flags.from.includes(':') && !ins.flags.from.includes('$')) {
				const ref = p.stages.find((x) => x.name?.toLowerCase() === ins.flags.from.toLowerCase());
				if (ref === s) df(ins.line, 'DF304', 'error', `COPY --from=${ins.flags.from} 이 자기 단계를 가리킵니다`);
			}
			if (ins.name === 'workdir' || ins.name === 'user' || ins.name === 'expose') continue;
			if (ins.name !== 'run') continue;
			const cmdText = ins.json ? ins.json.join(' ') : ins.rest;
			const pieces = cmdText.split(/&&|\|\||;|\n/).map((x) => x.trim());
			for (const pc of pieces) {
				if (/^cd(\s|$)/.test(pc) && pieces.length > 1) {
					df(ins.line, 'DF400', 'info', 'RUN 안의 cd 대신 WORKDIR 를 쓰면 읽기 쉽습니다');
					break;
				}
			}
			if (/(^|[\s;&|])sudo\s/.test(cmdText)) df(ins.line, 'DF401', 'warn', '빌드 중에는 이미 root 라서 sudo 가 필요 없습니다');
			if (/(^|[\s;&|])apt\s+(install|update|upgrade)/.test(cmdText)) df(ins.line, 'DF410', 'warn', 'apt 는 대화형용입니다. 스크립트에서는 apt-get 을 쓰세요');
			if (/apt-get\s+(-\S+\s+)*install/.test(cmdText)) {
				if (!/(\s-\w*y|--yes|--assume-yes|-qq)/.test(cmdText)) df(ins.line, 'DF411', 'error', 'apt-get install 에 -y 가 없어 빌드가 멈춥니다');
				if (!/--no-install-recommends/.test(cmdText)) df(ins.line, 'DF412', 'info', 'apt-get install --no-install-recommends 를 쓰면 이미지가 작아집니다');
				if (!/rm\s+-[rf]+\s+\/var\/lib\/apt\/lists/.test(cmdText) && !ins.flags.mount) df(ins.line, 'DF413', 'info', '같은 RUN 끝에 rm -rf /var/lib/apt/lists/* 를 넣어 캐시를 지우세요');
				if (!/apt-get\s+(-\S+\s+)*update/.test(cmdText) && aptUpdateAlone) df(ins.line, 'DF414', 'warn', `apt-get update(${aptUpdateAlone.line}줄)와 install 을 한 RUN 에 두세요. 따로 두면 update 층이 캐시되어 오래된 목록으로 설치합니다`);
			} else if (/apt-get\s+(-\S+\s+)*update/.test(cmdText)) aptUpdateAlone = ins;
			if (/apk\s+(-\S+\s+)*add/.test(cmdText) && !/--no-cache/.test(cmdText) && !ins.flags.mount) df(ins.line, 'DF420', 'info', 'apk add --no-cache 를 쓰면 인덱스가 이미지에 남지 않습니다');
			if (/(^|[\s;&|])(dnf|yum|microdnf)\s+(-\S+\s+)*install/.test(cmdText) && !/clean all/.test(cmdText)) df(ins.line, 'DF421', 'info', '같은 RUN 끝에 dnf/yum clean all 로 캐시를 지우세요');
			if (/pip3?\s+install/.test(cmdText) && !/--no-cache-dir/.test(cmdText) && !ins.flags.mount) df(ins.line, 'DF422', 'info', 'pip install --no-cache-dir 를 쓰면 이미지가 작아집니다');
			if (!ins.json && !hasPipefail && /\|(?!\|)/.test(cmdText.replace(/\|\|/g, '')) && /(curl|wget)\b/.test(cmdText))
				df(ins.line, 'DF430', 'warn', '파이프(|) 앞 명령이 실패해도 RUN 이 성공합니다. SHELL ["/bin/bash", "-o", "pipefail", "-c"] 를 먼저 두세요');
			if (/(curl|wget)[^|]*\|\s*(ba|z)?sh\b/.test(cmdText)) df(ins.line, 'DF431', 'info', '받은 스크립트를 바로 실행(curl | sh)하면 검증 없이 실행됩니다');
			if (/(mvn|mvnw|gradle|gradlew)\b/.test(cmdText) && !ins.flags.mount) df(ins.line, 'DF440', 'info', 'RUN --mount=type=cache,target=/root/.m2 (Gradle 은 /root/.gradle) 로 의존성을 캐시하면 다시 빌드할 때 빠릅니다');
		}
		// 마지막 단계의 사용자
		if (s === last) {
			const lastUser = users[users.length - 1];
			const u = lastUser?.rest.trim().split(':')[0];
			if (!lastUser && base !== 'scratch' && !/distroless.*nonroot|chainguard|:nonroot/.test(base)) df(s.from.line, 'DF500', 'warn', '실행 단계에 USER 가 없어 root 로 실행됩니다', 'RUN useradd -r app → USER app (또는 USER 1000)');
			else if (u === 'root' || u === '0') df(lastUser.line, 'DF501', 'warn', '마지막 USER 가 root 입니다');
			const cmds = s.instrs.filter((x) => x.name === 'cmd' || x.name === 'entrypoint');
			const run = cmds.map((x) => (x.json ? x.json.join(' ') : x.rest)).join(' ');
			if (/java\b/.test(run) && /-Xmx\d/.test(run)) df(cmds[0].line, 'DF600', 'info', '-Xmx 를 고정하면 컨테이너 메모리 제한을 바꿀 때마다 고쳐야 합니다. -XX:MaxRAMPercentage=75 를 고려하세요');
			if (cmds.some((x) => !x.json && /java\b/.test(x.rest)) && !shellExec(cmds)) df(cmds[0].line, 'DF601', 'warn', 'java 를 쉘 형식으로 띄우면 SIGTERM 이 JVM 에 가지 않아 graceful shutdown 이 안 됩니다');
			if (!s.instrs.some((x) => x.name === 'healthcheck') && /java|node|python|nginx/.test(run + base)) df(s.from.line, 'DF700', 'info', 'HEALTHCHECK 가 없습니다 (Kubernetes 라면 probe 로 대신하니 무시해도 됩니다)');
		}
	}
	f.sort((a, b) => a.line - b.line || (a.level === b.level ? 0 : a.level === 'error' ? -1 : b.level === 'error' ? 1 : a.level === 'warn' ? -1 : 1));
	return { findings: f, parsed: p };
}
const shellExec = (cmds: Instr[]) => cmds.some((x) => !x.json && /(^|\s)exec\s/.test(x.rest));

// ── Spring Boot Dockerfile 만들기 ──

export type BootOptions = {
	build: 'gradle' | 'maven';
	jdk: 17 | 21 | 25;
	/** 실행 이미지 */
	runtime: 'temurin-jre' | 'temurin-jre-alpine' | 'distroless' | 'corretto';
	/** 층 나누기: tools(Boot 3.3+ -Djarmode=tools), layertools(3.2 이하), none */
	layers: 'tools' | 'layertools' | 'none';
	/** CDS(클래스 데이터 공유)로 시작 시간 단축 (Boot 3.3+, tools 일 때) */
	cds: boolean;
	port: number;
	/** 컨테이너 메모리의 몇 %를 힙으로 */
	ramPercent: number;
	/** 빌드도 Dockerfile 안에서 (아니면 미리 만든 jar 를 COPY) */
	buildInDocker: boolean;
	/** 빌드 캐시 마운트 */
	cacheMount: boolean;
	healthcheck: boolean;
	user: boolean;
	tz: string;
};
export const BOOT_DEFAULTS: BootOptions = { build: 'gradle', jdk: 21, runtime: 'temurin-jre', layers: 'tools', cds: false, port: 8080, ramPercent: 75, buildInDocker: true, cacheMount: true, healthcheck: false, user: true, tz: '' };

function runtimeImage(o: BootOptions): string {
	switch (o.runtime) {
		case 'temurin-jre':
			return `eclipse-temurin:${o.jdk}-jre`;
		case 'temurin-jre-alpine':
			return `eclipse-temurin:${o.jdk}-jre-alpine`;
		case 'distroless':
			return `gcr.io/distroless/java${o.jdk}-${o.jdk >= 25 ? 'debian13' : 'debian12'}:nonroot`;
		case 'corretto':
			return `amazoncorretto:${o.jdk}-al2023-headless`;
	}
}

export function bootDockerfile(o: BootOptions): string {
	const L: string[] = ['# syntax=docker/dockerfile:1', ''];
	const jdkImg = `eclipse-temurin:${o.jdk}-jdk`;
	const jarGlob = o.build === 'gradle' ? 'build/libs/*.jar' : 'target/*.jar';
	const distroless = o.runtime === 'distroless';
	const alpine = o.runtime === 'temurin-jre-alpine';
	const corretto = o.runtime === 'corretto';
	const extract = o.layers !== 'none';
	// distroless 에는 쉘이 없어 RUN 을 못 쓴다 → CDS 학습은 다른 단계에서 못 하니 끈다
	const cds = o.cds && o.layers === 'tools' && !distroless;

	if (o.buildInDocker) {
		L.push(`FROM ${jdkImg} AS build`, 'WORKDIR /workspace');
		if (o.build === 'gradle') {
			L.push('# 의존성 정의만 먼저 복사해 층 캐시를 살린다', 'COPY gradlew settings.gradle* build.gradle* gradle.properties* ./', 'COPY gradle gradle', 'RUN chmod +x gradlew');
			const cache = o.cacheMount ? '--mount=type=cache,target=/root/.gradle ' : '';
			L.push(`RUN ${cache}./gradlew dependencies --no-daemon > /dev/null || true`, 'COPY src src');
			L.push(`RUN ${cache}./gradlew bootJar --no-daemon -x test`);
			L.push('# plain jar 는 빼고 실행 jar 하나만 남긴다', "RUN find build/libs -name '*-plain.jar' -delete && cp build/libs/*.jar app.jar");
		} else {
			L.push('COPY mvnw pom.xml ./', 'COPY .mvn .mvn', 'RUN chmod +x mvnw');
			const cache = o.cacheMount ? '--mount=type=cache,target=/root/.m2 ' : '';
			L.push(`RUN ${cache}./mvnw dependency:go-offline -B -q`, 'COPY src src');
			L.push(`RUN ${cache}./mvnw package -B -DskipTests`, 'RUN cp target/*.jar app.jar');
		}
		L.push('');
	}
	const jarSrc = o.buildInDocker ? '--from=build /workspace/app.jar' : jarGlob;
	if (extract) {
		L.push(`FROM ${alpine ? `eclipse-temurin:${o.jdk}-jre-alpine` : corretto ? runtimeImage(o) : `eclipse-temurin:${o.jdk}-jre`} AS extract`, 'WORKDIR /extract');
		L.push(`COPY ${jarSrc} app.jar`);
		if (o.layers === 'tools') L.push('# Spring Boot 3.3+: 층별 폴더로 풀기 (각 층에 app.jar 와 lib/ 가 나뉘어 들어간다)', 'RUN java -Djarmode=tools -jar app.jar extract --layers --destination out');
		else L.push('# Spring Boot 2.3 ~ 3.2', 'RUN java -Djarmode=layertools -jar app.jar extract --destination out');
		L.push('');
	}
	if (alpine && o.jdk === 17) L.push('# eclipse-temurin:17-jre-alpine 은 amd64 전용입니다 (Apple Silicon·Graviton 에서는 빌드 안 됨)');
	L.push(`FROM ${runtimeImage(o)}`, 'WORKDIR /app');
	if (o.tz && !distroless) L.push(`ENV TZ=${o.tz}`);
	if (o.user && !distroless) {
		if (alpine) L.push('RUN addgroup -S spring && adduser -S spring -G spring');
		else if (corretto) L.push('RUN dnf install -y shadow-utils && groupadd -r spring && useradd -r -g spring spring && dnf clean all');
		else L.push('RUN groupadd --system spring && useradd --system --gid spring spring');
	}
	if (o.healthcheck && !distroless && !alpine && !corretto) L.push('RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*');
	const own = o.user && !distroless ? '--chown=spring:spring ' : '';
	if (extract) {
		// 덜 바뀌는 층부터: 코드만 고치면 마지막 층만 다시 받는다
		for (const layer of ['dependencies', 'spring-boot-loader', 'snapshot-dependencies', 'application']) L.push(`COPY ${own}--from=extract /extract/out/${layer}/ ./`);
	} else L.push(`COPY ${own}${jarSrc} app.jar`);
	if (cds) L.push('# CDS 아카이브 학습: 앱을 띄웠다가 컨텍스트가 뜨면 바로 끝낸다 (DB 연결이 필요하면 학습용 프로파일을 쓰세요)', 'RUN java -XX:ArchiveClassesAtExit=app.jsa -Dspring.context.exit=onRefresh -jar app.jar');
	if (o.user && !distroless) L.push('USER spring');
	L.push(`EXPOSE ${o.port}`);
	if (o.healthcheck && !distroless) {
		const probe = alpine ? `wget -qO- http://localhost:${o.port}/actuator/health` : `curl -fsS http://localhost:${o.port}/actuator/health`;
		L.push(`HEALTHCHECK --interval=30s --timeout=3s --start-period=60s --retries=3 CMD ${probe} || exit 1`);
	}
	const jvm = [`-XX:MaxRAMPercentage=${o.ramPercent}`];
	if (cds) jvm.push('-XX:SharedArchiveFile=app.jsa');
	const main = extract && o.layers === 'layertools' ? ['org.springframework.boot.loader.launch.JarLauncher'] : ['-jar', 'app.jar'];
	if (extract && o.layers === 'layertools') L.push('# Spring Boot 3.1 이하는 org.springframework.boot.loader.JarLauncher');
	const javaCmd = ['java', ...jvm, ...main];
	L.push(`ENTRYPOINT ${JSON.stringify(javaCmd).replace(/","/g, '", "')}`);
	return L.join('\n') + '\n';
}

export function bootDockerignore(o: Pick<BootOptions, 'build' | 'buildInDocker'>): string {
	const common = ['.git', '.gitignore', '.idea', '*.iml', '.vscode', '.DS_Store', '*.log', 'Dockerfile*', '.dockerignore', 'docker-compose*.yml', 'compose*.yml', '.env', '.env.*', 'HELP.md', 'README.md'];
	const gradle = o.buildInDocker ? ['.gradle', 'build', '!gradle/wrapper/gradle-wrapper.jar', 'out', 'bin'] : ['.gradle', 'build/*', '!build/libs', 'build/libs/*-plain.jar', 'out', 'bin'];
	const maven = o.buildInDocker ? ['target', '!.mvn/wrapper/maven-wrapper.jar'] : ['target/*', '!target/*.jar'];
	return ['# 빌드 문맥에서 뺄 것', ...common, '', o.build === 'gradle' ? '# Gradle' : '# Maven', ...(o.build === 'gradle' ? gradle : maven)].join('\n') + '\n';
}
