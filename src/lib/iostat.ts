/**
 * iostat -x 읽기 (sysstat): 장치마다 초당 읽기·쓰기, 응답 시간(await), 큐 길이, %util 과 avg-cpu 의 iowait·steal.
 * 정답: tests/fixtures/iostat/make.sh 가 Debian 12·13, Ubuntu 24.04, Rocky 9, Alpine 3.20, Amazon Linux 2 (sysstat 10.1.5~12.7.5) 에서
 * 볼륨에 dd oflag=direct 로 쓰며 찍은 iostat -x · -xk · -xm · -xz
 *  - 첫 보고는 부팅 뒤 평균, 그 뒤가 지금: 보고가 여럿이면 마지막을 본다
 *  - 칸이 바뀌었다 (시험한 것: 10.1.5 는 옛 칸, 12.5.4 부터 새 칸): 새 칸은 「Device」 r/s rkB/s … r_await rareq-sz … aqu-sz %util (+ d/s·f/s).
 *    옛 칸(10.1.5)은 「Device:」 rrqm/s wrqm/s r/s w/s rkB/s wkB/s avgrq-sz avgqu-sz await r_await w_await svctm %util
 *  - -m 이면 rMB/s·wMB/s
 *  - %util 은 100 을 넘을 수 있다 (virtio·NVMe 는 요청을 동시에 처리: 150.6 이 찍힘). 포화의 잣대가 아니다
 */
import type { Hint } from './gclog';

export type IoDev = { name: string; rs: number; ws: number; rBps: number; wBps: number; rAwait: number | null; wAwait: number | null; queue: number | null; util: number | null };
export type Iostat = { reports: number; cpu: { user: number; system: number; iowait: number; steal: number; idle: number } | null; devices: IoDev[]; cpus: number | null; old: boolean };

export function isIostat(text: string): boolean {
	const t = text.slice(0, 5000);
	return /^Device:?\s+(?:rrqm\/s\s+wrqm\/s\s+)?r\/s\s/m.test(t) && /\b(?:%util|util)\s*$/m.test(t);
}

const num = (s: string | undefined) => (s === undefined || s === '' ? null : Number(s.replace(',', '.')));

export function parseIostat(text: string): Iostat | null {
	const lines = text.split(/\r?\n/).filter((l) => l.length <= 2000);
	const cpus = num(/\((\d+) CPU\)/.exec(lines.slice(0, 5).join('\n'))?.[1]);
	// 보고 하나 = avg-cpu 줄 + Device 표 (-d 면 avg-cpu 가 없음)
	type Rep = { cpu: Iostat['cpu']; devices: IoDev[]; old: boolean };
	const reps: Rep[] = [];
	let cpu: Iostat['cpu'] = null;
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (/^avg-cpu:\s+%user/.test(l)) {
			const h = l.replace(/^avg-cpu:\s+/, '').trim().split(/\s+/);
			const v = (lines[i + 1] ?? '').trim().split(/\s+/).map(num);
			const g = (k: string) => v[h.indexOf(k)] ?? 0;
			cpu = { user: g('%user')!, system: g('%system')!, iowait: g('%iowait')!, steal: g('%steal')!, idle: g('%idle')! };
			continue;
		}
		if (!/^Device:?\s+/.test(l)) continue;
		const cols = l.trim().split(/\s+/).slice(1);
		const at = (k: string) => cols.indexOf(k);
		const scale = at('rMB/s') >= 0 ? 1024 ** 2 : at('rkB/s') >= 0 ? 1024 : at('rsec/s') >= 0 ? 512 : 1;
		const rb = [at('rMB/s'), at('rkB/s'), at('rsec/s')].find((x) => x >= 0) ?? -1;
		const wb = [at('wMB/s'), at('wkB/s'), at('wsec/s')].find((x) => x >= 0) ?? -1;
		const devices: IoDev[] = [];
		for (let j = i + 1; j < lines.length && lines[j].trim(); j++) {
			const p = lines[j].trim().split(/\s+/);
			if (p.length !== cols.length + 1) break;
			const v = p.slice(1).map(num);
			if (v.some((x) => x === null || Number.isNaN(x))) break;
			const g = (k: number) => (k >= 0 ? v[k] : null);
			const aw = g(at('await'));
			devices.push({
				name: p[0],
				rs: g(at('r/s')) ?? 0,
				ws: g(at('w/s')) ?? 0,
				rBps: rb >= 0 ? v[rb]! * scale : 0,
				wBps: wb >= 0 ? v[wb]! * scale : 0,
				rAwait: g(at('r_await')) ?? aw,
				wAwait: g(at('w_await')) ?? aw,
				queue: g(at('aqu-sz')) ?? g(at('avgqu-sz')),
				util: g(at('%util'))
			});
			i = j;
		}
		reps.push({ cpu, devices, old: at('aqu-sz') < 0 });
		cpu = null;
	}
	if (!reps.length) return null;
	const last = reps[reps.length - 1];
	return { reports: reps.length, cpu: last.cpu, devices: last.devices, cpus, old: last.old };
}

