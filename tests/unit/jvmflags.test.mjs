import { it } from 'vitest';
// JVM 옵션 풀이 (src/lib/jvmflags.ts). 정답은 Temurin JDK 8·11·17·21·25 에서 `java <옵션> -version` 을 실제로 돌린 결과
// (tests/fixtures/jvmflags/matrix.json — make.sh, Docker 시험 jvmflags 가 다시 만들어 맞춘다)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as J from '../../src/lib/jvmflags.ts';
import { MATRIX } from '../../src/lib/jvmflags-data.ts';

const M = JSON.parse(fs.readFileSync(new URL('../fixtures/jvmflags/matrix.json', import.meta.url), 'utf8'));
const line = (l) => J.parseFlags(l);
// 실제 JVM: ok·warn 이면 뜬다, error 면 뜨지 않는다
const realStarts = (cell) => cell[0] !== 'error';
// 앱: 옵션마다 그 JDK 판정에 오류가 없고, 옵션끼리 검사에도 오류가 없으면 뜬다
const appStarts = (l, jdk) => {
	const fs_ = line(l);
	return !fs_.some((f) => J.verdict(f, jdk, fs_).status === 'error') && !J.crossChecks(fs_, jdk).some((i) => i.level === 'error');
};

it('판정 표(jvmflags-data.ts)는 matrix.json 을 그대로 옮긴 것: 옵션 하나인 줄은 모두 같은 상태·문구 (97개 × JDK 5개)', () => {
	let n = 0;
	for (const [l, r] of Object.entries(M)) {
		const fs_ = line(l);
		if (fs_.length !== 1) continue;
		for (const jdk of J.JDKS) {
			const v = J.verdict(fs_[0], jdk);
			assert.deepEqual([v.status, v.msg, v.known], [r[jdk][0], r[jdk][1], true], `${l} @ JDK ${jdk}`);
			n++;
		}
	}
	assert.ok(n >= 450, `${n}`);
	assert.equal(Object.keys(MATRIX).length, 97);
});

it('여러 옵션을 함께 넘긴 줄 (GC 둘·-Xms > -Xmx·ZGC 와 실험 옵션 순서·같은 옵션 두 번): 앱의 「뜬다/안 뜬다」가 실제 JVM 과 같다 — JDK 5개 모두', () => {
	let n = 0;
	for (const [l, r] of Object.entries(M)) {
		if (line(l).length < 2) continue;
		for (const jdk of J.JDKS) {
			assert.equal(appStarts(l, jdk), realStarts(r[jdk]), `${l} @ JDK ${jdk}: 실제 ${r[jdk].join(' ')}`);
			n++;
		}
	}
	assert.ok(n >= 50, `${n}`);
});

it('옵션끼리: GC 둘은 JDK 8 「Conflicting collector combinations」·9+ 「Multiple garbage collectors selected」, -Xms > -Xmx 는 실제 오류 문구 그대로', () => {
	const gc = J.crossChecks(line('-XX:+UseG1GC -XX:+UseParallelGC'), 17).find((i) => i.level === 'error');
	assert.match(gc.msg, /G1 · Parallel/);
	assert.match(gc.msg, new RegExp(M['-XX:+UseG1GC -XX:+UseParallelGC'][17][1].replace('Error occurred during initialization of VM ', '')));
	assert.match(J.crossChecks(line('-XX:+UseG1GC -XX:+UseParallelGC'), 8)[0].msg, /Conflicting collector combinations/);
	assert.ok(M['-XX:+UseG1GC -XX:+UseParallelGC'][8][1].startsWith('Conflicting collector combinations'));
	const heap = J.crossChecks(line('-Xms1g -Xmx512m'), 21).find((i) => i.level === 'error');
	assert.ok(heap.msg.endsWith(M['-Xms1g -Xmx512m'][21][1].replace('Error occurred during initialization of VM ', '')));
	// 같은 GC 를 두 번·Parallel 과 ParallelOld 는 GC 하나
	assert.deepEqual(J.crossChecks(line('-XX:+UseG1GC -XX:+UseG1GC'), 17).filter((i) => i.level === 'error'), []);
	assert.deepEqual(J.crossChecks(line('-XX:+UseParallelGC -XX:+UseParallelOldGC'), 8).filter((i) => i.level === 'error'), []);
	// 끈 GC(-XX:-UseG1GC)는 고른 것이 아니다
	assert.deepEqual(J.crossChecks(line('-XX:-UseG1GC -XX:+UseParallelGC'), 17).filter((i) => i.level === 'error'), []);
});

