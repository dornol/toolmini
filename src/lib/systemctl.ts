/**
 * systemctl status 읽기 (/server-tools 서비스 상태 탭): 서비스가 왜 멈췄나·왜 안 뜨나.
 * 정답: tests/fixtures/systemctl/make.sh 가 systemd 를 PID 1 로 띄운 컨테이너(debian 12·13, ubuntu 24.04, rocky 9: systemd 252~257)에서
 * 서비스 상태 열네 가지를 만들어 찍은 systemctl status 와, 같은 순간의 systemctl show (ActiveState·SubState·Result·ExecMainStatus …)
 *  - 머리: 「● ok.service - 설명」 (● 돎·○ 멈춤·× 실패·↻ 다시 읽는 중, 색 없는 단말에서는 *)
 *  - 「Loaded: loaded (/etc/…/x.service; enabled; preset: enabled)」 (예전 판은 「vendor preset:」), 「Active: failed (Result: exit-code) since …」
 *  - 「Main PID: 87 (code=exited, status=3)」 「(code=exited, status=203/EXEC)」 「(code=killed, signal=TERM)」, 돌고 있으면 「Main PID: 105 (sleep)」
 *  - 빈 줄 뒤는 저널 (「Dec 25 08:42:15 host systemd[1]: …」)
 *  - 없는 유닛: 「Unit nope.service could not be found.」, 유닛 파일을 고치고 daemon-reload 를 안 했으면 맨 앞에 「Warning: The unit file … changed on disk」
 */
import type { Hint } from './gclog';

export type Unit = {
	name: string;
	desc: string;
	/** loaded · not-found · masked · bad-setting · error */
	load: string | null;
	path: string | null;
	/** enabled · disabled · static · masked · indirect … (UnitFileState) */
	fileState: string | null;
	preset: string | null;
	/** active · inactive · failed · activating · deactivating · reloading */
	active: string | null;
	sub: string | null;
	result: string | null;
	since: string | null;
	mainPid: number | null;
	/** 돌고 있으면 프로그램 이름, 끝났으면 null */
	running: string | null;
	exit: { code: 'exited' | 'killed' | 'dumped'; status: number | null; signal: string | null; name: string | null } | null;
	tasks: number | null;
	memory: string | null;
	changedOnDisk: boolean;
	journal: string[];
};
export type Status = { units: Unit[]; notFound: string[] };

const HEAD = /^(?:([●○×↻*])\s*)?([\w@:.\\-]+\.(?:service|socket|timer|mount|target|path|scope|slice|automount|swap|device)) - (.*)$/;
const NOT_FOUND = /^Unit ([\w@:.\\-]+) could not be found\.$/;
const CHANGED = /^Warning: The unit file, source configuration file or drop-ins of ([\w@:.\\-]+) changed on disk\./;

export function isSystemctlStatus(text: string): boolean {
	const t = text.slice(0, 20000);
	return (/^\s*Loaded: (?:loaded|not-found|masked|bad-setting|error)\b/m.test(t) && /^\s*Active: (?:active|inactive|failed|activating|deactivating|reloading)\b/m.test(t)) || /^Unit [\w@:.\\-]+ could not be found\.$/m.test(t);
}

export function parseSystemctl(text: string): Status {
	const units: Unit[] = [];
	const notFound: string[] = [];
	let cur: Unit | null = null;
	let body = true;
	const changed = new Set<string>();
	for (const raw of text.split(/\r?\n/)) {
		const l = raw.replace(/\s+$/, '');
		if (l.length > 4000) continue;
		const ch = CHANGED.exec(l);
		if (ch) {
			changed.add(ch[1]);
			continue;
		}
		const nf = NOT_FOUND.exec(l);
		if (nf) {
			notFound.push(nf[1]);
			cur = null;
			continue;
		}
		const h = HEAD.exec(l);
		if (h) {
			cur = { name: h[2], desc: h[3], load: null, path: null, fileState: null, preset: null, active: null, sub: null, result: null, since: null, mainPid: null, running: null, exit: null, tasks: null, memory: null, changedOnDisk: changed.has(h[2]), journal: [] };
			units.push(cur);
			body = true;
			continue;
		}
		if (!cur) continue;
		if (body && l === '') {
			body = false;
			continue;
		}
		if (!body) {
			cur.journal.push(l);
			continue;
		}
		const kv = /^\s*([A-Z][\w ]*?): (.*)$/.exec(l);
		if (!kv) continue;
		const [, k, v] = kv;
		if (k === 'Loaded') {
			const m = /^(\S+)(?: \(([^;)]*)(?:; ([\w-]+))?(?:; (?:vendor )?preset: ([\w-]+))?\))?/.exec(v)!;
			cur.load = m[1];
			cur.path = m[2] || null;
			cur.fileState = m[3] ?? null;
			cur.preset = m[4] ?? null;
		} else if (k === 'Active') {
			// 「failed (Result: exit-code) since …」 처럼 SubState 괄호가 없으면 SubState 는 ActiveState 와 같다 (systemctl show 로 확인)
			const m = /^(\S+)(?: \((?!Result: )([^)]+)\))?(?: \(Result: ([\w-]+)\))?(?: since (.+?);)?/.exec(v);
			if (m) {
				cur.active = m[1];
				cur.sub = m[2] ?? m[1];
				cur.result = m[3] ?? null;
				cur.since = m[4] ?? null;
			}
		} else if (k === 'Main PID') {
			const m = /^(\d+) \((.*)\)$/.exec(v);
			if (m) {
				cur.mainPid = +m[1];
				const ex = /^code=(exited|killed|dumped), (?:status=(\d+)(?:\/(\w+))?|signal=(\w+))$/.exec(m[2]);
				if (ex) cur.exit = { code: ex[1] as 'exited', status: ex[2] ? +ex[2] : null, name: ex[3] ?? null, signal: ex[4] ?? null };
				else cur.running = m[2];
			}
		} else if (k === 'Tasks') cur.tasks = parseInt(v, 10);
		else if (k === 'Memory') cur.memory = v;
	}
	for (const u of units) while (u.journal.length && u.journal[u.journal.length - 1] === '') u.journal.pop();
	return { units, notFound };
}