export const busy = (d: IoDev) => d.rs + d.ws > 0;
const r1 = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
export const fmtRate = (b: number) => (b >= 1024 ** 3 ? `${r1(b / 1024 ** 3)} GiB/s` : b >= 1024 ** 2 ? `${r1(b / 1024 ** 2)} MiB/s` : `${r1(b / 1024)} KiB/s`);

export function iostatHints(s: Iostat): Hint[] {
	const out: Hint[] = [];
	if (s.reports === 1) out.push({ level: 'info', title: '보고가 하나뿐: 부팅 뒤 평균입니다', body: '「iostat -x 1 3」 처럼 간격과 횟수를 주면 둘째 보고부터 지금 상태가 나옵니다. 마지막 보고를 봅니다.' });
	for (const d of s.devices.filter(busy)) {
		const worst = Math.max(d.rAwait ?? 0, d.wAwait ?? 0);
		if (worst >= 20) out.push({ level: worst >= 100 ? 'error' : 'warning', title: `${d.name}: 요청 하나에 ${r1(worst)}ms (r_await ${r1(d.rAwait ?? 0)} · w_await ${r1(d.wAwait ?? 0)})`, body: 'await 는 큐에서 기다린 시간까지 더한 응답 시간입니다. SSD 는 보통 1ms 안, HDD 는 10ms 언저리입니다. 클라우드 디스크라면 IOPS·처리량 한도(EBS gp3 기본 3000 IOPS)에 걸렸는지 보세요.' });
		if (d.util !== null && d.util >= 90) out.push({ level: 'info', title: `${d.name}: %util ${r1(d.util)}`, body: '%util 은 장치가 하나라도 요청을 처리한 시간의 비율이라, 요청을 동시에 여럿 처리하는 SSD·NVMe·클라우드 디스크는 100% 여도(넘어도) 여유가 있을 수 있습니다. 포화는 await 가 늘어나는지로 보세요.' });
	}
	if (s.cpu && s.cpu.iowait >= 20) out.push({ level: s.cpu.iowait >= 40 ? 'error' : 'warning', title: `iowait ${r1(s.cpu.iowait)}%`, body: 'CPU 가 디스크를 기다리며 노는 비율입니다. 위 표에서 await 가 큰 장치를 보세요.' });
	if (s.cpu && s.cpu.steal >= 10) out.push({ level: 'warning', title: `steal ${r1(s.cpu.steal)}%`, body: '가상 머신에서 호스트가 이 VM 에 CPU 를 못 준 비율입니다.' });
	out.push({ level: 'info', title: '컨테이너 안에서 찍었다면 호스트(VM)의 장치입니다', body: 'iostat 는 /proc/diskstats 를 읽어 cgroup 몫을 모릅니다. 컨테이너가 쓰는 양은 docker stats 의 BLOCK I/O 로 보세요.' });
	return out;
}
