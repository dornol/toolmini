import { it } from 'vitest';
// JVM 옵션 풀이: (0) 컨테이너 한도에서 고른 힙·GC(mem.json), (1) Temurin JDK 8·11·17·21·25 에서 옵션마다 다시 돌려 저장한 판정(matrix.json)과 같은지
//              (2) 앱이 JDK 8 시절 옵션을 고친 결과가 그 JDK 에서 실제로 뜨고 「곧 없어짐·무시」 경고가 없는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as J from '../../src/lib/jvmflags.ts';

const FX = new URL('../fixtures/jvmflags/', import.meta.url).pathname;

it('다시 돌린 판정이 저장본과 같다 (옵션 106줄 × JDK 5개)', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-jvmflags-'));
	execFileSync('sh', [path.join(FX, 'make.sh')], { env: { ...process.env, JVMFLAGS_OUT: out }, stdio: 'ignore' });
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'matrix.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(FX, 'matrix.json'), 'utf8')));
}, 1800000);

it('컨테이너 메모리·CPU 한도에서 고른 힙·GC 를 다시 뽑아도 저장본(mem.json)과 같다 (JDK 5개 × 메모리 10가지 × CPU 2 × 옵션 8묶음)', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-jvmmem-'));
	execFileSync('sh', [path.join(FX, 'make-mem.sh')], { env: { ...process.env, JVMFLAGS_OUT: out }, stdio: 'ignore' });
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'mem.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(FX, 'mem.json'), 'utf8')));
}, 3600000);

it('힙 밖 기본값·GC 자료 크기를 다시 재도 저장본(native.json)과 같다 (JDK 5개 × 옵션 7묶음 × 힙 4가지, CPU 2개)', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-jvmnative-'));
	execFileSync('sh', [path.join(FX, 'make-native.sh')], { env: { ...process.env, JVMFLAGS_OUT: out }, stdio: 'ignore' });
	const strip = (rows) => rows.map(({ codeNmt, ...r }) => r); // 코드 캐시 NMT 는 malloc 이 섞여 돌릴 때마다 조금 다르다: 표에 싣지 않는다
	assert.deepEqual(strip(JSON.parse(fs.readFileSync(path.join(out, 'native.json'), 'utf8'))), strip(JSON.parse(fs.readFileSync(path.join(FX, 'native.json'), 'utf8'))));
}, 3600000);

// 실제로 쓰이던 모양의 JDK 8 시절 옵션 (이름·경로는 시험용)
const OLD = [
	'-server -Xms2g -Xmx2g -XX:PermSize=128m -XX:MaxPermSize=256m -XX:+UseConcMarkSweepGC -XX:+UseParNewGC -XX:CMSInitiatingOccupancyFraction=70 -XX:+UseCMSInitiatingOccupancyOnly -XX:+CMSClassUnloadingEnabled -XX:+PrintGCDetails -XX:+PrintGCDateStamps -Xloggc:/tmp/gc.log -XX:+UseGCLogFileRotation -XX:NumberOfGCLogFiles=5 -XX:GCLogFileSize=10m -XX:+AggressiveOpts -XX:+UseBiasedLocking -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/tmp',
	'-Xmx1g -XX:+UseParallelGC -XX:+UseParallelOldGC -XX:+PrintGC -XX:+PrintGCTimeStamps -XX:+PrintTenuringDistribution -XX:+PrintGCApplicationStoppedTime -XX:+PrintHeapAtGC -XX:+PrintAdaptiveSizePolicy -Xloggc:/tmp/gc-%t.log -XX:+UseFastAccessorMethods -XX:+UseStringCache -d64',
	'-Xmx512m -XX:+UseG1GC -XX:+UseAppCDS -XX:+FlightRecorder -Xverify:none --illegal-access=permit -XX:+UseZGC -XX:+ZGenerational -XX:+ScavengeBeforeFullGC -XX:+UseCompressedClassPointers',
	'-Xmx256m -Xmx768m -XX:+UseZGC --add-opens java.base/java.lang=ALL-UNNAMED -XX:+EnableDynamicAgentLoading'
];

it('JDK 8 시절 옵션 4묶음을 JDK 8·11·17·21·25 용으로 고치면: 그 JDK 에서 실제로 뜨고, 「곧 없어짐·무시」 경고가 없다', () => {
	const cases = [];
	for (const o of OLD) for (const jdk of J.JDKS) cases.push({ jdk, o, fixed: J.fixFor(J.parseFlags(o), jdk).args.join(' ') });
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-jvmfix-'));
	for (const jdk of J.JDKS) fs.writeFileSync(path.join(dir, `${jdk}.txt`), cases.filter((c) => c.jdk === jdk).map((c) => c.fixed).join('\n') + '\n');
	const got = {};
	for (const jdk of J.JDKS) {
		const r = spawnSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '-v', `${dir}:/c:ro`, `eclipse-temurin:${jdk}-jdk`, 'sh', '-c', `while IFS= read -r l; do if java $l -version >/tmp/o 2>&1; then printf 'ok\\t%s\\n' "$(grep -m1 -iE 'warning|deprecated|ignoring|obsolete' /tmp/o)"; else printf 'error\\t%s\\n' "$(grep -v '^\\s*$' /tmp/o | head -2 | tr '\\n' ' ')"; fi; done < /c/${jdk}.txt`], { encoding: 'utf8' });
		assert.equal(r.status, 0, r.stderr);
		got[jdk] = r.stdout.trim().split('\n');
	}
	for (const jdk of J.JDKS) {
		cases.filter((c) => c.jdk === jdk).forEach((c, i) => {
			const [status, msg = ''] = got[jdk][i].split('\t');
			assert.equal(status, 'ok', `JDK ${jdk}: ${c.fixed}\n${msg}`);
			assert.ok(!msg || J.warnKind(msg) === 'other', `JDK ${jdk}: ${c.fixed}\n${msg}`);
		});
	}
}, 1800000);