// systemd 가 프로그램을 띄우기 전에 실패한 단계 (status 200~245, systemd.exec(5) 「PROCESS EXIT CODES」): 흔한 것만 풀이
const STEP: Record<number, [string, string]> = {
	200: ['CHDIR', 'WorkingDirectory= 의 폴더가 없거나 그 사용자가 들어갈 수 없습니다.'],
	203: ['EXEC', 'ExecStart= 의 실행 파일이 없거나 실행 권한이 없습니다. 절대 경로인지, chmod +x 인지, #! 줄의 인터프리터가 있는지 보세요.'],
	209: ['STDOUT', 'StandardOutput= 의 파일·소켓을 열지 못했습니다.'],
	216: ['GROUP', 'Group= 의 그룹이 없습니다.'],
	217: ['USER', 'User= 의 사용자가 없습니다. id <사용자> 로 확인하고 useradd 로 만들거나 이름을 고치세요.'],
	226: ['NAMESPACE', 'ProtectSystem=·ReadWritePaths=·PrivateTmp= 같은 격리 설정의 경로가 없습니다.'],
	233: ['RUNTIME_DIRECTORY', 'RuntimeDirectory= 를 만들지 못했습니다.'],
	238: ['STATE_DIRECTORY', 'StateDirectory= 를 만들지 못했습니다.'],
	240: ['LOGS_DIRECTORY', 'LogsDirectory= 를 만들지 못했습니다.']
};

const exitText = (u: Unit) => (u.exit ? (u.exit.signal ? `signal=${u.exit.signal}` : `status=${u.exit.status}${u.exit.name ? `/${u.exit.name}` : ''}`) : '');

/** 저널에서 systemd 가 아닌 줄 (프로그램이 찍은 것: 「sh[132]: fatal: …」) */
export function appLines(u: Unit): string[] {
	return u.journal.filter((l) => / \S+\[\d+\]: /.test(l) && !/ systemd\[\d+\]: /.test(l) && !/ \([^)]+\)\[\d+\]: /.test(l));
}

