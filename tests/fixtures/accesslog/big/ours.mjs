// accesslog.ts 로 같은 로그를 분석해 ref.py 와 같은 꼴의 json 으로: jiti ours.mjs <로그> <출력 json>
import fs from 'node:fs';
import { parseLog, analyze } from '../../../../src/lib/accesslog.ts';

const p = parseLog(fs.readFileSync(process.argv[2], 'utf8'));
const a = analyze(p);
const sc = Object.fromEntries(Object.entries(a.statusClass).filter(([, v]) => v));
fs.writeFileSync(
	process.argv[3],
	JSON.stringify({
		format: p.format, rtUnit: p.rtUnit, skipped: p.skipped.length,
		count: a.count, statusClass: sc,
		statuses: Object.fromEntries(a.statuses.map((s) => [String(s.code), s.count])),
		endpoints: Object.fromEntries(a.endpoints.map((e) => [e.key, { count: e.count, s4: e.s4, s5: e.s5, bytes: e.bytes, p50: e.p50, p95: e.p95, p99: e.p99, max: e.max }]).sort((x, y) => (x[0] < y[0] ? -1 : 1))),
		ips: Object.fromEntries(a.ips.map((i) => [i.ip, { count: i.count, peakPerSec: i.peakPerSec }]).sort((x, y) => (x[0] < y[0] ? -1 : 1))),
		rt: a.rt, bytes: a.bytes, bucketSec: a.bucketSec,
		buckets: Object.fromEntries(a.buckets.map((b) => [String(b.t), b.n])),
		findings: a.findings.map((f) => `[${f.level}] ${f.title}`)
	})
);
