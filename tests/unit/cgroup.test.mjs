// 컨테이너 한도 읽기(cgroup.ts): tests/fixtures/cgroup 의 정답 (docker run --cpus · --memory · --pids-limit 를 건 컨테이너에서 일을 일으킨 뒤의 /sys/fs/cgroup)
import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCgroup, isCgroup, summarize, cgroupHints, summaryRows, jvmDefaults, fmtBytes, pressures } from '../../src/lib/cgroup.ts';
import { detect } from '../../src/lib/detect.ts';

const read = (f) => fs.readFileSync(new URL(`../fixtures/cgroup/${f}`, import.meta.url), 'utf8');
// answer 줄: 「answer limit 40」 · JVM 의 「answer size_t MaxHeapSize = 268435456 ...」·「answer bool UseG1GC = true ...」
const ans = (c) =>
	Object.fromEntries(
		read(`${c}.answer.txt`)
			.trim()
			.split('\n')
			.map((l) => /^answer (?:\w+ (\w+)\s+= (\S+)|(\w+) (\S+)$)/.exec(l))
			.filter(Boolean)
			.map((m) => (m[1] ? [m[1], m[2]] : [m[3], m[4]]))
	);
const g = (c) => parseCgroup(read(`${c}.grep.txt`));
const titles = (c) => cgroupHints(g(c)).map((h) => h.title);

it('grep . 로 찍은 경우마다 한도가 docker run 에 준 값과 같다', () => {
	assert.equal(summarize(g('throttle')).cpus, 0.5);
	assert.equal(summarize(g('oom')).memMax, +ans('oom').limit);
	assert.equal(summarize(g('pids')).pidsMax, 40);
	const c = summarize(g('clean'));
	assert.deepEqual([c.memMax, c.cpus], [+ans('clean').limit, 2]);
	const n = summarize(g('nolimit'));
	assert.deepEqual([n.memMax, n.cpus, n.pidsMax], [null, null, null]);
	for (const k of ['throttle', 'oom', 'pids', 'clean', 'nolimit', 'java', 'java-big']) assert.equal(g(k).source, 'grep', k);
});

it('일으킨 일이 알림으로: 쓰로틀링 · OOM kill · fork 실패 (실패 수 = pids.events max)', () => {
	const t = cgroupHints(g('throttle'));
	assert.match(t[0].title, /^CPU 쓰로틀링 \d+% \(구간 \d+개 중 \d+개, [\d.]+초 멈춤\)$/);
	assert.equal(t[0].level, 'error');
	const s = summarize(g('throttle'));
	assert.ok(s.throttled / s.periods > 0.8 && s.throttledSec > 1, JSON.stringify(s));
	assert.equal(titles('oom')[0], 'OOM 으로 1번 죽음 (메모리 한도 64 MiB)');
	assert.equal(+ans('oom').child_rc, 137);
	// OOM 이 났으면 「한도에 닿음」 은 따로 말하지 않는다
	assert.ok(!titles('oom').some((x) => x.startsWith('메모리 한도에')));
	const p = ans('pids');
	assert.equal(summarize(g('pids')).pidsHits, +p.failed);
	assert.equal(titles('pids')[0], `프로세스·스레드 한도에 ${p.failed}번 막힘 (pids.max 40)`);
	assert.deepEqual(titles('clean'), ['JVM 기본값: 최대 힙 128 MiB · CPU 2개 · SerialGC']);
	assert.deepEqual(titles('nolimit'), ['메모리 한도 없음 (memory.max max)']);
});

it('JVM 기본값이 실제 JVM(Temurin 21) 이 고른 것과 같다: CPU 올림 · 힙 25% · SerialGC/G1', () => {
	for (const c of ['java', 'java-big']) {
		const a = ans(c);
		const j = jvmDefaults(summarize(g(c)));
		assert.equal(j.heap, +a.MaxHeapSize, c);
		assert.equal(j.cpus, +read(`${c}.answer.txt`).match(/Effective CPU Count: (\d+)/)[1], c);
		assert.equal(j.gc, a.UseSerialGC === 'true' ? 'SerialGC' : a.UseG1GC === 'true' ? 'G1GC' : '?', c);
	}
	assert.equal(summarize(g('java')).cpus, 1.5);
	const h = cgroupHints(g('java'))[0];
	assert.equal(h.title, 'JVM 기본값: 최대 힙 256 MiB · CPU 2개 · SerialGC');
	assert.match(h.body, /CPU 한도 1\.5개는 올려서 2개로/);
	assert.match(h.body, /MaxRAMPercentage=75 \(→ 768 MiB\)/);
	assert.equal(cgroupHints(g('java-big'))[0].title, 'JVM 기본값: 최대 힙 1 GiB · CPU 2개 · G1GC');
	assert.doesNotMatch(cgroupHints(g('java-big'))[0].body, /SerialGC/);
});