it('같은 옵션 두 번은 마지막이, -Xmx 와 MaxRAMPercentage 는 -Xmx 가 이긴다 — 실제 JVM 의 MaxHeapSize 와 같은 값', () => {
	const a = line('-Xmx256m -Xmx1g -XX:+PrintCommandLineFlags');
	assert.equal(J.sizeBytes(J.effective(a).get('Xmx').value), M['-Xmx256m -Xmx1g -XX:+PrintCommandLineFlags'][17][2]);
	assert.match(J.crossChecks(a, 17).find((i) => i.level === 'warn').msg, /마지막\(-Xmx1g\)이 이긴다/);
	const b = line('-Xmx512m -XX:MaxRAMPercentage=75.0 -XX:+PrintCommandLineFlags');
	for (const jdk of J.JDKS) assert.equal(J.sizeBytes(J.effective(b).get('Xmx').value), M['-Xmx512m -XX:MaxRAMPercentage=75.0 -XX:+PrintCommandLineFlags'][jdk][2]);
	assert.match(J.crossChecks(b, 17).map((i) => i.msg).join('\n'), /-Xmx 가 이긴다/);
	// 같은 값 두 번은 알리지 않는다
	assert.deepEqual(J.crossChecks(line('-Xmx1g -Xmx1g'), 17), []);
});

it('실험 옵션: JDK 11 의 ZGC 는 -XX:+UnlockExperimentalVMOptions 가 앞에 있어야 뜬다 (뒤에 두면 실제로도 「The unlock option must precede」)', () => {
	const before = line('-XX:+UnlockExperimentalVMOptions -XX:+UseZGC');
	const after = line('-XX:+UseZGC -XX:+UnlockExperimentalVMOptions');
	assert.equal(J.verdict(before[1], 11, before).status, 'ok');
	const v = J.verdict(after[0], 11, after);
	assert.equal(v.status, 'error');
	assert.match(v.msg, /앞에 와야/);
	assert.match(M['-XX:+UseZGC -XX:+UnlockExperimentalVMOptions'][11][1], /must precede/);
	// 실험 옵션 없이: 실제 오류 문구 그대로
	assert.match(J.verdict(line('-XX:+UseZGC')[0], 11).msg, /is experimental and must be enabled/);
	assert.equal(J.verdict(line('-XX:+UseZGC')[0], 17).status, 'ok');
});

it('경고의 종류: 곧 없어짐 / 이미 없어져 무시 / 그 밖(환경·권고)', () => {
	assert.equal(J.warnKind(M['-XX:+UseConcMarkSweepGC'][11][1]), 'deprecated');
	assert.equal(J.warnKind(M['-XX:PermSize=128m'][8][1]), 'ignored');
	assert.equal(J.warnKind(M['--illegal-access=permit'][17][1]), 'ignored');
	assert.equal(J.warnKind(M['-XX:+UseZGC -XX:+ZGenerational'][25][1]), 'ignored');
	assert.equal(J.warnKind(M['-XX:+UseNUMA'][25][1]), 'other');
	assert.equal(J.warnKind(M['-XX:+UseEpsilonGC'][21]?.[1] ?? 'Consider setting -Xms equal to -Xmx'), 'other');
	// 표에 있는 경고는 모두 셋 중 하나로 나뉘고, 곧 없어짐·무시가 대부분
	const kinds = Object.values(M).flatMap((r) => Object.values(r).filter((c) => c[0] === 'warn').map((c) => J.warnKind(c[1])));
	assert.ok(kinds.filter((k) => k !== 'other').length > kinds.length * 0.8, JSON.stringify(kinds));
});

