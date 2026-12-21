// ref.json(Python)·ours.json(accesslog.ts)·goaccess.json 을 맞춰 요약 → summary.json: node compare.mjs <폴더>
import fs from 'node:fs';
const d = process.argv[2];
const r = JSON.parse(fs.readFileSync(`${d}/ref.json`, 'utf8'));
const o = JSON.parse(fs.readFileSync(`${d}/ours.json`, 'utf8'));
const g = JSON.parse(fs.readFileSync(`${d}/goaccess.json`, 'utf8'));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const epDiff = Object.keys(r.endpoints).filter((k) => !eq(r.endpoints[k], o.endpoints[k]));
const ipDiff = Object.keys(r.ips).filter((k) => !eq({ count: r.ips[k].count, peakPerSec: r.ips[k].peakPerSec }, o.ips[k]));
const gaStatus = {};
for (const grp of g.status_codes.data) for (const it of grp.items ?? []) gaStatus[it.data.split(' ')[0]] = it.hits.count;
const summary = {
	lines: r.count,
	parsed: { format: o.format, rtUnit: o.rtUnit, skipped: o.skipped },
	sameAsPython: {
		count: r.count === o.count, statusClass: eq(r.statusClass, o.statusClass), statuses: eq(r.statuses, o.statuses), rt: eq(r.rt, o.rt), bytes: r.bytes === o.bytes,
		buckets: eq([r.bucketSec, r.buckets], [o.bucketSec, o.buckets]), endpoints: Object.keys(r.endpoints).length === Object.keys(o.endpoints).length && !epDiff.length, ips: Object.keys(r.ips).length === Object.keys(o.ips).length && !ipDiff.length
	},
	endpoints: Object.keys(o.endpoints).length,
	monitorIp: { ...o.ips['10.0.0.9'], seconds: r.ips['10.0.0.9'].seconds },
	goaccess: { total: g.general.total_requests, failed: g.general.failed_requests, statusesSame: eq(gaStatus, r.statuses), maxSec: g.requests.metadata.maxts.max.value / 1e6 },
	statuses: o.statuses, rt: o.rt, findings: o.findings
};
fs.writeFileSync(`${d}/summary.json`, JSON.stringify(summary, null, 1) + '\n');