it('cat 하나 (cpu.stat · memory.events) 도 키로 알아본다', () => {
	const cs = parseCgroup(read('throttle.cpu.stat.txt'));
	assert.equal(cs.source, 'cpu.stat');
	assert.match(cgroupHints(cs)[0].title, /^CPU 쓰로틀링/);
	const me = parseCgroup(read('oom.memory.events.txt'));
	assert.equal(me.source, 'memory.events');
	assert.equal(cgroupHints(me)[0].title, 'OOM 으로 1번 죽음');
	assert.deepEqual(cgroupHints(parseCgroup(read('clean.memory.events.txt'))).map((h) => h.title), ['눈에 띄는 한도 문제 없음']);
	const st = parseCgroup(read('clean.grep.txt').split('\n').filter((l) => l.includes('memory.stat:')).map((l) => l.split(':')[1]).join('\n'));
	assert.equal(st.source, 'memory.stat');
});

it('표: 항목과 값', () => {
	const r = Object.fromEntries(summaryRows(g('pids')));
	assert.equal(r['프로세스·스레드 (pids)'], `${summarize(g('pids')).pidsCurrent} / 40 · 막힘 ${ans('pids').failed}번`);
	assert.equal(r['메모리 한도 (memory.max)'], '없음');
	const o = Object.fromEntries(summaryRows(g('oom')));
	assert.equal(o['메모리 한도 (memory.max)'], '64 MiB');
	assert.match(o['OOM kill · 한도 닿음 (memory.events)'], /^1 · \d+$/);
	assert.ok('working set (current − inactive_file)' in o);
});

it('합성: Kubernetes 경로·한도 근처·memory.high·쓰로틀링 경고 문턱·fmtBytes', () => {
	const k = (f, v) => `/sys/fs/cgroup/kubepods.slice/kubepods-burstable.slice/cri-containerd-abc.scope/${f}:${v}`;
	const near = parseCgroup([k('memory.max', 1073741824), k('memory.current', 1020054732), k('memory.stat', 'inactive_file 0'), k('memory.stat', 'anon 900000000'), k('pids.max', 100), k('pids.current', 95), k('pids.events', 'max 0')].join('\n'));
	assert.deepEqual(cgroupHints(near).map((h) => h.title), ['프로세스·스레드 95 / 100', '메모리 95% 사용 (973 MiB / 1 GiB)', 'JVM 기본값: 최대 힙 256 MiB']);
	assert.match(cgroupHints(near)[1].body, /working set/);
	const hi = parseCgroup('memory.events:low 0\nmemory.events:high 12\nmemory.events:max 3\nmemory.events:oom 0\nmemory.events:oom_kill 0');
	assert.deepEqual(cgroupHints(hi).map((h) => h.title), ['메모리 한도에 3번 닿음', 'memory.high 를 12번 넘음']);
	const warn = parseCgroup('cpu.max:200000 100000\ncpu.stat:nr_periods 1000\ncpu.stat:nr_throttled 80\ncpu.stat:throttled_usec 4000000');
	assert.equal(cgroupHints(warn)[0].level, 'warning');
	assert.equal(cgroupHints(warn)[0].title, 'CPU 쓰로틀링 8% (구간 1,000개 중 80개, 4.0초 멈춤)');
	// 구간이 적거나 5% 아래는 말하지 않는다
	assert.equal(cgroupHints(parseCgroup('cpu.stat:nr_periods 5\ncpu.stat:nr_throttled 5\ncpu.max:max 100000')).at(0).title, '눈에 띄는 한도 문제 없음');
	assert.equal(cgroupHints(parseCgroup('cpu.stat:nr_periods 1000\ncpu.stat:nr_throttled 40\ncpu.max:max 100000'))[0].title, '눈에 띄는 한도 문제 없음');
	assert.deepEqual([fmtBytes(0), fmtBytes(1023), fmtBytes(1536), fmtBytes(64 << 20), fmtBytes(1073741824 * 1.25)], ['0 B', '1023 B', '1.5 KiB', '64 MiB', '1.3 GiB']);
});

