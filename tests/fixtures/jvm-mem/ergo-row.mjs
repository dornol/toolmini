// ergo.txt 한 줄을 jvm.ts ergonomics() 입력으로 바꿔 돌린 결과와 실측값 (단위·Docker 테스트가 같이 씀)
import * as J from '../../../src/lib/jvm.ts';

export function ergoRow(l, host, hostCpus) {
	const [jdk, mem, cpus, opts, max, init, gc, coops, cpu] = l.split('|');
	const pct = (k) => {
		const m = new RegExp(`-XX:${k}=(\\d+)`).exec(opts);
		return m ? Number(m[1]) : null;
	};
	const r = J.ergonomics({
		jdk: Number(jdk),
		mem: mem === '-' ? null : J.parseMem(mem),
		host,
		cpus: cpus === '-' ? null : Number(cpus),
		hostCpus,
		maxRamPct: pct('MaxRAMPercentage'),
		minRamPct: pct('MinRAMPercentage'),
		initialRamPct: pct('InitialRAMPercentage'),
		gc: /UseZGC/.test(opts) ? 'Z' : /UseParallelGC/.test(opts) ? 'Parallel' : /UseG1GC/.test(opts) ? 'G1' : 'auto'
	});
	return { tag: `${jdk} -m ${mem} --cpus ${cpus} ${opts}`, want: [max, init, gc, coops, cpu].join('|'), got: [r.maxHeap, r.initialHeap, r.gc, r.compressedOops, r.cpuCount].join('|') };
}
