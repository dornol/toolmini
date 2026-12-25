import { it } from 'vitest';
// /server-tools 의 커널 OOM killer 로그 읽기 (oomkill.ts). 정답: tests/fixtures/oomkill/make.sh 가 메모리 한도를 건 컨테이너에서 OOM 을 일으키고
// 그 컨테이너의 dmesg·dmesg -T 블록과 docker inspect 의 OOMKilled·ExitCode·Memory·MemorySwap, 죽어야 하는 프로세스를 함께 받은 것
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isOomKill, parseOomKill, oomHints, rss } from '../../src/lib/oomkill.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/oomkill/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const cases = fs.readdirSync(D).filter((f) => f.endsWith('.state.txt')).map((f) => f.replace('.state.txt', ''));
const state = (c) => Object.fromEntries(read(`${c}.state.txt`).trim().split('\n').map((l) => [l.split(' ')[0], l.slice(l.indexOf(' ') + 1)]));
const killed = cases.filter((c) => state(c).OOMKilled === 'true');

it('fixture: 다섯 경우, 커널이 죽인 넷 (종료 코드 137) 과 Java 가 스스로 OutOfMemoryError 로 끝난 하나 (블록 없음)', () => {
	assert.deepEqual(cases.sort(), ['java-default', 'java-xmx', 'multi', 'swap', 'tail']);
	assert.deepEqual(killed.sort(), ['java-xmx', 'multi', 'swap', 'tail']);
	for (const c of killed) assert.equal(state(c).ExitCode, '137', c);
	const jd = state('java-default');
	assert.equal(jd.ExitCode, '1');
	assert.equal(jd['java.lang.OutOfMemoryError:'], 'Java heap space');
	assert.equal(read('java-default.dmesg.txt'), '');
	assert.deepEqual(parseOomKill(read('java-default.dmesg.txt')), []);
});

it('docker inspect 와 같다: 죽은 프로세스, 한도 = Memory, 스왑 한도 = MemorySwap − Memory, CONSTRAINT_MEMCG, dmesg 와 -T 는 시각만 다르다', () => {
	for (const c of killed)
		for (const kind of ['dmesg', 'dmesg-T']) {
			const ev = parseOomKill(read(`${c}.${kind}.txt`));
			assert.equal(ev.length, 1, c);
			const [e] = ev;
			const s = state(c);
			assert.equal(e.victim.name, s.Victim, c);
			assert.equal(e.memory.limit, +s.Memory, c);
			assert.equal(e.swap.limit, +s.MemorySwap - +s.Memory, c);
			assert.equal(e.constraint, 'CONSTRAINT_MEMCG', c);
			assert.match(e.memcg, /^\/docker\/[0-9a-f]{64}$/, c);
			// 한도에 닿아서 죽었다: 사용량 = 한도, 죽은 프로세스의 RSS 가 한도의 대부분
			assert.equal(e.memory.usage, e.memory.limit, c);
			assert.ok(rss(e.victim) > e.memory.limit * 0.85 && rss(e.victim) <= e.memory.limit * 1.15, `${c}: ${rss(e.victim)}`);
			// 페이지 크기는 죽은 프로세스의 kB 와 페이지 수로 (이 VM 은 4KiB)
			assert.equal(e.pageSize, 4096, c);
			assert.ok(e.tasks.some((t) => t.pid === e.victim.pid), c);
			assert.match(e.time, kind === 'dmesg' ? /^\d+\.\d+$/ : /^[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4}$/, c);
		}
	// 여러 프로세스: sh 가 tail 과 sleep 둘을 띄움 → 표에 셋 (sh 는 exec 로 tail 이 됨), 가장 큰 tail 이 죽음
	const m = parseOomKill(read('multi.dmesg.txt'))[0];
	assert.deepEqual(m.tasks.map((t) => t.name).sort(), ['sleep', 'sleep', 'tail']);
	assert.equal([...m.tasks].sort((a, b) => b.rssPages - a.rssPages)[0].pid, m.victim.pid);
	// 스왑: 한도까지 씀
	const sw = parseOomKill(read('swap.dmesg.txt'))[0];
	assert.ok(sw.swap.usage > sw.swap.limit * 0.9);
	assert.equal(parseOomKill(read('tail.dmesg.txt'))[0].swap.limit, 0);
	// 스왑 알림은 한도의 90% 부터
	const swapAt = (kB) => oomHints(parseOomKill(read('swap.dmesg.txt').replace(/swap: usage \d+kB/, `swap: usage ${kB}kB`))).some((x) => /^스왑도/.test(x.title));
	assert.deepEqual([swapAt(Math.ceil(32768 * 0.9)), swapAt(Math.floor(32768 * 0.9)), swapAt(0)], [true, false, false]);
});

