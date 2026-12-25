/**
 * docker ps -a · docker inspect 읽기 (/docker 컨테이너 상태 탭): 컨테이너가 왜 죽었나·왜 다시 시작하나.
 * 정답: tests/fixtures/dockerps/make.sh 가 종료 이유를 정해 만든 컨테이너 열네 개 (0·1·126·127·OOM 137·kill 137·stop 시간 초과 137·143·139·재시작 반복·unhealthy·
 * 없는 진입점·만들기만 함) 의 docker ps -a (기본 표·--format table·--format json) 와 docker inspect
 *  - ps 의 STATUS: 「Up 8 seconds (unhealthy)」 「Exited (137) 3 seconds ago」 「Restarting (3) 2 seconds ago」 「Created」 「Dead」 「Up 3 minutes (Paused)」
 *  - ps 로는 137 이 OOM 인지 모른다: docker inspect 의 State.OOMKilled 가 답
 *  - 없는 진입점은 Exited 가 아니라 Created 에 ExitCode 127, State.Error 에 runc 의 이유
 */
import type { Hint } from './gclog';

export type Container = {
	name: string;
	image: string | null;
	/** running · exited · restarting · created · paused · dead · removing */
	state: string;
	exitCode: number | null;
	/** inspect 에만 */
	oomKilled: boolean | null;
	health: string | null;
	healthLog: string | null;
	restartCount: number | null;
	restartPolicy: string | null;
	memory: number | null;
	error: string | null;
	status: string | null;
};
export type PsInput = { from: 'inspect' | 'ps' | 'ps-json'; containers: Container[] };

const blank = (name: string): Container => ({ name, image: null, state: 'unknown', exitCode: null, oomKilled: null, health: null, healthLog: null, restartCount: null, restartPolicy: null, memory: null, error: null, status: null });

/** ps 의 STATUS 칸 → 상태·종료 코드·health */
export function readStatus(s: string): Pick<Container, 'state' | 'exitCode' | 'health'> {
	const t = s.trim();
	let m;
	if ((m = /^Exited \((-?\d+)\)/.exec(t))) return { state: 'exited', exitCode: +m[1], health: null };
	if ((m = /^Restarting \((-?\d+)\)/.exec(t))) return { state: 'restarting', exitCode: +m[1], health: null };
	if (/^Up\b/.test(t)) {
		const h = /\((healthy|unhealthy|health: starting)\)/.exec(t)?.[1] ?? null;
		return { state: /\(Paused\)/.test(t) ? 'paused' : 'running', exitCode: null, health: h === 'health: starting' ? 'starting' : h };
	}
	if (/^Created\b/.test(t)) return { state: 'created', exitCode: null, health: null };
	if (/^Dead\b/.test(t)) return { state: 'dead', exitCode: null, health: null };
	if (/^Removal In Progress/.test(t)) return { state: 'removing', exitCode: null, health: null };
	return { state: 'unknown', exitCode: null, health: null };
}

