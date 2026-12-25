import { it } from 'vitest';
// /server-tools 의 systemctl status 읽기 (systemctl.ts). 정답: tests/fixtures/systemctl/make.sh 가 systemd 를 PID 1 로 띄운 컨테이너
// (debian 12·13, ubuntu 24.04, rocky 9: systemd 252~257) 에서 서비스 상태 열네 가지를 만들고, 같은 순간의 systemctl show 와 종료 코드를 함께 받은 것
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isSystemctlStatus, parseSystemctl, systemctlHints, appLines } from '../../src/lib/systemctl.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/systemctl/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const distros = ['debian-12', 'debian-13', 'rocky-9', 'ubuntu-24.04'];
const cases = ['changed', 'crash', 'disabled', 'enabled', 'killed', 'noexec', 'nouser', 'ok', 'oom', 'restarting', 'stopped', 'term143', 'timeout'];
const show = (d, c) => Object.fromEntries(read(`${d}.${c}.show.txt`).trim().split('\n').map((l) => l.split('=')));
const SIG = { 9: 'KILL', 15: 'TERM' };
const titles = (t) => systemctlHints(parseSystemctl(t)).map((h) => `${h.level} ${h.title}`);

it('fixture: 배포판 넷 × 열세 경우 + 없는 유닛 + 한 번에 둘, systemd 252~257', () => {
	const files = fs.readdirSync(D).filter((f) => f.endsWith('.txt'));
	assert.equal(files.length, distros.length * (cases.length * 3 + 2 + 1 + 1));
	assert.deepEqual(distros.map((d) => read(`${d}.version.txt`).split(' ')[1]), ['252', '257', '252', '255']);
	for (const d of distros) {
		assert.equal(read(`${d}.nope.rc.txt`).trim(), '4', d);
		for (const c of cases) assert.equal(read(`${d}.${c}.rc.txt`).trim(), show(d, c).ActiveState === 'active' ? '0' : '3', `${d} ${c}`);
	}
});

it('systemctl show 와 같다: ActiveState·SubState·Result·ExecMainCode/Status·UnitFileState', () => {
	for (const d of distros)
		for (const c of cases) {
			const t = read(`${d}.${c}.txt`);
			const { units, notFound } = parseSystemctl(t);
			const w = show(d, c);
			const k = `${d} ${c}`;
			assert.deepEqual([units.length, notFound], [1, []], k);
			const [u] = units;
			assert.equal(u.name, `${c}.service`, k);
			assert.match(u.desc, /^Demo app \(/, k);
			assert.deepEqual([u.load, u.path], ['loaded', `/etc/systemd/system/${c}.service`], k);
			assert.equal(u.active, w.ActiveState, k);
			assert.equal(u.sub, w.SubState, k);
			// 성공이면 status 에 Result 가 안 나온다
			assert.equal(u.result, w.Result === 'success' ? null : w.Result, k);
			assert.equal(u.fileState, w.UnitFileState, k);
			const code = { 0: null, 1: 'exited', 2: 'killed', 3: 'dumped' }[w.ExecMainCode];
			assert.equal(u.exit?.code ?? null, code, k);
			if (code === 'exited') assert.equal(u.exit.status, +w.ExecMainStatus, k);
			if (code === 'killed') assert.equal(u.exit.signal, SIG[w.ExecMainStatus], k);
			// 돌고 있으면 주 프로세스 이름, 아니면 없음
			assert.equal(u.running, w.SubState === 'running' ? 'sleep' : null, k);
			assert.equal(u.changedOnDisk, c === 'changed', k);
			assert.ok(isSystemctlStatus(t), k);
			const top = detect(t)[0];
			assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'svc', 94], k);
		}
	// preset 은 [Install] 이 있는 것만, enabled·disabled 의 Loaded 줄 끝
	assert.deepEqual(['enabled', 'disabled', 'ok'].map((c) => parseSystemctl(read(`debian-13.${c}.txt`)).units[0].preset), ['enabled', 'enabled', null]);
	// 같은 OOM 이라도 rocky 9 는 SIGKILL 로, 나머지는 sh 가 137 로 끝낸다 (Result 는 모두 oom-kill)
	assert.deepEqual(distros.map((d) => parseSystemctl(read(`${d}.oom.txt`)).units[0].exit), [
		{ code: 'exited', status: 137, name: null, signal: null },
		{ code: 'exited', status: 137, name: null, signal: null },
		{ code: 'killed', status: null, name: null, signal: 'KILL' },
		{ code: 'exited', status: 137, name: null, signal: null }
	]);
});

