import { it } from 'vitest';
// /docker 의 컨테이너 상태 읽기 (dockerps.ts). 정답: tests/fixtures/dockerps/make.sh 가 종료 이유를 정해 만든 컨테이너 열네 개의
// docker ps -a (기본 표·--format table·--format json)·docker inspect 와, inspect 로 다시 확인한 answers.txt (상태·종료 코드·OOMKilled·재시작 수·health)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isDockerPs, parseDockerPs, psHints, readStatus } from '../../src/lib/dockerps.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/dockerps/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const answers = read('answers.txt').trim().split('\n').map((l) => l.split(' ')).map(([name, state, code, oom, restarts, health]) => ({ name, state, code: +code, oom: oom === 'true', restarts: +restarts, health: health ?? null }));
const by = (cs) => Object.fromEntries(cs.map((c) => [c.name, c]));
const titles = (t) => psHints(parseDockerPs(t)).map((h) => `${h.level} ${h.title}`);

it('fixture: 열네 컨테이너가 만든 대로 (inspect 로 다시 확인한 답)', () => {
	assert.equal(answers.length, 14);
	const a = by(answers);
	assert.deepEqual(['exit0', 'exit1', 'perm126', 'cmd127', 'oom137', 'kill137', 'stop137', 'term143', 'segv139', 'restarting'].map((n) => a[`tm-${n}`].code), [0, 1, 126, 127, 137, 137, 137, 143, 139, 3]);
	assert.deepEqual(answers.filter((x) => x.oom).map((x) => x.name), ['tm-oom137']);
	assert.equal(a['tm-unhealthy'].health, 'unhealthy');
	assert.ok(a['tm-restarting'].restarts >= 2);
	assert.deepEqual([a['tm-badentry'].state, a['tm-badentry'].code, a['tm-created'].state, a['tm-created'].code], ['created', 127, 'created', 0]);
});

it('docker inspect: 상태·종료 코드·OOMKilled·재시작 수·health·한도·State.Error 가 답과 같다', () => {
	const p = parseDockerPs(read('inspect.json'));
	assert.equal(p.from, 'inspect');
	const c = by(p.containers);
	assert.deepEqual(Object.keys(c).sort(), answers.map((x) => x.name).sort());
	for (const x of answers) {
		const y = c[x.name];
		assert.deepEqual([y.state, y.exitCode, y.oomKilled, y.restartCount, y.health], [x.state, x.code, x.oom, x.restarts, x.health], x.name);
	}
	assert.equal(c['tm-oom137'].memory, 16 * 2 ** 20);
	assert.equal(c['tm-restarting'].restartPolicy, 'always');
	assert.match(c['tm-badentry'].error, /exec: "\/opt\/app\/missing-binary": stat \/opt\/app\/missing-binary: no such file or directory/);
	assert.equal(c['tm-unhealthy'].healthLog, 'exit 1');
	assert.deepEqual(parseDockerPs(read('inspect-oom.json')).containers.map((x) => [x.name, x.oomKilled]), [['tm-oom137', true]]);
	// on-failure 로 몇 번 되살리다 Exited 로 끝난 것 (재시작 3번 이상) 도 되풀이로, 진입점 권한 없음
	const j = JSON.parse(read('inspect.json'));
	const exit1 = j.find((x) => x.Name === '/tm-exit1');
	const retried = titles(JSON.stringify([{ ...exit1, RestartCount: 5 }]));
	assert.deepEqual(retried, ['error tm-exit1: 죽고 다시 시작하기를 되풀이합니다 (마지막 종료 코드 1), 5번째']);
	assert.deepEqual(titles(JSON.stringify([{ ...exit1, RestartCount: 2 }])), ['error tm-exit1: 프로그램이 종료 코드 1 로 끝났습니다']);
	const bad = j.find((x) => x.Name === '/tm-badentry');
	const perm = { ...bad, State: { ...bad.State, Error: 'failed to create task for container: exec: "/app/run.sh": permission denied: unknown' } };
	assert.match(psHints(parseDockerPs(JSON.stringify([perm])))[0].body, /^진입점에 실행 권한이 없습니다 \(chmod \+x\)\. docker 의 이유: /);
	// inspect 를 두 번 찍어 이어 붙인 것 「][」
	assert.equal(parseDockerPs(read('inspect-oom.json') + '\n' + read('inspect-oom.json')).containers.length, 2);
});

