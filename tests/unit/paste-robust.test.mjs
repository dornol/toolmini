import { it } from 'vitest';
// 진단 탭 밖의 붙여 넣기 도구도 덜 붙인 입력에 죽지 않는다 (diag-robust.test.mjs 와 같은 변형): 정답 자료 폴더의 출력 파일마다
// 자르고·빼고·섞어서 그 도구의 파서 → 분석 → 알림까지 부른다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeVariants, ODD } from './fuzz.mjs';
import * as gc from '../../src/lib/gclog.ts';
import * as histo from '../../src/lib/histo.ts';
import * as applog from '../../src/lib/applog.ts';
import * as access from '../../src/lib/accesslog.ts';
import * as metrics from '../../src/lib/metrics.ts';
import * as jvm from '../../src/lib/jvmtrace.ts';
import * as deps from '../../src/lib/deps.ts';
import * as jstat from '../../src/lib/jstat.ts';
import * as hserr from '../../src/lib/hserr.ts';
import * as explain from '../../src/lib/explain.ts';
import * as locks from '../../src/lib/locks.ts';
import * as nginx from '../../src/lib/nginxconf.ts';
import * as dstats from '../../src/lib/dockerstats.ts';
import * as k8spod from '../../src/lib/k8spod.ts';
import * as heap from '../../src/lib/heapinfo.ts';
import * as nmt from '../../src/lib/nmt.ts';
import * as jflags from '../../src/lib/jvmflags.ts';
import * as jver from '../../src/lib/javaversion.ts';

const TOOLS = {
	gc: (t) => {
		const l = gc.parseGcLog(t);
		const s = gc.summarize(l);
		gc.hints(l, s);
		gc.groups(l);
	},
	histo: (t) => {
		const s = histo.parseHistos(t);
		s.forEach(histo.inspect);
		if (s.length > 1) histo.compare(s);
	},
	applog: (t) => applog.analyze(applog.parse(t)),
	accesslog: (t) => access.analyze(access.parseLog(t)),
	metrics: (t) => (metrics.analyze(t), metrics.analyze(t, t), metrics.catalog(metrics.parse(t))),
	jvm: (t) => {
		for (const d of jvm.parseDumps(t)) {
			jvm.dumpHints(d);
			jvm.pools(d);
			jvm.sameStacks(d);
			jvm.locks(d);
			jvm.deadlocks(d);
			jvm.stateCounts(d);
		}
		const ex = jvm.parseTraces(t);
		jvm.groupTraces(ex);
		ex.forEach((e) => (jvm.traceHints(e), jvm.causeChain(e)));
	},
	deps: (t) => {
		const p = deps.parse(t);
		for (const tree of p.trees ?? []) deps.analyze(tree, p.tool);
	},
	jstat: (t) => {
		const j = jstat.parseJstat(t);
		if (j) jstat.summarize(j);
	},
	hserr: (t) => {
		const h = hserr.parseHsErr(t);
		hserr.summaryText(h, hserr.analyzeHsErr(h));
	},
	explain: (t) => {
		const p = explain.parseExplain(t);
		explain.hints(p);
		explain.allNodes(p);
	},
	locks: (t) => locks.analyze(t),
	'docker-stats': (t) => dstats.summaryText(dstats.analyze(dstats.parseStats(t))),
	k8s: (t) => k8spod.analyze(t),
	heapinfo: (t) => {
		const h = heap.parseHeapInfo(t);
		if (h) heap.heapHints(h);
	},
	nmt: (t) => {
		const n = nmt.parseNmt(t);
		if (n) nmt.nmtHints(n);
	},
	jvmflags: (t) => jflags.JDKS.forEach((j) => jflags.analyze(t, j)),
	javaversion: (t) => jver.parseJavaVersion(t)
};

const FIX = new URL('../fixtures/', import.meta.url);
const files = (dir) =>
	fs
		.readdirSync(new URL(dir + '/', FIX), { recursive: true })
		.map((f) => path.join(dir, f))
		.filter((f) => fs.statSync(new URL(f, FIX)).isFile() && !/\.(sh|py|java|c|cpp|mjs|js|sql|zip|jar|gz|png|dmp|class|bin|hprof)$/.test(f) && fs.statSync(new URL(f, FIX)).size < 300_000);
const ALL = Object.keys(TOOLS).flatMap((k) => files(k).map((f) => [k, f, fs.readFileSync(new URL(f, FIX), 'utf8')]));
const variants = makeVariants();
// 읽을 수 없는 입력은 일부러 안내 문장을 담은 오류를 던지는 도구가 있다: 화면이 그 문장을 보여 준다. TypeError·RangeError 같은 버그만 실패
function safe(f, t) {
	try {
		f(t);
	} catch (e) {
		// GcLogError·ExplainError 처럼 도구가 만든 오류 (또는 Error) 에 한글 안내가 있으면 의도한 것
		if (e instanceof Error && ![TypeError, RangeError, ReferenceError, SyntaxError].some((C) => e instanceof C) && /[가-힣]/.test(e.message)) return;
		throw e;
	}
}

it('붙여 넣기 도구 열아홉의 정답 자료를 자르고·빼고·섞어도 파서·분석·알림이 예외를 내지 않는다', () => {
	assert.ok(ALL.length >= 400, String(ALL.length));
	for (const [k, f, text] of ALL)
		for (const [i, v] of variants(text).entries()) assert.doesNotThrow(() => safe(TOOLS[k], v), `${f} #${i}: ${JSON.stringify(v.slice(0, 80))}`);
});

it('다른 도구의 자료나 이상한 글자를 넣어도 예외 없이 끝난다', () => {
	const others = Object.keys(TOOLS).map((k) => ALL.find(([kk]) => kk === k)?.[2] ?? '');
	for (const k of Object.keys(TOOLS)) for (const t of [...others, ...ODD]) assert.doesNotThrow(() => safe(TOOLS[k], t), `${k} ← ${JSON.stringify(t.slice(0, 60))}`);
});