it('알림: 경우마다 하나의 이유 (네 배포판이 같다)', () => {
	const want = {
		ok: [],
		enabled: [],
		changed: ['warning changed.service: 유닛 파일을 고친 뒤 daemon-reload 를 안 했습니다'],
		crash: ['error crash.service: 프로그램이 status=3 로 끝나 실패했습니다', 'warning crash.service: 너무 자주 다시 시작해 systemd 가 멈췄습니다 (start limit)'],
		disabled: ['info disabled.service: enable 하지 않아 부팅 때 저절로 뜨지 않습니다'],
		killed: ['error killed.service: SIGKILL 로 죽었습니다'],
		noexec: ['error noexec.service: 프로그램을 띄우기 전 EXEC 단계에서 실패했습니다 (status=203)'],
		nouser: ['error nouser.service: 프로그램을 띄우기 전 USER 단계에서 실패했습니다 (status=217)'],
		oom: ['error oom.service: 메모리 한도(MemoryMax=)를 넘어 OOM killer 가 죽였습니다'],
		restarting: ['warning restarting.service: 죽어서 다시 시작을 기다리는 중입니다 (exit-code status=1/FAILURE)'],
		stopped: ['info stopped.service: 멈춰 있습니다 (inactive)'],
		term143: ['warning term143.service: 멈출 때 종료 코드 143 (SIGTERM) 이라 실패로 보입니다'],
		timeout: ['error timeout.service: 시작(또는 멈춤)이 제한 시간 안에 끝나지 않았습니다']
	};
	assert.deepEqual(Object.keys(want).sort(), cases);
	for (const d of distros) for (const c of cases) assert.deepEqual(titles(read(`${d}.${c}.txt`)), want[c], `${d} ${c}`);
	assert.match(systemctlHints(parseSystemctl(read('debian-12.term143.txt')))[0].body, /SuccessExitStatus=143/);
	assert.match(systemctlHints(parseSystemctl(read('debian-12.crash.txt')))[1].body, /reset-failed crash\.service/);
	for (const d of distros) {
		assert.deepEqual(titles(read(`${d}.nope.txt`)), ['error nope.service: 그런 유닛이 없습니다'], d);
		// 둘을 한 번에: 둘 다 읽고 알림은 실패한 쪽만
		const many = parseSystemctl(read(`${d}.many.txt`));
		assert.deepEqual(many.units.map((u) => [u.name, u.active]), [['ok.service', 'active'], ['crash.service', 'failed']], d);
		assert.deepEqual(titles(read(`${d}.many.txt`)), want.crash, d);
	}
});

it('저널: 빈 줄 뒤, 프로그램이 남긴 줄만 골라 냄 (systemd·「(sing-app)[116]」 같은 실행 전 줄은 뺌)', () => {
	const oom = parseSystemctl(read('debian-12.oom.txt')).units[0];
	assert.ok(oom.journal.length >= 4);
	assert.deepEqual(appLines(oom).map((l) => l.replace(/^.*?\[\d+\]: /, '')), ['Killed']);
	assert.deepEqual(appLines(parseSystemctl(read('debian-12.noexec.txt')).units[0]), []);
	assert.deepEqual(appLines(parseSystemctl(read('debian-13.term143.txt')).units[0]).map((l) => l.replace(/^.*?\[\d+\]: /, '')), ['Terminated']);
	// 실패의 본문: 프로그램이 남긴 마지막 줄 (있으면), 없으면 journalctl 명령
	const crash = read('debian-12.crash.txt').replace(/(\n\n)/, '$1Dec 25 08:44:41 web-01 sh[132]: fatal: config missing\n');
	assert.equal(systemctlHints(parseSystemctl(crash))[0].body, '프로그램이 남긴 마지막 줄: fatal: config missing');
	assert.match(systemctlHints(parseSystemctl(read('debian-12.crash.txt')))[0].body, /^프로그램이 남긴 줄은 sudo journalctl -u crash\.service -n 100/);
});