it('docker ps 세 형식: 상태·종료 코드·health 는 inspect 와 같고, OOMKilled·재시작 수는 모른다 (null)', () => {
	for (const f of ['ps.txt', 'ps-names.txt', 'ps-json.txt']) {
		const p = parseDockerPs(read(f));
		assert.equal(p.from, f === 'ps-json.txt' ? 'ps-json' : 'ps', f);
		const c = by(p.containers);
		assert.equal(p.containers.length, 14, f);
		for (const x of answers) {
			const y = c[x.name];
			// ps 는 Created·Up 의 종료 코드를 보이지 않는다
			const code = x.state === 'exited' || x.state === 'restarting' ? x.code : null;
			assert.deepEqual([y.state, y.exitCode, y.health, y.oomKilled, y.restartCount], [x.state, code, x.health, null, null], `${f} ${x.name}`);
		}
		if (f !== 'ps-names.txt') assert.ok(p.containers.every((y) => y.image === 'alpine:3.20'), f);
	}
	// 기본 표의 칸 자르기: PORTS 가 빈 칸이어도 STATUS·NAMES 가 제자리
	assert.match(by(parseDockerPs(read('ps.txt')).containers)['tm-term143'].status, /^Exited \(143\) \d+ seconds ago$/);
});

it('알림: inspect 는 137 을 OOM·SIGKILL 로 가르고, ps 는 inspect 로 확인하라고', () => {
	const ins = titles(read('inspect.json'));
	const want = [
		'info tm-created: 만들기만 하고 시작하지 않았습니다 (Created)',
		'error tm-badentry: 시작하지 못했습니다 (Created, 종료 코드 127)',
		'warning tm-unhealthy: 돌고 있지만 HEALTHCHECK 가 실패합니다 (unhealthy)',
		/^error tm-restarting: 죽고 다시 시작하기를 되풀이합니다 \(마지막 종료 코드 3\), \d+번째$/,
		'error tm-segv139: SIGSEGV 로 죽었습니다 (139 = 128 + 11)',
		'warning tm-stop137: SIGKILL 로 죽었습니다 (137) — OOM 은 아님',
		'info tm-term143: SIGTERM 으로 끝났습니다 (143)',
		'warning tm-kill137: SIGKILL 로 죽었습니다 (137) — OOM 은 아님',
		'error tm-oom137: 메모리 한도(16 MiB)를 넘어 OOM killer 가 죽였습니다 (137, OOMKilled)',
		'error tm-perm126: 명령을 실행할 수 없습니다 (126)',
		'error tm-cmd127: 명령을 찾지 못했습니다 (127)',
		'error tm-exit1: 프로그램이 종료 코드 1 로 끝났습니다'
	];
	// 컨테이너마다 하나, 순서는 입력 순서 (재시작 횟수는 찍을 때마다 다름)
	assert.equal(ins.length, want.length);
	for (const w of want) assert.equal(ins.filter((t) => (w instanceof RegExp ? w.test(t) : w === t)).length, 1, String(w));
	assert.match(psHints(parseDockerPs(read('inspect.json'))).find((h) => h.title.startsWith('tm-badentry')).body, /^진입점\(ENTRYPOINT·CMD\)의 실행 파일이 이미지에 없습니다\. /);
	// ps: 137 은 셋 다 같은 알림 (OOM 인지 모름), 실행 0·running 은 알림 없음, badentry 는 Created 로만 보인다
	for (const f of ['ps.txt', 'ps-names.txt', 'ps-json.txt']) {
		const t = titles(read(f));
		assert.deepEqual(t.filter((x) => /\(137\)/.test(x)).sort(), ['warning tm-kill137: SIGKILL 로 죽었습니다 (137)', 'warning tm-oom137: SIGKILL 로 죽었습니다 (137)', 'warning tm-stop137: SIGKILL 로 죽었습니다 (137)'], f);
		assert.ok(!t.some((x) => /tm-(running|exit0):/.test(x)), f);
		assert.ok(t.includes('info tm-badentry: 만들기만 하고 시작하지 않았습니다 (Created)'), f);
		assert.equal(t.length, 12, f);
	}
	assert.match(psHints(parseDockerPs(read('ps.txt'))).find((h) => h.title.startsWith('tm-oom137')).body, /docker inspect -f '\{\{\.State\.OOMKilled\}\}' tm-oom137/);
});