it('명령 줄 꺼내기: java … -jar app.jar 인자, 메인 클래스, 따옴표·\\ 줄 이음, JAVA_OPTS=, Dockerfile ENTRYPOINT [...], --add-opens 두 낱말, K8s value:', () => {
	const keys = (t) => J.parseFlags(t).map((f) => f.raw);
	assert.deepEqual(keys('java -Xmx512m -XX:+UseG1GC -jar app.jar --server.port=8080 -Xmx9g'), ['-Xmx512m', '-XX:+UseG1GC']);
	assert.deepEqual(keys('/opt/java/bin/java -Xms1g -cp app.jar com.acme.Main -Xmx2g'), ['-Xms1g']);
	assert.deepEqual(keys('java \\\n  -Xmx1g \\\n  "-XX:OnOutOfMemoryError=kill -9 %p" \\\n  -jar app.jar'), ['-Xmx1g', '-XX:OnOutOfMemoryError=kill -9 %p']);
	assert.deepEqual(keys('JAVA_OPTS="-Xmx768m -XX:MaxMetaspaceSize=256m"'), ['-Xmx768m', '-XX:MaxMetaspaceSize=256m']);
	assert.deepEqual(keys('export JAVA_TOOL_OPTIONS=\'-XX:MaxRAMPercentage=75 -Dfile.encoding=UTF-8\''), ['-XX:MaxRAMPercentage=75', '-Dfile.encoding=UTF-8']);
	assert.deepEqual(keys('ENTRYPOINT ["java", "-XX:+UseZGC", "-Xss512k", "-jar", "/app.jar"]'), ['-XX:+UseZGC', '-Xss512k']);
	assert.deepEqual(keys('java --add-opens java.base/java.lang=ALL-UNNAMED -Xmx1g -jar a.jar'), ['--add-opens=java.base/java.lang=ALL-UNNAMED', '-Xmx1g']);
	assert.deepEqual(keys('- name: JAVA_OPTS\n  value: "-Xmx512m -XX:+ExitOnOutOfMemoryError"'), ['-Xmx512m', '-XX:+ExitOnOutOfMemoryError']);
	assert.deepEqual(keys('environment:\n  JAVA_TOOL_OPTIONS: -XX:MaxRAMPercentage=75 -XX:+UseG1GC'), ['-XX:MaxRAMPercentage=75', '-XX:+UseG1GC']);
	assert.deepEqual(keys('# 주석\n-Xmx1g\n\n-XX:+UseG1GC'), ['-Xmx1g', '-XX:+UseG1GC']);
	// docker·podman·kubectl 의 옵션(--memory · --cpus · -e · -p · --image)은 JVM 옵션이 아니다: 환경 변수 값과 java 뒤만
	assert.deepEqual(keys("docker run --memory=128m --cpus=2 -e JAVA_OPTS='-XX:MaxRAMPercentage=75.0' app"), ['-XX:MaxRAMPercentage=75.0']);
	assert.deepEqual(keys('docker run -m 512m --rm -p 8080:8080 eclipse-temurin:21 java -Xmx256m -jar app.jar --port 1'), ['-Xmx256m']);
	assert.deepEqual(keys('kubectl run x --image=app --env="JAVA_TOOL_OPTIONS=-Xmx1g -XX:+UseG1GC"'), ['-Xmx1g', '-XX:+UseG1GC']);
	assert.deepEqual(keys('sudo podman run -e JAVA_OPTS="-Xms1g -Xmx1g" app'), ['-Xms1g', '-Xmx1g']);
	assert.deepEqual(keys('docker run --memory=1g app'), []);
	// 옵션 하나: 열쇠·켜고 끔·값
	assert.deepEqual(J.parseFlag('-XX:-UseBiasedLocking'), { raw: '-XX:-UseBiasedLocking', key: 'XX:UseBiasedLocking', on: false, index: 0 });
	assert.deepEqual(J.parseFlag('-Xss1m'), { raw: '-Xss1m', key: 'Xss', value: '1m', index: 0 });
	assert.equal(J.parseFlag('-Xloggc:/var/log/gc-%t.log').value, '/var/log/gc-%t.log');
	assert.equal(J.parseFlag('-verbose:gc').key, 'verbose:gc');
	assert.equal(J.parseFlag('-Dspring.profiles.active=prod').key, 'D:spring.profiles.active');
	assert.equal(J.parseFlag('app.jar'), null);
});

it('크기 낱말: k·m·g·t·대소문자·소수·숫자만', () => {
	assert.deepEqual(['512m', '1g', '1G', '4k', '1048576', '1.5g', '2t', '', 'x', '1gb'].map(J.sizeBytes), [536870912, 1073741824, 1073741824, 4096, 1048576, 1610612736, 2199023255552, null, null, null]);
});

it('JDK 8 GC 로그 옵션 → -Xlog 하나 (자세히·나이·정지·힙·크기 조정, 파일·돌려 쓰기, 파일 없으면 stdout)', () => {
	const x = (t) => J.xlogFromLegacy(line(t));
	assert.equal(x('-XX:+PrintGCDetails -XX:+PrintGCDateStamps -Xloggc:/logs/gc.log -XX:+UseGCLogFileRotation -XX:NumberOfGCLogFiles=5 -XX:GCLogFileSize=20M'), '-Xlog:gc*:file=/logs/gc.log:time,uptime,level,tags:filecount=5,filesize=20m');
	assert.equal(x('-XX:+PrintGC'), '-Xlog:gc:stdout:time,uptime,level,tags');
	assert.equal(x('-XX:+PrintGCDetails -XX:+PrintTenuringDistribution -XX:+PrintGCApplicationStoppedTime -XX:+PrintHeapAtGC -XX:+PrintAdaptiveSizePolicy -Xloggc:gc.log'), '-Xlog:gc*,gc+age=trace,safepoint,gc+heap=debug,gc+ergo*=trace:file=gc.log:time,uptime,level,tags');
	// 돌려 쓰기를 켜지 않으면 파일 수·크기는 넣지 않는다 (JDK 8 도 무시)
	assert.equal(x('-Xloggc:gc.log -XX:NumberOfGCLogFiles=5'), '-Xlog:gc:file=gc.log:time,uptime,level,tags');
	assert.equal(x('-XX:-PrintGCDetails -Xmx1g'), null);
	assert.equal(x('-verbose:gc'), null);
});