it('예전 판·다른 상태: vendor preset·start-limit-hit·masked·bad-setting·core dump·색 없는 머리 *', () => {
	const base = read('debian-12.crash.txt');
	const old = base.replace('; static)', '; enabled; vendor preset: enabled)').replace('(Result: exit-code)', '(Result: start-limit-hit)').replace(/\n\n[\s\S]*$/, '\n');
	const u = parseSystemctl(old).units[0];
	assert.deepEqual([u.fileState, u.preset, u.result], ['enabled', 'enabled', 'start-limit-hit']);
	assert.ok(titles(old).includes('warning crash.service: 너무 자주 다시 시작해 systemd 가 멈췄습니다 (start limit)'));
	const masked = '○ app.service\n     Loaded: masked (Reason: Unit app.service is masked.)\n     Active: inactive (dead)\n';
	assert.deepEqual(titles(masked), []);
	const m2 = '○ app.service - App\n     Loaded: masked (Reason: Unit app.service is masked.)\n     Active: inactive (dead)\n';
	assert.deepEqual(titles(m2), ['error app.service: masked 라 시작할 수 없습니다']);
	const bad = '× app.service - App\n     Loaded: bad-setting (Reason: Unit app.service has a bad unit file setting.)\n     Active: inactive (dead)\n';
	assert.deepEqual(titles(bad), ['error app.service: 유닛 파일을 읽지 못했습니다 (bad-setting)']);
	const dumped = base.replace(/\(code=exited, status=3\)/g, '(code=dumped, signal=SEGV)');
	assert.equal(titles(dumped)[0], 'error crash.service: 코어 덤프를 남기고 죽었습니다 (signal=SEGV)');
	const star = base.replace(/^× /, '* ');
	assert.deepEqual(parseSystemctl(star).units.map((u) => u.name), ['crash.service']);
	// SIGKILL 이 아닌 시그널 (코어 없이): 일반 실패로
	assert.equal(titles(read('debian-12.killed.txt').replace(/signal=KILL/g, 'signal=SEGV'))[0], 'error killed.service: 프로그램이 signal=SEGV 로 끝나 실패했습니다');
	// 다른 단계 (status=200/CHDIR 은 풀이, 표에 없는 것은 이름만)
	assert.equal(titles(base.replace(/status=3\)/g, 'status=200/CHDIR)'))[0], 'error crash.service: 프로그램을 띄우기 전 CHDIR 단계에서 실패했습니다 (status=200)');
	assert.equal(titles(base.replace(/status=3\)/g, 'status=228/SECCOMP)'))[0], 'error crash.service: 프로그램을 띄우기 전 SECCOMP 단계에서 실패했습니다 (status=228)');
});

it('알아보기: 다른 글은 아님, 긴 글도 빠름', () => {
	assert.equal(isSystemctlStatus('[Unit]\nDescription=x\n[Service]\nExecStart=/bin/true'), false);
	assert.equal(detect('[Unit]\nDescription=x\n[Service]\nExecStart=/bin/true')[0].target, 'systemd'); // 유닛 파일은 만들기 탭으로
	assert.equal(isSystemctlStatus('Active: yes\nLoaded: sure'), false);
	const big = read('debian-12.ok.txt') + 'Dec 25 08:42:15 h app[1]: x\n'.repeat(50000);
	const t = performance.now();
	assert.equal(parseSystemctl(big).units[0].journal.length, 50001);
	assert.ok(performance.now() - t < 500);
});