it('알림: 죽은 프로세스와 한도 (오류), Java 면 -Xmx 를 한도의 75% 아래로, 스왑을 한도까지 쓴 것, 여러 번이면 몇 번', () => {
	for (const c of killed) {
		const h = oomHints(parseOomKill(read(`${c}.dmesg.txt`)));
		assert.equal(h[0].level, 'error', c);
		assert.match(h[0].title, new RegExp(`^${state(c).Victim} \\(PID \\d+\\) 이 컨테이너\\(cgroup\\) 메모리 한도로 죽었습니다: RSS [\\d.,]+ MiB / 한도 ${+state(c).Memory / 2 ** 20} MiB$`), c);
		assert.equal(h.some((x) => x.title === 'Java 가 컨테이너 한도를 넘었습니다'), c.startsWith('java'), c);
		assert.equal(h.some((x) => /^스왑도 한도까지 썼습니다/.test(x.title)), c === 'swap', c);
	}
	assert.match(oomHints(parseOomKill(read('java-xmx.dmesg.txt'))).find((x) => x.title.startsWith('Java')).body, /대략 192m 이하/);
	// 두 번 (블록 둘을 이어 붙임): 몇 번 움직였는지 먼저, 풀이는 마지막 것
	const two = parseOomKill(read('tail.dmesg.txt') + read('java-xmx.dmesg.txt'));
	assert.deepEqual(two.map((e) => e.victim.name), ['tail', 'java']);
	const h2 = oomHints(two);
	assert.equal(h2[0].title, 'OOM killer 가 2번 움직였습니다: tail 1번, java 1번');
	assert.match(h2[1].title, /^java /);
	// 서버 전체 부족 (constraint=CONSTRAINT_NONE): 컨테이너 한도 줄이 없다
	const global = read('multi.dmesg.txt').replace('constraint=CONSTRAINT_MEMCG', 'constraint=CONSTRAINT_NONE').replace(/^.*memory: usage.*\n/m, '').replace('Memory cgroup out of memory: Killed', 'Out of memory: Killed');
	const g = oomHints(parseOomKill(global));
	assert.match(g[0].title, /^tail \(PID \d+\) 이 서버 전체 메모리 부족로 죽었습니다: RSS [\d.,]+ MiB$/);
	// 요청한 스레드와 죽은 프로세스가 다르면 (점수가 높은 쪽이 죽음)
	const other = read('multi.dmesg.txt').replace(/\] tail invoked oom-killer/, '] sleep invoked oom-killer');
	assert.ok(oomHints(parseOomKill(other)).some((x) => x.title === '메모리를 달라다 걸린 것은 sleep, 죽은 것은 tail'));
});

it('줄 머리: journalctl -k·/var/log/messages·ISO 시각·Killed process 줄만, cgroup v1 의 memory+swap', () => {
	const plain = parseOomKill(read('java-xmx.dmesg.txt'))[0];
	const strip = (t) => t.replace(/^\[\s*\d+\.\d+\] ?/gm, '');
	const journal = strip(read('java-xmx.dmesg.txt')).replace(/^/gm, 'Dec 25 08:30:29 web-01 kernel: ');
	const iso = strip(read('java-xmx.dmesg.txt')).replace(/^/gm, '2026-12-25T08:30:29.123456+09:00 web-01 kernel: ');
	for (const t of [journal, iso]) {
		const e = parseOomKill(t)[0];
		assert.deepEqual([e.victim, e.memory, e.tasks, e.constraint, e.pageSize], [plain.victim, plain.memory, plain.tasks, plain.constraint, 4096]);
		assert.equal(e.tasks.length, 1);
	}
	const only = read('java-xmx.dmesg.txt').split('\n').filter((l) => /Killed process/.test(l)).join('\n');
	assert.deepEqual(parseOomKill(only).map((e) => [e.victim.name, e.memory]), [['java', null]]);
	// Killed process 줄만 여럿 (grep 'Killed process') → 줄마다 하나
	const kills = only + '\n' + only.replace('(java)', '(node)').replace('48282', '50001');
	assert.deepEqual(parseOomKill(kills).map((e) => [e.victim.name, e.victim.pid]), [['java', 48282], ['node', 50001]]);
	assert.equal(oomHints(parseOomKill(kills))[0].title, 'OOM killer 가 2번 움직였습니다: java 1번, node 1번');
	const v1 = read('swap.dmesg.txt').replace(/swap: usage (\d+)kB, limit (\d+)kB.*/, 'memory+swap: usage 65536kB, limit 65536kB, failcnt 0');
	assert.deepEqual(parseOomKill(v1)[0].swap, { usage: 32 * 2 ** 20, limit: 32 * 2 ** 20 });
});

it('알아보기·홈 감지: 8개 모두 /server-tools OOM 탭, 다른 글·긴 줄', () => {
	for (const c of killed)
		for (const kind of ['dmesg', 'dmesg-T']) {
			const t = read(`${c}.${kind}.txt`);
			assert.ok(isOomKill(t), c);
			const top = detect(t)[0];
			assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'oom', 94], c);
		}
	assert.equal(isOomKill('Killed'), false);
	assert.equal(isOomKill('java.lang.OutOfMemoryError: Java heap space'), false);
	const t = performance.now();
	parseOomKill('x invoked oom-killer: gfp_mask=0\nTasks state (memory values in pages):\n[' + ' '.repeat(1e5) + '1]');
	assert.ok(performance.now() - t < 300);
});