const LEGACY = '-server -Xms2g -Xmx2g -XX:PermSize=128m -XX:MaxPermSize=256m -XX:+UseConcMarkSweepGC -XX:+UseParNewGC -XX:CMSInitiatingOccupancyFraction=70 -XX:+UseCMSInitiatingOccupancyOnly -XX:+CMSClassUnloadingEnabled -XX:+PrintGCDetails -XX:+PrintGCDateStamps -Xloggc:/tmp/gc.log -XX:+UseGCLogFileRotation -XX:NumberOfGCLogFiles=5 -XX:GCLogFileSize=10m -XX:+AggressiveOpts -XX:+UseBiasedLocking -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/tmp -Djava.security.egd=file:/dev/./urandom';

it('JDK 8 시절 옵션을 JDK 11·17·21·25 용으로: 바꾼 뒤에는 그 JDK 에서 오류·무시·곧 없어짐이 없다 (실제로 뜨는지는 Docker 시험)', () => {
	for (const jdk of [11, 17, 21, 25]) {
		const { args, changes } = J.fixFor(line(LEGACY), jdk);
		const fixed = line(args.join(' '));
		for (const f of fixed) {
			const v = J.verdict(f, jdk, fixed);
			assert.ok(v.status === 'ok' || J.warnKind(v.msg) === 'other', `${jdk}: ${f.raw} ${v.status} ${v.msg}`);
		}
		assert.deepEqual(J.crossChecks(fixed, jdk).filter((i) => i.level === 'error'), []);
		assert.ok(args.includes('-XX:MetaspaceSize=128m') && args.includes('-XX:MaxMetaspaceSize=256m') && args.includes('-XX:+UseG1GC'), args.join(' '));
		assert.ok(args.includes('-Xlog:gc*:file=/tmp/gc.log:time,uptime,level,tags:filecount=5,filesize=10m'), args.join(' '));
		// GC 로그 옵션 6개는 -Xlog 하나로, CMS 짝 옵션들은 빠진다
		assert.equal(args.filter((a) => a.startsWith('-Xlog:')).length, 1);
		assert.ok(!args.some((a) => /CMS|ParNew|PrintGC|Xloggc|GCLogFile|AggressiveOpts/.test(a)), args.join(' '));
		// 편향 잠금은 JDK 11 에서 아직 그대로 뜨고(실측 ok) 15 에서 사용 중단 → 17+ 에서만 뺀다
		assert.equal(args.includes('-XX:+UseBiasedLocking'), jdk === 11, `${jdk}: ${args.join(' ')}`);
		assert.equal(M['-XX:+UseBiasedLocking'][11][0], 'ok');
		assert.ok(changes.every((c) => c.why), JSON.stringify(changes));
		// 문제없는 옵션은 순서까지 그대로
		assert.deepEqual(args.filter((a) => ['-server', '-Xms2g', '-Xmx2g', '-XX:+HeapDumpOnOutOfMemoryError', '-XX:HeapDumpPath=/tmp', '-Djava.security.egd=file:/dev/./urandom'].includes(a)), ['-server', '-Xms2g', '-Xmx2g', '-XX:+HeapDumpOnOutOfMemoryError', '-XX:HeapDumpPath=/tmp', '-Djava.security.egd=file:/dev/./urandom']);
	}
	// JDK 8 로 고르면 이미 무시되는 PermGen 만 바꾸고 GC 로그·CMS 는 그대로
	const { args: a8 } = J.fixFor(line(LEGACY), 8);
	assert.ok(a8.includes('-XX:+UseConcMarkSweepGC') && a8.includes('-XX:+PrintGCDetails') && a8.includes('-XX:MetaspaceSize=128m') && !a8.some((a) => a.startsWith('-Xlog:')), a8.join(' '));
});

