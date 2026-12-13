// kubectl get pods / describe pod / get events / logs 출력 → 파드마다 왜 안 뜨는지.
// CrashLoopBackOff(종료 코드별), OOMKilled(JVM -Xmx 와 limit 비교), ImagePullBackOff(이름·태그·인증·rate limit·플랫폼),
// Pending(CPU·메모리·노드 선택·taint·PVC), ConfigMap·Secret 없음, 마운트 실패, probe 실패, init 컨테이너, Evicted.

export type PodRow = { ns?: string; name: string; ready: string; status: string; restarts: string; age: string; node?: string; n: number };
export type Event = { type: string; reason: string; age: string; from: string; message: string; object?: string; n: number };
export type ContainerState = { state: string; reason?: string; message?: string; exitCode?: number; started?: string; finished?: string };
export type Container = {
	name: string;
	init: boolean;
	image?: string;
	state?: ContainerState;
	last?: ContainerState;
	ready?: boolean;
	restarts?: number;
	limits: Record<string, string>;
	requests: Record<string, string>;
	env: Record<string, string>;
	envFrom: string[];
	liveness?: string;
	readiness?: string;
	startup?: string;
	command?: string;
	args?: string;
};
export type Pod = {
	name: string;
	ns?: string;
	node?: string;
	status?: string;
	reason?: string;
	message?: string;
	controlledBy?: string;
	qos?: string;
	nodeSelectors?: string;
	tolerations?: string;
	containers: Container[];
	volumes: { name: string; type: string; ref?: string }[];
	conditions: Record<string, string>;
	events: Event[];
	n: number;
};
export type LogBlock = { pod?: string; container?: string; previous: boolean; lines: string[]; n: number };
export type Finding = { level: 'error' | 'warning' | 'info' | 'success'; title: string; facts: string[]; causes: string[]; checks: { label: string; cmd: string }[]; lines: number[]; link?: { slug: string; label: string } };
export type PodReport = { pod: Pod; findings: Finding[]; headline: string; level: Finding['level'] };
export type Analysis = { rows: PodRow[]; pods: PodReport[]; events: Event[]; logs: LogBlock[]; listFindings: { row: PodRow; text: string; level: Finding['level'] }[] };

const CMD = /^\s*\$\s+(kubectl|k|oc)\s+(.*)$/;

/** 표 머리 줄의 칸 시작 위치로 행 나누기 (마지막 칸은 줄 끝까지) */
function columns(header: string, names: string[]): number[] | null {
	const pos: number[] = [];
	let from = 0;
	for (const n of names) {
		const re = new RegExp(`(^|\\s)${n.replace(/ /g, '\\s')}(\\s|$)`, 'g');
		re.lastIndex = from;
		const m = re.exec(header);
		if (!m) return null;
		const p = m.index + (m[1] ? 1 : 0);
		pos.push(p);
		from = p + n.length;
	}
	return pos;
}
const cut = (l: string, pos: number[], i: number) => l.slice(pos[i], i + 1 < pos.length ? pos[i + 1] : undefined).trim();

