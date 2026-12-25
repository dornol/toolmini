/**
 * vmstat 읽기: 프로세스 대기(r·b)·스왑 입출력(si·so)·I/O·CPU(us sy id wa st).
 * 정답: tests/fixtures/vmstat/make.sh 가 Debian 11·12, Ubuntu 24.04, Rocky 9, Alpine 3.20, Amazon Linux 2 (procps-ng 3.3.10~4.0.4) 에서
 * CPU 1개 몫(--cpus 1)을 쓰는 yes 2개를 돌리며 찍은 vmstat · -w · -t · -S M · -a 출력
 *  - 머리 두 줄 「procs ---memory--- …」 「 r  b   swpd   free …」 (-a 면 buff·cache 대신 inact·active, 4.0.4 부터 cpu 에 gu, -t 면 끝에 날짜·시각)
 *  - 첫 줄은 부팅 뒤 평균이라 지금 상태가 아니다: 요약에서 뺀다
 *  - 컨테이너 안에서도 CPU·메모리는 호스트 전체 기준 (12코어 호스트에서 CPU 1개 몫이 us+sy ≈ 8%)
 *  - 머리 줄이 중간에 다시 나온다 (화면 높이마다)
 */
import type { Hint } from './gclog';

export type Vmstat = { cols: string[]; rows: Record<string, number>[]; times: string[]; active: boolean };

const HEAD = /^\s*r\s+b\s+swpd\s+free\s+(buff\s+cache|inact\s+active)\s+si\s+so\s+bi\s+bo\s+in\s+cs\s+us\s+sy\s+id\s+wa\s+st\b/;

export function isVmstat(text: string): boolean {
	return HEAD.test(text.split(/\r?\n/, 4).find((l) => /^\s*r\s+b\s/.test(l)) ?? '');
}

export function parseVmstat(text: string): Vmstat | null {
	let cols: string[] | null = null;
	const rows: Record<string, number>[] = [];
	const times: string[] = [];
	for (const raw of text.split(/\r?\n/)) {
		if (raw.length > 400) continue;
		if (HEAD.test(raw)) {
			// -t 의 시각 칸 이름(UTC 등)은 숫자 칸이 아니다
			cols ??= raw.trim().split(/\s+/).filter((c) => /^[a-z]{1,6}$/.test(c));
			continue;
		}
		if (!cols || !/^\s*\d/.test(raw)) continue;
		const p = raw.trim().split(/\s+/);
		if (p.length < cols.length || !p.slice(0, cols.length).every((x) => /^\d+$/.test(x))) continue;
		rows.push(Object.fromEntries(cols.map((c, i) => [c, +p[i]])));
		if (p.length >= cols.length + 2) times.push(p.slice(cols.length).join(' '));
	}
	if (!cols || !rows.length) return null;
	return { cols, rows, times, active: cols.includes('inact') };
}

/** 지금 상태: 첫 줄(부팅 뒤 평균)을 뺀 줄들. 한 줄뿐이면 그 줄 */
export const samples = (v: Vmstat) => (v.rows.length > 1 ? v.rows.slice(1) : v.rows);

export function average(v: Vmstat): Record<string, number> {
	const s = samples(v);
	return Object.fromEntries(v.cols.map((c) => [c, s.reduce((a, r) => a + r[c], 0) / s.length]));
}
export const peak = (v: Vmstat, c: string) => Math.max(...samples(v).map((r) => r[c]));

const r1 = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });

/** cpus: CPU 수 (nproc). 모르면 r 비교를 하지 않는다 */
export function vmstatHints(v: Vmstat, cpus?: number): Hint[] {
	const out: Hint[] = [];
	const a = average(v);
	const n = samples(v).length;
	if (v.rows.length === 1) out.push({ level: 'info', title: '한 줄뿐: 부팅 뒤 평균입니다', body: '「vmstat 1 5」 처럼 간격과 횟수를 주면 둘째 줄부터 지금 상태가 나옵니다.' });
	if (cpus && a.r > cpus) out.push({ level: a.r > 2 * cpus ? 'error' : 'warning', title: `CPU 를 기다리는 프로세스가 평균 ${r1(a.r)}개 (CPU ${cpus}개)`, body: 'r 은 실행 중이거나 CPU 를 기다리는 수입니다. CPU 수보다 계속 크면 CPU 가 모자랍니다: 스레드 풀 크기, GC 스레드 수, 다른 프로세스를 보세요.' });
	if (a.b >= 1) out.push({ level: 'warning', title: `I/O 를 기다리며 멈춘 프로세스가 평균 ${r1(a.b)}개`, body: 'b 는 디스크·NFS 응답을 기다리는(D 상태) 수입니다. iostat -x 로 어느 장치가 느린지 보세요.' });
	const swap = a.si + a.so;
	if (swap > 0) out.push({ level: peak(v, 'si') + peak(v, 'so') >= 1000 ? 'error' : 'warning', title: `스왑 입출력 중: si ${r1(a.si)} · so ${r1(a.so)} (초당 평균)`, body: '메모리가 모자라 디스크로 내보내고(so) 다시 읽는(si) 중입니다. JVM 힙이 스왑으로 나가면 GC 가 몇 배로 느려집니다: 힙(-Xmx)을 줄이거나 메모리를 늘리세요. swpd 만 크고 si·so 가 0 이면 예전에 나간 것이라 괜찮습니다.' });
	if (a.wa >= 20) out.push({ level: a.wa >= 40 ? 'error' : 'warning', title: `I/O 대기 ${r1(a.wa)}%`, body: 'CPU 가 디스크를 기다리며 노는 비율입니다. 로그를 동기로 많이 쓰거나, 디스크가 느리거나, 스왑일 수 있습니다.' });
	if (a.st >= 10) out.push({ level: 'warning', title: `steal ${r1(a.st)}%`, body: '가상 머신에서 호스트가 이 VM 에 CPU 를 못 준 비율입니다. 인스턴스 크기·버스트 크레딧(T 계열)을 보세요.' });
	if (n > 0 && a.id < 10) out.push({ level: 'warning', title: `CPU 가 거의 쉬지 않습니다 (idle ${r1(a.id)}%)`, body: `us ${r1(a.us)}% · sy ${r1(a.sy)}%. sy 가 us 보다 크면 시스템 호출·컨텍스트 전환(cs)이 많은 것입니다.` });
	out.push({ level: 'info', title: '컨테이너 안에서 찍었다면 CPU·메모리는 호스트 전체 기준입니다', body: 'vmstat 는 /proc/stat·/proc/meminfo 를 읽어 cgroup 한도를 모릅니다. --cpus 2 인 컨테이너가 16코어 호스트에서 한도까지 써도 us+sy 는 약 12% 로 보입니다. 컨테이너 몫은 docker stats 로 보세요.' });
	return out;
}