it('고친 옵션: 바꿀 것이 이미 있으면 넣지 않고(CMS → G1 인데 G1 이 있음), 같은 옵션 두 번은 마지막만, JDK 11 ZGC 는 실험 옵션을 앞에, JDK 8 의 --add-opens 는 뺀다', () => {
	assert.deepEqual(J.fixFor(line('-XX:+UseG1GC -XX:+UseConcMarkSweepGC'), 17).args, ['-XX:+UseG1GC']);
	assert.deepEqual(J.fixFor(line('-Xmx256m -Xmx1g'), 17).args, ['-Xmx1g']);
	assert.deepEqual(J.fixFor(line('-XX:+UseZGC -Xmx1g'), 11).args, ['-XX:+UnlockExperimentalVMOptions', '-XX:+UseZGC', '-Xmx1g']);
	assert.deepEqual(J.fixFor(line('-XX:+UnlockExperimentalVMOptions -XX:+UseZGC'), 11).args, ['-XX:+UnlockExperimentalVMOptions', '-XX:+UseZGC']);
	assert.deepEqual(J.fixFor(line('--add-opens java.base/java.lang=ALL-UNNAMED -Xmx1g'), 8).args, ['-Xmx1g']);
	assert.deepEqual(J.fixFor(line('--add-opens java.base/java.lang=ALL-UNNAMED -Xmx1g'), 17).args, ['--add-opens=java.base/java.lang=ALL-UNNAMED', '-Xmx1g']);
	// 23+ 의 ZGC 는 늘 세대 구분: 25 에서는 ZGenerational 을 뺀다, 21 에서는 그대로
	assert.deepEqual(J.fixFor(line('-XX:+UseZGC -XX:+ZGenerational'), 25).args, ['-XX:+UseZGC']);
	assert.deepEqual(J.fixFor(line('-XX:+UseZGC -XX:+ZGenerational'), 21).args, ['-XX:+UseZGC', '-XX:+ZGenerational']);
	// GC 를 둘 고르면 마지막 것만 (실제 JVM 은 뜨지 않는다), 바꾼 GC(CMS → G1)와 이미 있는 G1 은 하나로
	const two = J.fixFor(line('-XX:+UseG1GC -Xmx1g -XX:+UseZGC'), 17);
	assert.deepEqual(two.args, ['-Xmx1g', '-XX:+UseZGC']);
	assert.match(two.changes.at(-1).why, /GC 는 하나만/);
	assert.deepEqual(J.fixFor(line('-XX:+UseConcMarkSweepGC -XX:+UseParallelGC'), 17).args, ['-XX:+UseParallelGC']);
	assert.deepEqual(J.fixFor(line('-XX:+UseParallelGC -XX:+UseParallelOldGC'), 17).args, ['-XX:+UseParallelGC']);
	// 표에 없는 옵션은 건드리지 않는다
	assert.deepEqual(J.fixFor(line('-XX:+UseSomethingNew -Dx=1'), 17).args, ['-XX:+UseSomethingNew', '-Dx=1']);
});

it('한 번에(analyze): 행마다 뜻·JDK 5개 판정, 고른 JDK 에서 뜨는지, 알림', () => {
	const a = J.analyze('java -Xmx1g -XX:+UseConcMarkSweepGC -XX:+HeapDumpOnOutOfMemoryError -jar app.jar', 17);
	assert.equal(a.starts, false);
	assert.deepEqual(a.rows.map((r) => [r.flag.raw, r.meaning?.cat, ...J.JDKS.map((j) => r.byJdk[j].status)]), [
		['-Xmx1g', '메모리', 'ok', 'ok', 'ok', 'ok', 'ok'],
		['-XX:+UseConcMarkSweepGC', 'GC', 'ok', 'warn', 'error', 'error', 'error'],
		['-XX:+HeapDumpOnOutOfMemoryError', '장애 대비', 'ok', 'ok', 'ok', 'ok', 'ok']
	]);
	assert.match(a.issues.map((i) => i.msg).join('\n'), /HeapDumpPath 가 없어/);
	assert.equal(J.analyze('java -Xmx1g -XX:+UseConcMarkSweepGC -jar app.jar', 11).starts, true);
	// 모르는 옵션은 known false (판정 칸을 비운다)
	assert.equal(J.analyze('-XX:+UseSomethingNew', 17).rows[0].byJdk[17].known, false);
	assert.equal(J.analyze('', 17).rows.length, 0);
});

it('표의 옵션은 모두 뜻이 있다 (시스템 속성 -D 는 이름으로)', () => {
	for (const k of Object.keys(MATRIX)) assert.ok(J.meaning({ key: k, raw: k, index: 0 }), k);
	assert.equal(J.VERSIONS.length, 5);
	assert.match(J.VERSIONS[0], /^8:1\.8\.0_\d+$/);
});