it('STATUS 칸 풀기와 다른 코드: healthy·health: starting·Paused·Dead·125·134·255', () => {
	assert.deepEqual(readStatus('Up 2 hours (healthy)'), { state: 'running', exitCode: null, health: 'healthy' });
	assert.deepEqual(readStatus('Up 5 seconds (health: starting)'), { state: 'running', exitCode: null, health: 'starting' });
	assert.deepEqual(readStatus('Up 3 minutes (Paused)'), { state: 'paused', exitCode: null, health: null });
	assert.deepEqual(readStatus('Dead'), { state: 'dead', exitCode: null, health: null });
	assert.deepEqual(readStatus('Exited (-1) 1 second ago'), { state: 'exited', exitCode: -1, health: null });
	// docker ps 처럼 칸을 맞춰 (머리의 칸 이름 위치로 자른다)
	const row = (cells) => cells.map((x, i) => (i < 6 ? x.padEnd([15, 10, 10, 15, 30, 10][i]) : x)).join('');
	const ps = (status) => `${row(['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES'])}\n${row(['abc', 'app:1', '"x"', '1 hour ago', status, '', 'app'])}\n`;
	const one = (status) => titles(ps(status));
	assert.deepEqual(one('Exited (125) 1 second ago'), ['error app: docker run 자체가 실패했습니다 (125)']);
	assert.deepEqual(one('Exited (134) 1 second ago'), ['error app: SIGABRT 로 죽었습니다 (134 = 128 + 6)']);
	assert.deepEqual(one('Exited (255) 1 second ago'), ['error app: 프로그램이 종료 코드 255 로 끝났습니다']);
	assert.deepEqual(one('Exited (0) 1 second ago'), []);
	assert.deepEqual(one('Dead'), ['error app: Dead (지우다 실패)']);
	assert.deepEqual(one('Up 3 minutes (Paused)'), ['info app: 일시 정지 (docker pause)']);
	assert.deepEqual(one('Up 2 hours (healthy)'), []);
});

it('알아보기·홈 감지: 다섯 파일 모두 /docker 컨테이너 상태 탭, docker stats 표·다른 JSON 은 아님', () => {
	for (const f of ['ps.txt', 'ps-names.txt', 'ps-json.txt', 'inspect.json', 'inspect-oom.json']) {
		assert.ok(isDockerPs(read(f)), f);
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['docker', 'ps', 95], f);
	}
	assert.equal(isDockerPs('CONTAINER ID   NAME   CPU %   MEM USAGE / LIMIT   MEM %\nabc   app   0.1%   10MiB / 1GiB   1%'), false);
	assert.equal(isDockerPs('{"name": "x", "State": "ok"}'), false);
	assert.equal(isDockerPs('[{"Id": "abc", "RepoTags": ["alpine:3.20"]}]'), false);
	assert.deepEqual(parseDockerPs('[{"Id": "abc", "RepoTags": ["alpine:3.20"]}]').containers, []);
	assert.deepEqual(parseDockerPs('not json {').containers, []);
});