function fromInspect(o: Record<string, any>): Container | null {
	const s = o?.State;
	if (!s || typeof s !== 'object' || typeof s.Status !== 'string') return null;
	const c = blank(String(o.Name ?? o.Id ?? '').replace(/^\//, ''));
	c.image = o.Config?.Image ?? null;
	c.state = s.Status;
	c.exitCode = typeof s.ExitCode === 'number' ? s.ExitCode : null;
	c.oomKilled = typeof s.OOMKilled === 'boolean' ? s.OOMKilled : null;
	c.error = s.Error || null;
	c.health = s.Health?.Status ?? null;
	const log = s.Health?.Log;
	if (Array.isArray(log) && log.length) {
		const last = log[log.length - 1];
		c.healthLog = `${last.ExitCode != null ? `exit ${last.ExitCode}` : ''}${last.Output?.trim() ? `: ${String(last.Output).trim().slice(0, 300)}` : ''}`;
	}
	c.restartCount = typeof o.RestartCount === 'number' ? o.RestartCount : null;
	c.restartPolicy = o.HostConfig?.RestartPolicy?.Name || null;
	c.memory = typeof o.HostConfig?.Memory === 'number' ? o.HostConfig.Memory : null;
	return c;
}

export function isDockerPs(text: string): boolean {
	const t = text.trimStart().slice(0, 20000);
	if (/^\[?\s*\{/.test(t)) return /"State"\s*:\s*\{\s*"Status"/.test(t) || (/"Names"\s*:/.test(t) && /"Status"\s*:\s*"(?:Up|Exited|Created|Restarting)/.test(t));
	return /^CONTAINER ID\s+IMAGE\s+COMMAND\s+CREATED\s+STATUS/m.test(t) || (/^NAMES\s+STATUS\s*$/m.test(t) && /\s(?:Up \d|Exited \(\d+\)|Created|Restarting \()/.test(t));
}

export function parseDockerPs(text: string): PsInput {
	const t = text.trim();
	if (/^[[{]/.test(t)) {
		// docker inspect: 배열 하나 (여러 번 찍어 이어 붙인 「][」 도), docker ps --format json: 한 줄에 하나
		try {
			const arr = JSON.parse(`[${t.replace(/\]\s*\[/g, ',').replace(/^\[|\]$/g, '')}]`);
			const cs = arr.map(fromInspect).filter(Boolean) as Container[];
			if (cs.length) return { from: 'inspect', containers: cs };
		} catch {
			/* 아래 줄마다 */
		}
		const cs: Container[] = [];
		for (const line of t.split(/\r?\n/)) {
			try {
				const o = JSON.parse(line);
				if (typeof o?.Status !== 'string') continue;
				const c = blank(String(o.Names ?? o.ID ?? ''));
				Object.assign(c, readStatus(o.Status));
				c.image = o.Image ?? null;
				c.status = o.Status;
				cs.push(c);
			} catch {
				/* 다른 줄 */
			}
		}
		return { from: 'ps-json', containers: cs };
	}
	const lines = t.split(/\r?\n/);
	const hi = lines.findIndex((l) => /^(?:CONTAINER ID\s+.*\bSTATUS\b|NAMES\s+STATUS\s*$)/.test(l));
	if (hi < 0) return { from: 'ps', containers: [] };
	const head = lines[hi];
	// 칸 시작 위치 (머리의 이름이 칸의 왼쪽 끝): 「CONTAINER ID」 처럼 칸 이름에 빈칸 하나가 있다
	const cols = [...head.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ name: m[0], at: m.index! }));
	const cut = (l: string, name: string) => {
		const i = cols.findIndex((c) => c.name === name);
		if (i < 0) return null;
		return l.slice(cols[i].at, i + 1 < cols.length ? cols[i + 1].at : undefined).trim();
	};
	const cs: Container[] = [];
	for (const l of lines.slice(hi + 1)) {
		if (!l.trim() || l.length > 4000) continue;
		const status = cut(l, 'STATUS') ?? '';
		const c = blank(cut(l, 'NAMES') ?? '');
		Object.assign(c, readStatus(status));
		c.image = cut(l, 'IMAGE');
		c.status = status;
		cs.push(c);
	}
	return { from: 'ps', containers: cs };
}

const SIG: Record<number, string> = { 1: 'SIGHUP', 2: 'SIGINT', 3: 'SIGQUIT', 4: 'SIGILL', 6: 'SIGABRT', 7: 'SIGBUS', 8: 'SIGFPE', 9: 'SIGKILL', 11: 'SIGSEGV', 13: 'SIGPIPE', 15: 'SIGTERM' };
const mib = (b: number) => `${Math.round(b / 2 ** 20)} MiB`;

export function psHints(p: PsInput): Hint[] {
	const out: Hint[] = [];
	const logs = (c: Container) => `docker logs --tail 100 ${c.name}`;
	for (const c of p.containers) {
		const n = c.name;
		const code = c.exitCode;
		if (c.state === 'restarting' || (c.restartCount ?? 0) >= 3) {
			out.push({ level: 'error', title: `${n}: 죽고 다시 시작하기를 되풀이합니다${code != null ? ` (마지막 종료 코드 ${code})` : ''}${c.restartCount ? `, ${c.restartCount}번째` : ''}`, body: `--restart 정책이 되살리지만 곧 또 죽습니다. ${logs(c)} 로 죽는 이유를 보세요. 로그가 비면 docker inspect ${n} 의 State.Error 를 봅니다.` });
			continue;
		}
		if (c.state === 'running' || c.state === 'paused') {
			if (c.health === 'unhealthy') out.push({ level: 'warning', title: `${n}: 돌고 있지만 HEALTHCHECK 가 실패합니다 (unhealthy)`, body: `${c.healthLog ? `마지막 검사: ${c.healthLog}. ` : ''}docker inspect --format '{{json .State.Health}}' ${n} 로 검사 기록을 보세요. compose 의 depends_on: condition: service_healthy 는 이 컨테이너를 기다리다 멈춥니다.` });
			if (c.state === 'paused') out.push({ level: 'info', title: `${n}: 일시 정지 (docker pause)`, body: `docker unpause ${n}` });
			continue;
		}
		if (c.state === 'created') {
			if (c.error || (code != null && code !== 0)) out.push({ level: 'error', title: `${n}: 시작하지 못했습니다 (Created${code ? `, 종료 코드 ${code}` : ''})`, body: c.error ? `${/exec: "[^"]+": stat [^:]+: no such file or directory/.test(c.error) ? '진입점(ENTRYPOINT·CMD)의 실행 파일이 이미지에 없습니다. ' : ''}${/permission denied/.test(c.error) ? '진입점에 실행 권한이 없습니다 (chmod +x). ' : ''}docker 의 이유: ${c.error.slice(0, 400)}` : `docker inspect ${n} 의 State.Error 에 이유가 있습니다.` });
			else out.push({ level: 'info', title: `${n}: 만들기만 하고 시작하지 않았습니다 (Created)`, body: `docker start ${n}. ps 로 Created 인데 시작했다면 docker inspect ${n} 의 State.Error 를 보세요 (진입점이 없으면 이렇게 남습니다).` });
			continue;
		}
		if (c.state === 'dead') {
			out.push({ level: 'error', title: `${n}: Dead (지우다 실패)`, body: '데몬이 컨테이너를 지우거나 멈추다 실패했습니다 (주로 볼륨·파일 잠금). docker rm -f 를 다시 해 보고 데몬 로그를 보세요.' });
			continue;
		}
		if (c.state !== 'exited' || code == null) continue;
		if (code === 0) continue;
		if (code === 137) {
			if (c.oomKilled) out.push({ level: 'error', title: `${n}: 메모리 한도${c.memory ? `(${mib(c.memory)})` : ''}를 넘어 OOM killer 가 죽였습니다 (137, OOMKilled)`, body: `한도(--memory·mem_limit·resources.limits.memory)를 올리거나 메모리를 줄이세요. Java 면 -Xmx 를 한도보다 작게(대략 75%), 또는 -XX:MaxRAMPercentage=75. 커널 로그(dmesg -T)는 /server-tools 의 OOM 탭에 붙여 넣으면 풀어 봅니다.` });
			else if (c.oomKilled === false) out.push({ level: 'warning', title: `${n}: SIGKILL 로 죽었습니다 (137) — OOM 은 아님`, body: `docker kill 이거나, docker stop 이 SIGTERM 뒤 기다리는 시간(기본 10초) 안에 끝나지 않아 SIGKILL 을 맞은 것입니다. PID 1 이 SIGTERM 을 처리하지 않으면(셸 스크립트가 exec 없이 java 를 띄우거나, sleep 같은 프로그램) 늘 이렇게 됩니다: ENTRYPOINT 에서 exec java …, 또는 docker run --init.` });
			else out.push({ level: 'warning', title: `${n}: SIGKILL 로 죽었습니다 (137)`, body: `OOM 인지는 ps 로는 알 수 없습니다: docker inspect -f '{{.State.OOMKilled}}' ${n} 가 true 면 메모리 한도, false 면 docker kill·docker stop 시간 초과입니다. inspect 출력을 붙여 넣어도 됩니다.` });
		} else if (code === 143) out.push({ level: 'info', title: `${n}: SIGTERM 으로 끝났습니다 (143)`, body: 'docker stop·compose down 의 정상 종료입니다 (JVM 은 SIGTERM 에 143 으로 끝남). 직접 멈추지 않았다면 누가 멈췄는지 docker events 로 보세요.' });
		else if (code === 126) out.push({ level: 'error', title: `${n}: 명령을 실행할 수 없습니다 (126)`, body: '파일은 있지만 실행 권한이 없거나 실행 파일이 아닙니다. Dockerfile 에서 RUN chmod +x 를 하고, 스크립트면 #! 줄과 줄 끝(CRLF 가 아닌지)을 보세요.' });
		else if (code === 127) out.push({ level: 'error', title: `${n}: 명령을 찾지 못했습니다 (127)`, body: `CMD·ENTRYPOINT 의 명령이 이미지의 PATH 에 없습니다 (alpine 에 bash 가 없는 것처럼). ${logs(c)} 에 「not found」 줄이 있습니다.` });
		else if (code === 125) out.push({ level: 'error', title: `${n}: docker run 자체가 실패했습니다 (125)`, body: '컨테이너가 아니라 docker 쪽 오류입니다 (잘못된 옵션·포트 충돌·이름 중복). docker run 의 오류 메시지를 보세요.' });
		else if (code > 128 && code < 160) {
			const s = SIG[code - 128] ?? `시그널 ${code - 128}`;
			out.push({ level: 'error', title: `${n}: ${s} 로 죽었습니다 (${code} = 128 + ${code - 128})`, body: code === 139 ? '메모리 접근 오류(segfault)입니다. 네이티브 라이브러리·JNI·이미지의 libc(alpine 의 musl 과 glibc 용 바이너리)가 맞지 않는지 보세요.' : code === 134 ? 'abort() 입니다. Java 면 hs_err_pid*.log 가 남았는지 보세요.' : `${logs(c)}` });
		} else out.push({ level: 'error', title: `${n}: 프로그램이 종료 코드 ${code} 로 끝났습니다`, body: `컨테이너 안의 프로그램이 스스로 실패로 끝난 것입니다. ${logs(c)} 의 마지막 줄에 이유가 있습니다.` });
	}
	return out;
}
