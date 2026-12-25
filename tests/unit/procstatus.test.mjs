// 프로세스 상세 읽기(procstatus.ts): tests/fixtures/procstatus 의 정답 (Temurin 21 스레드 500개 · --cpuset-cpus 0, 한가한 JVM, 거두지 않은 좀비)
import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isProcStatus, parseProcStatus, procStatusHints, statusRows, countCpus } from '../../src/lib/procstatus.ts';
import { detect } from '../../src/lib/detect.ts';

const read = (f) => fs.readFileSync(new URL(`../fixtures/procstatus/${f}`, import.meta.url), 'utf8');
const ans = (c) => Object.fromEntries(read(`${c}.answer.txt`).trim().split('\n').map((l) => l.split(' ').slice(1)));
const P = (c) => parseProcStatus(read(`${c}.status.txt`));
const titles = (c) => procStatusHints(P(c)).map((h) => h.title);

it('Threads 는 /proc/<pid>/task 의 수, Cpus_allowed_list 의 CPU 수는 nproc 과 같다', () => {
	for (const c of ['threads', 'idle', 'zombie']) {
		const p = P(c);
		const a = ans(c);
		assert.equal(p.threads, +a.tasks, c);
		assert.equal(p.cpus, +a.nproc, c);
		assert.equal(p.pid, +a.pid, c);
	}
	assert.ok(P('threads').threads > 500);
	assert.equal(P('threads').cpuList, '0');
	assert.equal(P('threads').name, 'java');
	// kB → 바이트, 익명 + 파일 + 공유 = 상주
	const m = P('threads').mem;
	assert.equal(m.RssAnon + m.RssFile + m.RssShmem, m.VmRSS);
	assert.ok(m.VmSize > m.VmRSS && m.VmHWM >= m.VmRSS);
});

it('알림: 스레드 수 · CPU 하나에 묶임(JVM 이 고른 SerialGC 와 같이) · 좀비 · 한가한 JVM 은 없음', () => {
	const t = procStatusHints(P('threads'));
	assert.deepEqual(t.map((h) => h.title), [`스레드 ${(+ans('threads').tasks).toLocaleString('ko-KR')}개`, 'CPU 하나에 묶임 (Cpus_allowed_list 0)']);
	assert.equal(t[0].level, 'info');
	assert.match(t[1].body, /SerialGC/);
	assert.match(read('threads.gc.txt'), /UseSerialGC\s+= true/);
	assert.deepEqual(titles('idle'), ['눈에 띄는 문제 없음']);
	const z = procStatusHints(P('zombie'));
	assert.equal(z.length, 1);
	assert.match(z[0].title, /^좀비 프로세스 \(python3, 부모 PID \d+ 가 거두지 않음\)$/);
	assert.equal(z[0].level, 'warning');
});

it('합성: 디스크 대기 · 멈춤 · 스왑 · 스레드 2,000개 넘음 · 컨테이너 PID', () => {
	const base = (more) => `Name:\tjava\nState:\t${more.state ?? 'S (sleeping)'}\nTgid:\t4242\nPid:\t4242\nPPid:\t1\nNSpid:\t4242\t7\nVmRSS:\t  2097152 kB\nVmSwap:\t ${more.swap ?? 0} kB\nThreads:\t${more.threads ?? 40}\nCpus_allowed_list:\t0-3\n`;
	assert.deepEqual(procStatusHints(parseProcStatus(base({ state: 'D (disk sleep)' }))).map((h) => h.title), ['디스크 대기 (State D, 끊을 수 없는 잠)']);
	assert.equal(procStatusHints(parseProcStatus(base({ state: 't (tracing stop)' })))[0].title, '멈춘 프로세스 (State t (tracing stop))');
	const sw = procStatusHints(parseProcStatus(base({ swap: 524288 })));
	assert.equal(sw[0].title, '스왑으로 나간 메모리 512 MiB');
	assert.match(sw[0].body, /JVM 힙/);
	assert.equal(procStatusHints(parseProcStatus(base({ threads: 2500 })))[0].level, 'warning');
	const rows = Object.fromEntries(statusRows(parseProcStatus(base({}))));
	assert.equal(rows['프로세스'], 'java · PID 4242 (컨테이너 안 7) · 부모 1');
	assert.equal(rows['쓸 수 있는 CPU (Cpus_allowed_list)'], '0-3 (4개)');
	assert.equal(rows['상주 메모리 (VmRSS) · 최고 (VmHWM)'], '2 GiB');
	assert.deepEqual([countCpus('0-3,8,10-11'), countCpus('5'), countCpus('ff'), countCpus('')], [7, 1, undefined, undefined]);
});

it('다른 붙여넣기는 아니다 · 홈 감지는 프로세스 상세 탭으로', () => {
	for (const f of ['linuxmem/alpine-3.20.meminfo', 'ulimit/bash-5.2.limits.txt', 'cgroup/clean.grep.txt', 'top/alpine-procps.ps.txt'])
		assert.equal(isProcStatus(fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8')), false, f);
	assert.equal(isProcStatus('Name: x\nState: running'), false);
	assert.equal(parseProcStatus('hello'), null);
	for (const c of ['threads', 'idle', 'zombie']) {
		const r = detect(read(`${c}.status.txt`))[0];
		assert.deepEqual([r?.slug, r?.target], ['server-tools', 'procstatus'], c);
	}
});