it('다른 붙여넣기는 cgroup 이 아니다 · 홈 감지는 컨테이너 한도 탭으로', () => {
	for (const f of ['sysctl/debian-12.bad.sysctl-keys.txt', 'netstat/debian-12.clean.nstat.txt', 'ulimit/bash-5.2.limits.txt'])
		assert.equal(isCgroup(fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8')), false, f);
	assert.equal(isCgroup('cpu.max:max 100000'), false); // 한 줄
	assert.equal(isCgroup('usage_usec 10\nuser_usec 5'), false); // cpu.stat 인지 모름
	assert.equal(parseCgroup(''), null);
	for (const t of [read('throttle.grep.txt'), read('oom.memory.events.txt'), read('throttle.cpu.stat.txt')]) {
		const r = detect(t)[0];
		assert.deepEqual([r?.slug, r?.target], ['server-tools', 'cgroup']);
	}
});

it('압력(PSI): 쓰로틀링한 컨테이너는 CPU 압력 경고, 한가한 것은 없음 · 표에 10초·1분·5분', () => {
	const ps = (c) => cgroupHints(g(c)).filter((h) => h.title.includes('압력'));
	const t = ps('throttle');
	assert.equal(t.length, 1, JSON.stringify(t));
	assert.match(t[0].title, /^CPU 압력 some [\d.]+% \(최근 10초 [\d.]+% · 1분 [\d.]+%\)$/);
	const v = pressures(g('throttle')).find((p) => p.file === 'cpu.pressure');
	assert.ok(v.some[0] >= 10 && !v.host, JSON.stringify(v));
	for (const c of ['clean', 'oom', 'pids', 'nolimit', 'java', 'java-big']) assert.deepEqual(ps(c), [], c);
	assert.deepEqual(pressures(g('clean')).map((p) => p.resource), ['cpu', 'memory', 'io']);
	const row = summaryRows(g('throttle')).find(([k]) => k.startsWith('CPU 압력'));
	assert.match(row[0], /^CPU 압력 \(cpu\.pressure\) 10초·1분·5분$/);
	assert.match(row[1], /^some [\d.]+ · [\d.]+ · [\d.]+% \/ full /);
});

it('압력: 호스트 /proc/pressure (grep -H) · cat 하나 · 합성 문턱 (full 이 걸리면 some 은 말하지 않음)', () => {
	for (const c of ['clean', 'throttle']) {
		const h = parseCgroup(read(`${c}.proc-pressure.txt`));
		assert.deepEqual(pressures(h).map((p) => [p.file, p.host]), [['host:cpu.pressure', true], ['host:memory.pressure', true], ['host:io.pressure', true]], c);
	}
	const one = parseCgroup('some avg10=55.00 avg60=20.00 avg300=5.00 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0');
	assert.equal(one.source, 'pressure');
	assert.equal(cgroupHints(one)[0].title, '압력 55% (어느 자원인지 모름)');
	const m = parseCgroup('/proc/pressure/memory:some avg10=30.00 avg60=12.00 avg300=1.00 total=9\n/proc/pressure/memory:full avg10=6.50 avg60=2.00 avg300=0.50 total=5\n/proc/pressure/io:some avg10=25.00 avg60=1.00 avg300=0.00 total=1\n/proc/pressure/io:full avg10=0.00 avg60=0.00 avg300=0.00 total=1');
	const hs = cgroupHints(m);
	assert.deepEqual(hs.map((h) => [h.level, h.title]), [
		['error', '호스트 전체 메모리 압력 full 6.5% (최근 10초 6.5% · 1분 2%)'],
		['warning', '호스트 전체 디스크 I/O 압력 some 25% (최근 10초 25% · 1분 1%)']
	]);
	assert.match(hs[0].body, /호스트\(노드\) 전체 값/);
	// 1분 평균이 문턱이면 걸린다 · 문턱 아래는 조용
	assert.equal(cgroupHints(parseCgroup('cpu.pressure:some avg10=0.00 avg60=45.00 avg300=9.00 total=1\ncpu.max:max 100000'))[0].level, 'error');
	assert.equal(cgroupHints(parseCgroup('cpu.pressure:some avg10=9.99 avg60=0.00 avg300=0.00 total=1\ncpu.max:max 100000'))[0].title, '눈에 띄는 한도 문제 없음');
});
