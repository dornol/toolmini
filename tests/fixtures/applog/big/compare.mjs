// applog.ts 로 gen.py 의 로그를 분석해 정답(truth.json)과 맞춘다 → summary.json: jiti compare.mjs <로그> <정답 json> <출력 json>
import fs from 'node:fs';
import { parse, analyze } from '../../../../src/lib/applog.ts';

const [log, truthFile, outFile] = process.argv.slice(2);
const T = JSON.parse(fs.readFileSync(truthFile, 'utf8'));
const p = parse(fs.readFileSync(log, 'utf8'));
const a = analyze(p);
const eq = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)));
const levels = sortObj(Object.fromEntries(Object.entries(a.counts).filter(([, v]) => v)));
const loggers = sortObj(Object.fromEntries(a.loggers.map((l) => [l.name, { count: l.count, error: l.error, warn: l.warn }])));
const messages = sortObj(Object.fromEntries(a.messages.filter((m) => m.level !== 'ERROR').map((m) => [`${m.level}|${m.logger}|${m.template}`, m.count])));
// 예외 묶음: 맨 위 프레임으로 정답 이름에 맞춤
const excName = (g) => (g.exc.frames[0]?.method === 'reserveBulk' ? 'stock-bulk' : g.exc.type.endsWith('PaymentException') ? 'pay-timeout' : 'stock');
const exceptions = sortObj(Object.fromEntries(a.exceptions.map((g) => [excName(g), g.count])));
const traces = sortObj(Object.fromEntries(a.traces.map((t) => [t.id, [t.count, t.errors]])));
const iso = (t) => new Date(t).toISOString();
const summary = {
	entries: p.entries.length,
	same: {
		entries: p.entries.length === T.entries,
		levels: eq(levels, sortObj(T.levels)),
		loggers: eq(loggers, sortObj(T.loggers)),
		messages: eq(messages, sortObj(T.messages)),
		exceptions: eq(exceptions, sortObj(T.exceptions)) && a.exceptions.length === 3,
		withStack: a.withStack === T.withStack,
		traces: eq(traces, T.traces),
		range: iso(a.from) === T.from && iso(a.to) === T.to,
		buckets: a.buckets.reduce((s, b) => s + b.total, 0) === T.entries && a.buckets.reduce((s, b) => s + b.error, 0) === T.levels.ERROR
	},
	bucketSec: a.bucketSec,
	buckets: a.buckets.length,
	exceptionRoots: a.exceptions.map((g) => `${g.count} ${g.root.type}`),
	traceCount: a.traces.length,
	tracesWithErrors: a.traces.filter((t) => t.errors).length
};
fs.writeFileSync(outFile, JSON.stringify(summary, null, 1) + '\n');