export function analyze(text: string): Analysis {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const rows: PodRow[] = [];
	const pods: Pod[] = [];
	const events: Event[] = [];
	const logs: LogBlock[] = [];
	let i = 0;
	let logCtx: { pod?: string; container?: string; previous: boolean } | null = null;
	while (i < lines.length) {
		const l = lines[i];
		const cmd = CMD.exec(l);
		if (cmd) {
			const c = cmd[2];
			if (/^logs\b/.test(c)) {
				const parts = c.split(/\s+/).filter((x) => !x.startsWith('-') && x !== 'logs');
				const nsIdx = c.split(/\s+/).indexOf('-n');
				const toks = c.split(/\s+/);
				const pod = toks.find((t, k) => k > 0 && !t.startsWith('-') && toks[k - 1] !== '-n' && toks[k - 1] !== '--namespace' && toks[k - 1] !== '-c' && toks[k - 1] !== '--container' && toks[k - 1] !== '--tail' && !/^--tail=/.test(t) && t !== 'logs');
				const container = toks[toks.indexOf('-c') + 1] && toks.indexOf('-c') >= 0 ? toks[toks.indexOf('-c') + 1] : /--container[= ](\S+)/.exec(c)?.[1];
				void parts;
				void nsIdx;
				logCtx = { pod: pod?.replace(/^pod\//, ''), container, previous: /--previous|-p\b/.test(c) };
				logs.push({ ...logCtx, lines: [], n: i + 2 });
			} else logCtx = null;
			i++;
			continue;
		}
		// get pods 표
		if (/^(NAMESPACE\s+)?NAME\s+READY\s+STATUS\s+RESTARTS\s+AGE/.test(l)) {
			logCtx = null;
			const hasNs = /^NAMESPACE/.test(l);
			const names = [...(hasNs ? ['NAMESPACE'] : []), 'NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE', ...(/\bNODE\b/.test(l) ? ['IP', 'NODE'] : [])];
			const pos = columns(l, names);
			i++;
			while (i < lines.length && lines[i].trim() && !CMD.test(lines[i])) {
				const r = lines[i];
				if (pos) {
					const g = (k: string) => cut(r, pos, names.indexOf(k));
					rows.push({ ns: hasNs ? g('NAMESPACE') : undefined, name: g('NAME'), ready: g('READY'), status: g('STATUS'), restarts: g('RESTARTS'), age: g('AGE').split(/\s+/)[0], node: names.includes('NODE') ? g('NODE').split(/\s+/)[0] : undefined, n: i + 1 });
				}
				i++;
			}
			continue;
		}
		// get events 표
		if (/^(NAMESPACE\s+)?LAST SEEN\s+TYPE\s+REASON\s+OBJECT\s+MESSAGE/.test(l)) {
			logCtx = null;
			const hasNs = /^NAMESPACE/.test(l);
			const names = [...(hasNs ? ['NAMESPACE'] : []), 'LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'];
			const pos = columns(l, names);
			i++;
			while (i < lines.length && lines[i].trim() && !CMD.test(lines[i])) {
				const r = lines[i];
				if (pos) {
					const off = hasNs ? 1 : 0;
					events.push({ age: cut(r, pos, off), type: cut(r, pos, off + 1), reason: cut(r, pos, off + 2), object: cut(r, pos, off + 3), message: cut(r, pos, off + 4), from: '', n: i + 1 });
				}
				i++;
			}
			continue;
		}
		// describe pod
		if (/^Name:\s+\S/.test(l) && lines.slice(i, i + 6).some((x) => /^Namespace:\s/.test(x))) {
			logCtx = null;
			const start = i;
			let end = i + 1;
			while (end < lines.length && !CMD.test(lines[end]) && !(/^Name:\s+\S/.test(lines[end]) && lines.slice(end, end + 6).some((x) => /^Namespace:\s/.test(x)))) end++;
			pods.push(parseDescribe(lines.slice(start, end), start));
			i = end;
			continue;
		}
		if (logCtx) logs[logs.length - 1].lines.push(l);
		i++;
	}
	for (const b of logs) while (b.lines.length && !b.lines[b.lines.length - 1].trim()) b.lines.pop();
	const reports = pods.map((p) => diagnose(p, logs.filter((b) => !b.pod || b.pod === p.name), events));
	const listFindings = rows.map((r) => ({ row: r, ...quick(r) }));
	return { rows, pods: reports, events, logs, listFindings };
}

function parseDescribe(ls: string[], base: number): Pod {
	const pod: Pod = { name: '', containers: [], volumes: [], conditions: {}, events: [], n: base + 1 };
	const top = (k: string) => {
		const x = ls.find((l) => new RegExp(`^${k}:\\s`).test(l));
		return x?.replace(new RegExp(`^${k}:\\s+`), '').trim();
	};
	pod.name = top('Name') ?? '';
	pod.ns = top('Namespace');
	pod.node = top('Node')?.replace(/\/.*$/, '');
	pod.status = top('Status');
	pod.reason = top('Reason');
	pod.message = top('Message');
	pod.controlledBy = top('Controlled By');
	pod.qos = top('QoS Class');
	pod.nodeSelectors = top('Node-Selectors');
	pod.tolerations = top('Tolerations');
	// 구역 나누기 (들여쓰기 없는 "이름:" 줄)
	const sections: { name: string; from: number; to: number }[] = [];
	ls.forEach((l, k) => {
		if (/^[A-Z][\w -]*:\s*$/.test(l) || /^(Containers|Init Containers|Conditions|Volumes|Events):/.test(l)) sections.push({ name: l.replace(/:.*$/, ''), from: k, to: ls.length });
	});
	sections.forEach((s, k) => (s.to = sections[k + 1]?.from ?? ls.length));
	for (const s of sections) {
		const body = ls.slice(s.from + 1, s.to);
		if (s.name === 'Containers' || s.name === 'Init Containers') pod.containers.push(...parseContainers(body, s.name === 'Init Containers'));
		else if (s.name === 'Conditions') for (const l of body.slice(1)) {
			const m = /^\s+(\w+)\s+(True|False|Unknown)/.exec(l);
			if (m) pod.conditions[m[1]] = m[2];
		}
		else if (s.name === 'Volumes') {
			let cur: { name: string; type: string; ref?: string } | null = null;
			for (const l of body) {
				const n = /^ {2}([\w.-]+):\s*$/.exec(l);
				if (n) pod.volumes.push((cur = { name: n[1], type: '' }));
				else if (cur) {
					const t = /^\s+Type:\s+(\w+)/.exec(l);
					if (t) cur.type = t[1];
					const r = /^\s+(SecretName|Name|ClaimName|ConfigMapName):\s+(\S+)/.exec(l);
					if (r && !cur.ref) cur.ref = r[2];
				}
			}
		} else if (s.name === 'Events') {
			const h = body.find((l) => /^\s+Type\s+Reason\s+Age\s+From\s+Message/.test(l));
			if (!h) continue;
			const pos = columns(h, ['Type', 'Reason', 'Age', 'From', 'Message']);
			if (!pos) continue;
			body.forEach((l, k) => {
				if (l === h || /^\s+-+\s+-+/.test(l) || !l.trim()) return;
				pod.events.push({ type: cut(l, pos, 0), reason: cut(l, pos, 1), age: cut(l, pos, 2), from: cut(l, pos, 3), message: cut(l, pos, 4), n: base + s.from + 2 + k });
			});
		}
	}
	return pod;
}

function parseContainers(body: string[], init: boolean): Container[] {
	const out: Container[] = [];
	let cur: Container | null = null;
	let sub: 'state' | 'last' | 'limits' | 'requests' | 'env' | 'envFrom' | 'command' | 'args' | null = null;
	for (const l of body) {
		const name = /^ {2}([\w.-]+):\s*$/.exec(l);
		if (name) {
			cur = { name: name[1], init, limits: {}, requests: {}, env: {}, envFrom: [] };
			out.push(cur);
			sub = null;
			continue;
		}
		if (!cur) continue;
		const kv = /^ {4}(\w[\w -]*):\s*(.*)$/.exec(l);
		if (kv) {
			const [k, v] = [kv[1].trim(), kv[2].trim()];
			sub = null;
			if (k === 'Image') cur.image = v;
			else if (k === 'State') ((cur.state = { state: v }), (sub = 'state'));
			else if (k === 'Last State') ((cur.last = { state: v }), (sub = 'last'));
			else if (k === 'Ready') cur.ready = v === 'True';
			else if (k === 'Restart Count') cur.restarts = +v;
			else if (k === 'Limits') sub = 'limits';
			else if (k === 'Requests') sub = 'requests';
			else if (k === 'Environment') sub = v && v !== '<none>' ? null : 'env';
			else if (k === 'Environment Variables from') sub = 'envFrom';
			else if (k === 'Liveness') cur.liveness = v;
			else if (k === 'Readiness') cur.readiness = v;
			else if (k === 'Startup') cur.startup = v;
			else if (k === 'Command') sub = 'command';
			else if (k === 'Args') sub = 'args';
			continue;
		}
		const deep = /^ {6,}(\w[\w./ -]*?):\s+(.*)$/.exec(l);
		if (sub === 'state' || sub === 'last') {
			const st = sub === 'state' ? cur.state! : cur.last!;
			if (deep) {
				const [k, v] = [deep[1].trim(), deep[2].trim()];
				if (k === 'Reason') st.reason = v;
				else if (k === 'Message') st.message = v;
				else if (k === 'Exit Code') st.exitCode = +v;
				else if (k === 'Started') st.started = v;
				else if (k === 'Finished') st.finished = v;
			}
		} else if ((sub === 'limits' || sub === 'requests') && deep) cur[sub][deep[1].trim()] = deep[2].trim();
		else if (sub === 'env' && deep) cur.env[deep[1].trim()] = deep[2].trim();
		else if (sub === 'envFrom' && l.trim()) cur.envFrom.push(l.trim());
		else if ((sub === 'command' || sub === 'args') && l.trim()) cur[sub] = (cur[sub] ? cur[sub] + ' ' : '') + l.trim();
	}
	return out;
}

/** 메모리 단위 → MiB */
export function toMiB(v?: string): number | undefined {
	if (!v) return;
	const m = /^([\d.]+)\s*([KMGTP]i?|[kmgtp]|e\d+)?$/.exec(v.trim());
	if (!m) return;
	const n = +m[1];
	const u = m[2] ?? '';
	const f: Record<string, number> = { '': 1 / 1048576, k: 1000 / 1048576, K: 1000 / 1048576, Ki: 1 / 1024, M: 1e6 / 1048576, Mi: 1, G: 1e9 / 1048576, Gi: 1024, T: 1e12 / 1048576, Ti: 1048576 };
	return n * (f[u] ?? 1);
}
/** -Xmx512m, -Xmx2g → MiB */
export function xmxMiB(opts: string): number | undefined {
	const m = /-Xmx(\d+)([kKmMgGtT]?)\b/.exec(opts);
	if (!m) return;
	const n = +m[1];
	const u = m[2].toLowerCase();
	return u === 'g' ? n * 1024 : u === 'm' ? n : u === 'k' ? n / 1024 : u === 't' ? n * 1048576 : n / 1048576;
}

const EXIT: Record<number, string> = {
	0: '정상 종료(0): 할 일을 마치고 끝났습니다',
	1: '오류 종료(1): 애플리케이션이 오류로 끝났습니다',
	2: '종료 코드 2: 잘못된 인자·셸 오류',
	126: '종료 코드 126: 실행 권한이 없습니다',
	127: '종료 코드 127: 명령을 찾지 못했습니다',
	128: '종료 코드 128: 프로세스를 시작하지 못했습니다',
	130: 'SIGINT(130)',
	134: 'SIGABRT(134): JVM 이 비정상 종료 (hs_err 파일 확인)',
	137: 'SIGKILL(137): 강제 종료',
	139: 'SIGSEGV(139): 네이티브 크래시',
	143: 'SIGTERM(143): 종료 요청을 받고 끝났습니다'
};

function quick(r: PodRow): { text: string; level: Finding['level'] } {
	const s = r.status;
	const [ready, total] = r.ready.split('/').map(Number);
	if (/^(Running|Succeeded|Completed)$/.test(s) && ready === total) return { text: s === 'Running' ? '정상' : '끝남', level: 'success' };
	if (s === 'Running') return { text: 'Running 인데 준비 안 됨: readiness probe 실패 또는 시작 중', level: 'warning' };
	if (/CrashLoopBackOff/.test(s)) return { text: `${/^Init:/.test(s) ? 'init 컨테이너가' : '컨테이너가'} 계속 죽고 재시작 중`, level: 'error' };
	if (/ImagePullBackOff|ErrImagePull|InvalidImageName/.test(s)) return { text: '이미지를 받지 못함', level: 'error' };
	if (s === 'Pending') return { text: '노드에 배치되지 못함 (자원·노드 조건·PVC)', level: 'error' };
	if (/CreateContainerConfigError/.test(s)) return { text: 'ConfigMap·Secret 이 없음', level: 'error' };
	if (/ContainerCreating|PodInitializing/.test(s)) return { text: '컨테이너 만드는 중 (오래 걸리면 볼륨 마운트·이미지 받기 문제)', level: 'warning' };
	if (/OOMKilled/.test(s)) return { text: '메모리 한도 초과로 죽음', level: 'error' };
	if (/Error|RunContainerError|StartError/.test(s)) return { text: '컨테이너 시작·실행 오류', level: 'error' };
	if (/Evicted/.test(s)) return { text: '노드 자원이 부족해 쫓겨남', level: 'error' };
	if (/Terminating/.test(s)) return { text: '종료 중 (오래 걸리면 finalizer·terminationGracePeriod)', level: 'warning' };
	if (/^Init:\d+\/\d+$/.test(s)) return { text: 'init 컨테이너 실행 중', level: 'warning' };
	return { text: s, level: 'info' };
}

function diagnose(p: Pod, logs: LogBlock[], extEvents: Event[]): PodReport {
	const f: Finding[] = [];
	const evs = [...p.events, ...extEvents.filter((e) => !e.object || e.object === `pod/${p.name}`)];
	const evLines = (re: RegExp) => evs.filter((e) => re.test(e.reason + ' ' + e.message)).map((e) => e.n);
	const ev = (re: RegExp) => evs.find((e) => re.test(e.reason + ' ' + e.message));
	const ns = p.ns ? ` -n ${p.ns}` : '';
	const logText = logs.map((b) => b.lines.join('\n')).join('\n');
	const logLines = logs.flatMap((b) => b.lines.map((_, k) => b.n + k));
	const logTail = logs.flatMap((b) => b.lines).filter((l) => l.trim()).slice(-4);

	for (const c of p.containers) {
		const who = `${c.init ? 'init 컨테이너' : '컨테이너'} ${c.name}`;
		const st = c.state;
		const last = c.last;
		const term = st?.state === 'Terminated' ? st : last?.state === 'Terminated' ? last : undefined;
		const waiting = st?.state === 'Waiting' ? st.reason : undefined;
		const limit = toMiB(c.limits.memory);
		const opts = Object.entries(c.env).filter(([k]) => /JAVA_TOOL_OPTIONS|JAVA_OPTS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS/.test(k)).map(([, v]) => v).join(' ') + ' ' + (c.args ?? '') + ' ' + (c.command ?? '') + ' ' + (logText.match(/Picked up \w+: (.*)/)?.[1] ?? '');
		const isJava = /java|jdk|jre|temurin|corretto|zulu|openjdk|spring|\.jar/i.test((c.image ?? '') + opts + logText) || /Picked up JAVA_TOOL_OPTIONS|Spring Boot|at [\w.$]+\(\w+\.java:\d+\)/.test(logText);
		// OOMKilled
		if (term?.reason === 'OOMKilled' || /OOMKilled/.test(st?.reason ?? '')) {
			const xmx = xmxMiB(opts);
			const facts = [`${who}: ${term?.reason ?? st?.reason}, 종료 코드 ${term?.exitCode ?? 137}`, ...(c.limits.memory ? [`메모리 limit ${c.limits.memory}${c.requests.memory ? `, request ${c.requests.memory}` : ''}`] : ['메모리 limit 없음 (노드 메모리가 모자라 죽음)']), ...(xmx ? [`JVM 힙 -Xmx ${xmx >= 1024 ? `${(xmx / 1024).toFixed(1)}g` : `${xmx}m`}`] : [])];
			const causes: string[] = [];
			if (isJava && xmx && limit && xmx >= limit * 0.8) causes.push(`힙(-Xmx ${Math.round(xmx)}MiB)이 컨테이너 limit(${Math.round(limit)}MiB)과 같거나 큽니다. JVM 은 힙 말고도 메타스페이스·스레드 스택·코드 캐시·다이렉트 버퍼를 쓰므로 힙은 limit 의 50~75% 로: -Xmx 를 빼고 -XX:MaxRAMPercentage=75 를 쓰세요`);
			else if (isJava) causes.push('JVM 전체 메모리(힙 + 메타스페이스 + 스레드 + 다이렉트 버퍼)가 limit 을 넘었습니다. -XX:MaxRAMPercentage=75 로 힙을 limit 에 맞추고, 그래도 넘으면 limit 을 올리세요 (Spring Boot 앱은 보통 512Mi 이상)');
			else causes.push('프로세스가 limit 보다 많은 메모리를 썼습니다: limit 을 올리거나 메모리 사용을 줄이세요');
			if (/AlwaysPreTouch/.test(opts)) causes.push('-XX:+AlwaysPreTouch 는 시작하자마자 힙 전체를 실제로 잡습니다');
			causes.push('JVM 의 OutOfMemoryError 와는 다릅니다: 커널(cgroup)이 SIGKILL 로 죽여서 JVM 로그·힙 덤프가 남지 않습니다');
			f.push({ level: 'error', title: `${who} 메모리 한도 초과로 죽음 (OOMKilled)`, facts, causes, checks: [{ label: 'JVM 이 본 메모리 한도', cmd: `kubectl exec${ns} ${p.name} -- java -XX:+PrintFlagsFinal -version | grep -E 'MaxHeapSize|MaxRAMPercentage'` }, { label: '노드의 실제 메모리 사용', cmd: `kubectl top pod${ns} ${p.name} --containers` }], lines: [...evLines(/OOM/), p.n], link: isJava ? { slug: 'docker', label: 'Docker 도구의 JVM 메모리 계산' } : undefined });
			continue;
		}
		// 이미지
		if (/ImagePullBackOff|ErrImagePull|InvalidImageName|ErrImageNeverPull/.test(waiting ?? '')) {
			const e = ev(/Failed to pull image|Failed.*pull|InvalidImageName|ErrImageNeverPull/);
			const msg = e?.message ?? '';
			const causes: string[] = [];
			if (/no such host|lookup .* on|server misbehaving/.test(msg)) causes.push(`레지스트리 주소의 이름을 찾지 못했습니다: 이미지 이름의 레지스트리(${(c.image ?? '').split('/')[0]}) 오타, 또는 노드가 사내 레지스트리에 닿지 못함`);
			if (/not found|manifest unknown|NotFound/.test(msg)) causes.push(`이미지나 태그가 없습니다: 태그 오타·아직 푸시 안 함 (${c.image})`);
			if (/unauthorized|authentication required|pull access denied|denied|401|403/.test(msg)) causes.push('레지스트리 인증 실패: 비공개 레지스트리면 imagePullSecrets 가 필요하고, 시크릿이 같은 네임스페이스에 있어야 합니다');
			if (/toomanyrequests|rate limit/i.test(msg)) causes.push('Docker Hub 내려받기 횟수 제한: 로그인한 pull secret 이나 미러 레지스트리를 쓰세요');
			if (/no match for platform|exec format/.test(msg)) causes.push('노드 CPU 와 이미지 플랫폼이 다릅니다 (arm64 노드에 amd64 전용 이미지): docker buildx 로 여러 플랫폼 이미지를 만드세요');
			if (/x509|certificate/.test(msg)) causes.push('레지스트리 인증서를 노드가 믿지 못합니다 (사설 인증서): containerd 설정에 CA 를 넣으세요');
			if (/i\/o timeout|connection refused|context deadline/.test(msg)) causes.push('레지스트리에 연결하지 못했습니다 (방화벽·프록시)');
			if (waiting === 'ErrImageNeverPull') causes.push('imagePullPolicy: Never 인데 노드에 이미지가 없습니다');
			if (!causes.length) causes.push('아래 Failed 이벤트 메시지를 보세요');
			f.push({ level: 'error', title: `${who} 이미지를 받지 못함 (${waiting})`, facts: [`이미지: ${c.image}`, ...(msg ? [msg.replace(/^Failed to pull image "[^"]+": /, '').slice(0, 300)] : [])], causes, checks: [{ label: '같은 이미지를 직접 받아 보기', cmd: `docker pull ${c.image}` }, { label: 'pull secret', cmd: `kubectl get pod${ns} ${p.name} -o jsonpath='{.spec.imagePullSecrets}'` }], lines: evLines(/pull|Pull/) });
			continue;
		}
		if (/CreateContainerConfigError/.test(waiting ?? '')) {
			const msg = st?.message ?? ev(/Failed/)?.message ?? '';
			const what = /(configmap|secret) "([^"]+)" not found/i.exec(msg);
			const key = /couldn't find key (\S+) in (ConfigMap|Secret) ([\w/-]+)/.exec(msg);
			f.push({ level: 'error', title: `${who} 설정을 만들지 못함 (CreateContainerConfigError)`, facts: [msg || '이벤트에 메시지가 없습니다', ...c.envFrom.map((x) => `envFrom: ${x}`)], causes: [what ? `${what[1]} "${what[2]}" 가 ${p.ns ?? '이'} 네임스페이스에 없습니다: 이름 오타·다른 네임스페이스에 만듦·배포 순서` : key ? `${key[2]} ${key[3]} 에 키 ${key[1]} 가 없습니다` : 'ConfigMap·Secret 이나 그 키가 없습니다', '없어도 되는 값이면 optional: true'], checks: [{ label: '있는지 보기', cmd: `kubectl get configmap,secret${ns}` }], lines: evLines(/Failed|not found/) });
			continue;
		}
		if (/ContainerCreating|PodInitializing/.test(waiting ?? '')) {
			const e = ev(/FailedMount|FailedAttachVolume|FailedCreatePodSandBox/);
			if (e) {
				const m = /(secret|configmap) "([^"]+)" not found/i.exec(e.message);
				f.push({ level: 'error', title: `${who} 볼륨을 붙이지 못해 시작 못 함 (${e.reason})`, facts: [e.message.slice(0, 300), ...p.volumes.filter((v) => v.ref).map((v) => `볼륨 ${v.name}: ${v.type} ${v.ref}`)], causes: [m ? `${m[1]} "${m[2]}" 가 없습니다 (TLS 시크릿이면 cert-manager 가 아직 못 만들었는지도)` : e.reason === 'FailedCreatePodSandBox' ? 'CNI(네트워크 플러그인) 문제로 파드 네트워크를 못 만들었습니다' : 'PVC 의 볼륨이 다른 노드에 붙어 있거나(ReadWriteOnce) 스토리지 드라이버 오류입니다'], checks: [], lines: evLines(/FailedMount|FailedAttach|Sandbox/) });
				continue;
			}
		}
		// 시작 오류 (실행 파일 없음 등)
		const startErr = term?.reason === 'StartError' || term?.reason === 'ContainerCannotRun' || /RunContainerError/.test(waiting ?? '');
		if (startErr || term?.exitCode === 127 || term?.exitCode === 126) {
			const msg = term?.message ?? ev(/Failed/)?.message ?? '';
			const exe = /exec: "([^"]+)": (.*?)(?:: unknown)?$/.exec(msg) ?? /exec: "([^"]+)": ([^\n]+)/.exec(msg);
			f.push({ level: 'error', title: `${who} 프로세스를 시작하지 못함 (${term?.reason ?? waiting})`, facts: [...(exe ? [`실행하려던 것: ${exe[1]} — ${exe[2]}`] : []), ...(c.command ? [`command: ${c.command}`] : []), ...(c.args ? [`args: ${c.args}`] : []), ...(term?.exitCode !== undefined ? [EXIT[term.exitCode] ?? `종료 코드 ${term.exitCode}`] : [])], causes: [exe && /no such file/.test(exe[2]) ? `이미지 안에 ${exe[1]} 가 없습니다: 경로 오타, 빌드 단계에서 복사 안 함, 또는 스크립트 첫 줄의 #!/bin/bash 인데 이미지에 bash 가 없음(alpine·distroless)` : exe && /permission denied/.test(exe[2]) ? '실행 권한이 없습니다: Dockerfile 에서 chmod +x' : 'command·args 가 이미지의 ENTRYPOINT·CMD 를 덮어씁니다. 의도한 것인지 보세요'], checks: [{ label: '이미지 안 보기', cmd: `docker run --rm -it --entrypoint sh ${c.image}` }], lines: evLines(/Failed/) });
			continue;
		}
		// CrashLoopBackOff / 종료
		if (/CrashLoopBackOff/.test(waiting ?? '') || (term && term.exitCode !== undefined && (c.restarts ?? 0) > 0)) {
			const code = term?.exitCode;
			const liveKill = ev(/failed liveness probe, will be restarted|Liveness probe failed/);
			const causes: string[] = [];
			const facts = [`${who}: 재시작 ${c.restarts ?? '?'}번, 마지막 종료 ${code !== undefined ? `코드 ${code}` : '?'}${term?.reason ? ` (${term.reason})` : ''}`];
			if (code !== undefined && EXIT[code] && !liveKill) facts.push(EXIT[code]);
			let link: Finding['link'];
			if (liveKill) causes.push('liveness probe 가 실패해 kubelet 이 컨테이너를 죽였습니다 (종료 코드는 앱이 SIGTERM 을 받고 낸 값). 아래 probe 진단을 보세요');
			else if (code === 0) causes.push(`할 일을 마치고 정상 종료하는 프로그램을 ${p.controlledBy?.startsWith('ReplicaSet') ? 'Deployment' : '계속 도는 워크로드'} 로 돌리고 있습니다. 한 번 돌고 끝나는 작업은 Job·CronJob 으로 만드세요`);
			else if (code === 137) causes.push('SIGKILL: OOMKilled 표시가 없으면 liveness 실패·terminationGracePeriod 초과·노드 압박입니다');
			else if (code === 143) causes.push('SIGTERM 을 받고 끝났습니다: liveness 실패·롤링 업데이트·누가 지움');
			if (/APPLICATION FAILED TO START|Application run failed/.test(logText)) {
				const desc = /Description:\s*\n+([\s\S]*?)\n\s*\n/.exec(logText)?.[1]?.trim();
				causes.unshift(`Spring Boot 가 시작에 실패했습니다${desc ? `: ${desc.split('\n')[0].slice(0, 200)}` : ''}. 로그 전체를 시작 로그 분석기에 넣어 보세요`);
				link = { slug: 'spring-startup', label: 'Spring Boot 시작 로그 분석' };
			} else if (/Exception|Error:/.test(logText) && /\tat |^\s+at /m.test(logText)) {
				causes.unshift('로그에 예외가 있습니다: 아래 로그의 마지막 예외가 원인입니다');
				link = { slug: 'stacktrace', label: '스택트레이스 도구' };
			} else if (logTail.length) {
				const errLine = [...logTail].reverse().find((x) => /error|exception|fail|refused|fatal|denied|not found|cannot|unable/i.test(x)) ?? logTail[logTail.length - 1];
				causes.unshift(`로그의 오류: ${errLine.slice(0, 200)}`);
			}
			if (!logs.length) causes.push(`이전 컨테이너의 로그를 보세요: kubectl logs${ns} ${p.name}${c.init || p.containers.length > 1 ? ` -c ${c.name}` : ''} --previous`);
			else if (!logText.trim()) causes.push('로그가 비어 있습니다: 로그를 남기기 전에 죽었습니다 (JVM 옵션 오류·OOMKilled·실행 파일 문제)');
			if (c.init) causes.push('init 컨테이너가 성공해야 본 컨테이너가 시작합니다. 기다리는 대상(DB·다른 서비스)이 있는지, 주소가 맞는지 보세요');
			f.push({ level: 'error', title: `${who}: 계속 죽고 재시작함${waiting ? ` (${waiting})` : ''}`, facts: [...facts, ...(link?.slug === 'spring-startup' ? [] : logTail.slice(-2).map((x) => `로그: ${x.slice(0, 200)}`))], causes, checks: [{ label: '이전(죽은) 컨테이너 로그', cmd: `kubectl logs${ns} ${p.name}${c.init || p.containers.length > 1 ? ` -c ${c.name}` : ''} --previous` }], lines: [...evLines(/BackOff/), ...logLines.slice(-3)], link });
			continue;
		}
	}

	// 스케줄링
	const sched = ev(/FailedScheduling/);
	if (sched) {
		const m = sched.message;
		const causes: string[] = [];
		const facts = [m.slice(0, 400)];
		if (/Insufficient (cpu|memory|ephemeral-storage|nvidia)/.test(m)) {
			const what = [...m.matchAll(/Insufficient ([\w./-]+)/g)].map((x) => x[1].replace(/\.$/, ''));
			const req = p.containers.map((c) => `${c.name}: ${Object.entries(c.requests).map(([k, v]) => `${k} ${v}`).join(', ') || '없음'}`);
			facts.push(`requests — ${req.join(' / ')}`);
			causes.push(`노드에 남은 ${what.join('·')} 가 이 파드의 requests 보다 적습니다: requests 를 줄이거나(실제 사용량은 kubectl top 으로), 노드를 늘리거나(cluster autoscaler), 다른 파드를 줄이세요`);
		}
		if (/didn't match Pod's node affinity\/selector|node\(s\) didn't match node selector/.test(m)) causes.push(`nodeSelector·affinity 에 맞는 노드가 없습니다${p.nodeSelectors && p.nodeSelectors !== '<none>' ? ` (${p.nodeSelectors})` : ''}: 노드 라벨(kubectl get nodes --show-labels)을 확인하세요`);
		if (/untolerated taint|had taint/.test(m)) causes.push('노드에 taint 가 있는데 파드에 그 toleration 이 없습니다 (control-plane·전용 노드)');
		if (/unbound immediate PersistentVolumeClaims|persistentvolumeclaim .* not found|pod has unbound/.test(m)) causes.push('PVC 가 아직 볼륨에 묶이지 않았습니다: StorageClass 이름 오타·기본 StorageClass 없음·용량 부족');
		if (/Too many pods/.test(m)) causes.push('노드의 파드 수 한도(maxPods)에 걸렸습니다');
		if (/didn't have free ports/.test(m)) causes.push('hostPort 가 이미 쓰이고 있습니다');
		if (/node\(s\) had volume node affinity conflict/.test(m)) causes.push('PV 가 다른 가용 영역(zone)에 있어 그 노드에 붙일 수 없습니다');
		if (/didn't match pod anti-affinity|pod affinity rules/.test(m)) causes.push('podAntiAffinity 때문에 놓을 노드가 없습니다 (레플리카 수 > 노드 수)');
		f.push({ level: 'error', title: '노드에 배치되지 못함 (Pending)', facts, causes: causes.length ? causes : ['FailedScheduling 메시지를 보세요'], checks: [{ label: '노드별 남은 자원', cmd: 'kubectl describe nodes | grep -A6 "Allocated resources"' }, { label: 'PVC 상태', cmd: `kubectl get pvc${ns}` }], lines: evLines(/FailedScheduling/) });
	}
	// probe
	const live = ev(/Liveness probe failed/);
	if (live) {
		const c = p.containers.find((x) => x.liveness);
		f.push({ level: 'error', title: 'liveness probe 실패 → kubelet 이 컨테이너를 죽이고 재시작', facts: [live.message.slice(0, 300), ...(c?.liveness ? [`liveness: ${c.liveness}`] : [])], causes: probeCauses(live.message, c?.liveness, 'liveness', logText), checks: [{ label: '파드 안에서 직접 불러 보기', cmd: `kubectl exec${ns} ${p.name} -- wget -qO- http://localhost:${/:(\d+)\//.exec(c?.liveness ?? '')?.[1] ?? '8080'}${/:\d+(\/\S*)/.exec(c?.liveness ?? '')?.[1] ?? '/actuator/health/liveness'}` }], lines: evLines(/Liveness|liveness/) });
	}
	const rd = ev(/Readiness probe failed/);
	if (rd) {
		const c = p.containers.find((x) => x.readiness);
		f.push({ level: c?.ready === false ? 'error' : 'warning', title: 'readiness probe 실패 → 서비스 트래픽을 받지 못함 (READY 0)', facts: [rd.message.slice(0, 300), ...(c?.readiness ? [`readiness: ${c.readiness}`] : [])], causes: probeCauses(rd.message, c?.readiness, 'readiness', logText), checks: [], lines: evLines(/Readiness/) });
	}
	const startupP = ev(/Startup probe failed/);
	if (startupP) f.push({ level: 'error', title: 'startup probe 실패', facts: [startupP.message.slice(0, 300)], causes: ['시작이 failureThreshold × periodSeconds 안에 끝나지 않았습니다: 시작 시간이 긴 앱(Spring Boot)은 이 값을 넉넉히'], checks: [], lines: evLines(/Startup probe/) });
	// Evicted
	if (p.reason === 'Evicted' || /Evicted/.test(p.status ?? '')) f.push({ level: 'error', title: '노드에서 쫓겨남 (Evicted)', facts: [p.message ?? ''], causes: [/ephemeral-storage/.test(p.message ?? '') ? '컨테이너가 노드 디스크(로그·임시 파일·emptyDir)를 많이 썼습니다: ephemeral-storage limit·로그 회전' : '노드 메모리가 모자라 QoS 가 낮은 파드부터 쫓겨났습니다: requests 를 실제 사용량에 맞추세요 (Guaranteed: requests = limits)'], checks: [], lines: [p.n] });

	// 로그만 보이는 것
	if (!f.some((x) => x.link?.slug === 'spring-startup') && /APPLICATION FAILED TO START/.test(logText)) f.push({ level: 'error', title: '로그: Spring Boot 시작 실패', facts: [], causes: ['로그 전체를 시작 로그 분석기에 넣어 보세요'], checks: [], lines: logLines.slice(0, 1), link: { slug: 'spring-startup', label: 'Spring Boot 시작 로그 분석' } });

	const allReady = p.containers.filter((c) => !c.init).every((c) => c.ready);
	if (!f.length) {
		if (p.status === 'Running' && allReady) f.push({ level: 'success', title: '정상 (Running, 모든 컨테이너 준비됨)', facts: p.containers.filter((c) => (c.restarts ?? 0) > 0).map((c) => `${c.name}: 재시작 ${c.restarts}번${c.last?.reason ? ` (지난번 ${c.last.reason}${c.last.exitCode !== undefined ? `, 코드 ${c.last.exitCode}` : ''})` : ''}`), causes: [], checks: [], lines: [] });
		else if (p.status === 'Succeeded') f.push({ level: 'success', title: '끝남 (Succeeded)', facts: [], causes: [], checks: [], lines: [] });
		else f.push({ level: 'warning', title: `상태 ${p.status ?? '?'}: 짚을 만한 이벤트가 없음`, facts: [], causes: ['이벤트는 1시간 뒤 사라집니다. kubectl get events 와 kubectl logs --previous 도 함께 붙여 넣으세요'], checks: [], lines: [] });
	} else {
		const restarted = p.containers.filter((c) => (c.restarts ?? 0) > 0 && c.last?.reason && !f.some((x) => x.title.includes(c.name)));
		for (const c of restarted) f.push({ level: 'info', title: `${c.name}: 재시작 ${c.restarts}번 (지난번 ${c.last!.reason}${c.last!.exitCode !== undefined ? `, 코드 ${c.last!.exitCode}` : ''})`, facts: [], causes: [], checks: [], lines: [] });
	}
	if (p.qos === 'BestEffort') f.push({ level: 'info', title: 'QoS BestEffort: requests·limits 가 없음', facts: [], causes: ['노드 자원이 모자라면 가장 먼저 쫓겨납니다. requests 를 넣으세요'], checks: [], lines: [] });
	const level = f.some((x) => x.level === 'error') ? 'error' : f.some((x) => x.level === 'warning') ? 'warning' : 'success';
	return { pod: p, findings: f, headline: f[0].title, level };
}

function probeCauses(msg: string, probe: string | undefined, kind: 'liveness' | 'readiness', logText: string): string[] {
	const out: string[] = [];
	const port = /:(\d+)\//.exec(probe ?? '')?.[1];
	if (/connection refused/.test(msg)) out.push(`그 포트(${port ?? '?'})에서 아무도 듣고 있지 않습니다: 포트 오타(server.port·management.server.port 를 따로 쓰면 그 포트) 또는 앱이 아직 시작 중`);
	if (/statuscode: 404/.test(msg)) out.push(`경로가 없습니다(404)${/actuator\/health\/(liveness|readiness)/.test(probe ?? msg) ? ': Spring Boot 의 /actuator/health/liveness·readiness 는 쿠버네티스 안에서 자동으로 켜지지만, 밖에서 시험하거나 actuator 가 없으면 management.endpoint.health.probes.enabled=true 와 spring-boot-starter-actuator 가 필요합니다' : ''}`);
	if (/statuscode: 503/.test(msg)) out.push(kind === 'readiness' ? '앱이 아직 준비 안 됨(503): readiness 그룹에 넣은 DB·외부 시스템이 DOWN 인지 /actuator/health 로 보세요' : '503 으로 liveness 를 실패시키면 재시작 고리가 됩니다: liveness 에는 외부 의존성(DB)을 넣지 마세요');
	if (/statuscode: 401|statuscode: 403/.test(msg)) out.push('probe 경로가 인증을 요구합니다: Spring Security 에서 /actuator/health/** 를 permitAll');
	if (/timeout|Client.Timeout|context deadline exceeded/.test(msg)) out.push('응답이 timeoutSeconds(기본 1초) 안에 안 옵니다: GC 멈춤·과부하·느린 헬스 체크(DB 확인)');
	if (kind === 'liveness' && /delay=0s|delay=[1-9]s\b|delay=[12]\ds/.test(probe ?? '') && /Spring Boot|Started \w+ in/.test(logText)) out.push('시작에 오래 걸리는 앱인데 liveness 가 일찍 시작합니다: startupProbe 를 따로 두세요');
	if (kind === 'liveness') out.push('liveness 가 실패하면 컨테이너를 죽입니다. 확실히 멈췄을 때만 실패하게 하고, 시작 지연은 startupProbe 로');
	return out;
}

/** IP·노드 이름·레지스트리 주소·네임스페이스를 예시 값으로 바꾸는 함수 (붙여 넣은 글 전체에서 찾은 값만) */
export function makeMasker(text: string): (s: string) => string {
	const map = new Map<string, string>();
	const n = { host: 0, ip: 0, node: 0, reg: 0, user: 0 };
	const add = (v: string | undefined, kind: keyof typeof n) => {
		if (!v || map.has(v) || /^(localhost|127\.0\.0\.1|0\.0\.0\.0|<none>|docker\.io|ghcr\.io|quay\.io|registry\.k8s\.io|gcr\.io)$/.test(v)) return;
		n[kind]++;
		map.set(v, kind === 'host' ? `host${n.host}.example` : kind === 'ip' ? `192.0.2.${n.ip}` : kind === 'node' ? `worker${n.node}` : kind === 'reg' ? `registry${n.reg}.example` : `user${n.user}`);
	};
	for (const m of text.matchAll(/^Node:\s+([\w.-]+)/gm)) if (m[1] !== '<none>') add(m[1], 'node');
	for (const m of text.matchAll(/assigned [\w-]+\/[\w.-]+ to ([\w.-]+)/g)) add(m[1], 'node');
	for (const m of text.matchAll(/(?:Image|image)[:\s]+"?([a-z0-9][\w-]*(?:\.[\w-]+)+(?::\d+)?)\//g)) add(m[1], 'reg');
	for (const m of text.matchAll(/https?:\/\/([a-z0-9][\w-]*(?:\.[\w-]+)+)/gi)) if (/[a-z]/i.test(m[1]) && !/kubernetes\.io|docker\.com|example\.(com|org)$/.test(m[1])) add(m[1], 'host');
	for (const m of text.matchAll(/\/(?:home|Users)\/([^/\s'"\]]+)/g)) add(m[1], 'user');
	for (const m of text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)) add(m[0], 'ip');
	const keys = [...map.keys()].sort((a, b) => b.length - a.length);
	if (!keys.length) return (s) => s;
	const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const re = new RegExp(keys.map((k) => `(?<![\\w.-])${esc(k)}(?![\\w-]|\\.[\\w])`).join('|'), 'g');
	return (s) => s.replace(re, (x) => map.get(x) ?? x);
}