export function systemctlHints(s: Status): Hint[] {
	const out: Hint[] = [];
	for (const n of s.notFound) out.push({ level: 'error', title: `${n}: 그런 유닛이 없습니다`, body: `이름이 맞는지 systemctl list-unit-files '*${n.replace(/\.service$/, '')}*' 로 찾아보세요. 유닛 파일을 방금 만들었다면 sudo systemctl daemon-reload 가 먼저입니다.` });
	for (const u of s.units) {
		const n = u.name;
		const journal = u.journal.join('\n');
		if (u.changedOnDisk) out.push({ level: 'warning', title: `${n}: 유닛 파일을 고친 뒤 daemon-reload 를 안 했습니다`, body: '지금 돌고 있는 것은 고치기 전 설정입니다. sudo systemctl daemon-reload 뒤 restart 하세요.' });
		if (u.load === 'masked') out.push({ level: 'error', title: `${n}: masked 라 시작할 수 없습니다`, body: `sudo systemctl unmask ${n}` });
		if (u.load === 'bad-setting' || u.load === 'error') out.push({ level: 'error', title: `${n}: 유닛 파일을 읽지 못했습니다 (${u.load})`, body: `systemd-analyze verify ${u.path ?? n} 로 어느 줄인지 보세요.` });
		const limit = /Start request repeated too quickly/.test(journal) || u.result === 'start-limit-hit';
		if (u.result === 'oom-kill')
			out.push({ level: 'error', title: `${n}: 메모리 한도(MemoryMax=)를 넘어 OOM killer 가 죽였습니다`, body: `systemctl show ${n} -p MemoryMax 로 한도를 보고 올리거나, 프로그램의 메모리를 줄이세요 (Java 면 -Xmx 를 한도보다 작게). 커널 로그(dmesg -T)의 「Killed process」 블록은 OOM 탭에 붙여 넣으면 풀어 봅니다.` });
		else if (u.result === 'timeout')
			out.push({ level: 'error', title: `${n}: 시작(또는 멈춤)이 제한 시간 안에 끝나지 않았습니다`, body: `Type=notify 인데 프로그램이 sd_notify(READY=1) 를 보내지 않거나, Type=forking 인데 PIDFile 이 안 생기면 이렇게 됩니다. Spring Boot 처럼 그냥 도는 프로그램은 Type=simple(기본) 이 맞습니다. 정말 오래 걸리면 TimeoutStartSec= 를 늘리세요.` });
		else if (u.exit?.code === 'exited' && u.exit.status === 143)
			out.push({ level: 'warning', title: `${n}: 멈출 때 종료 코드 143 (SIGTERM) 이라 실패로 보입니다`, body: 'JVM 은 SIGTERM 을 받으면 143 으로 끝납니다. 정상 종료라면 [Service] 에 SuccessExitStatus=143 을 넣으세요 (Spring Boot 의 systemd 예시와 같음).' });
		else if (u.exit?.code === 'exited' && u.exit.status != null && STEP[u.exit.status])
			out.push({ level: 'error', title: `${n}: 프로그램을 띄우기 전 ${STEP[u.exit.status][0]} 단계에서 실패했습니다 (status=${u.exit.status})`, body: STEP[u.exit.status][1] });
		else if (u.exit?.code === 'exited' && u.exit.status != null && u.exit.status >= 200 && u.exit.status <= 245)
			out.push({ level: 'error', title: `${n}: 프로그램을 띄우기 전 ${u.exit.name ?? ''} 단계에서 실패했습니다 (status=${u.exit.status})`, body: '저널의 「Failed at step …」 줄이 이유입니다.' });
		else if (u.active === 'failed' && u.exit?.code === 'killed' && u.exit.signal === 'KILL')
			out.push({ level: 'error', title: `${n}: SIGKILL 로 죽었습니다`, body: '누가 kill -9 를 했거나 서비스 밖에서 OOM killer 가 죽였습니다. dmesg -T | grep -i "killed process" 로 OOM 인지 보세요.' });
		else if (u.active === 'failed' && u.exit?.code === 'dumped')
			out.push({ level: 'error', title: `${n}: 코어 덤프를 남기고 죽었습니다 (${exitText(u)})`, body: 'coredumpctl list 로 덤프를 찾고 coredumpctl info 로 어디서 죽었는지 보세요.' });
		else if (u.active === 'failed' && u.exit)
			out.push({ level: 'error', title: `${n}: 프로그램이 ${exitText(u)} 로 끝나 실패했습니다`, body: appLines(u).length ? `프로그램이 남긴 마지막 줄: ${appLines(u).slice(-1)[0].replace(/^.*?\S+\[\d+\]: /, '')}` : `프로그램이 남긴 줄은 sudo journalctl -u ${n} -n 100 --no-pager 로 보세요 (여기 저널은 마지막 몇 줄뿐).` });
		else if (u.active === 'failed') out.push({ level: 'error', title: `${n}: 실패 (${u.result ?? u.sub})`, body: `sudo journalctl -u ${n} -n 100 --no-pager` });
		if (limit) out.push({ level: 'warning', title: `${n}: 너무 자주 다시 시작해 systemd 가 멈췄습니다 (start limit)`, body: `Restart= 로 몇 초 안에 여러 번 다시 띄우다 막힌 것입니다 (기본 10초에 5번). 원인을 고친 뒤 sudo systemctl reset-failed ${n} 를 해야 다시 시작됩니다.` });
		if (u.active === 'activating' && u.sub === 'auto-restart') out.push({ level: 'warning', title: `${n}: 죽어서 다시 시작을 기다리는 중입니다 (${u.result ?? ''} ${exitText(u)})`.replace(/ \)/, ')'), body: `Restart= 때문에 되살아나지만 곧 또 죽습니다. sudo journalctl -u ${n} -n 100 --no-pager 로 죽는 이유를 보세요.` });
		if (u.active === 'inactive' && u.load === 'loaded') out.push({ level: 'info', title: `${n}: 멈춰 있습니다 (inactive)`, body: `sudo systemctl start ${n}` });
		if (u.fileState === 'disabled') out.push({ level: 'info', title: `${n}: enable 하지 않아 부팅 때 저절로 뜨지 않습니다`, body: `sudo systemctl enable ${n}` });
	}
	return out;
}
