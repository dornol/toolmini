import { it } from 'vitest';
// k8spod.ts 단위 테스트. tests/fixtures/k8s 는 make.sh 가 k3s 에 상황별 파드를 띄워 남긴 실제 kubectl 출력.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyze, makeMasker, toMiB, xmxMiB } from '../../src/lib/k8spod.ts';
const F = new URL('../fixtures/k8s/', import.meta.url).pathname;
const pod = (f) => {
	const a = analyze(fs.readFileSync(F + f, 'utf8'));
	assert.equal(a.pods.length, 1, f);
	return a.pods[0];
};
const titles = (r) => r.findings.map((x) => x.title).join(' | ');
const causes = (r) => r.findings.flatMap((x) => x.causes).join(' | ');

it('describe pod 읽기: 컨테이너 상태·limit·환경 변수·이벤트', () => {
	const r = pod('oom-java.txt');
	const c = r.pod.containers[0];
	assert.equal(r.pod.ns, 'shop');
	assert.equal(c.state.reason, 'CrashLoopBackOff');
	assert.deepEqual([c.last.reason, c.last.exitCode, c.restarts], ['OOMKilled', 137, 4]);
	assert.equal(c.limits.memory, '192Mi');
	assert.match(c.env.JAVA_TOOL_OPTIONS, /-Xmx512m/);
	assert.ok(r.pod.events.some((e) => e.reason === 'BackOff'));
});

it('OOMKilled: JVM 힙이 limit 보다 크면 MaxRAMPercentage 를 권함', () => {
	const r = pod('oom-java.txt');
	assert.equal(r.level, 'error');
	assert.match(titles(r), /OOMKilled/);
	assert.match(causes(r), /-Xmx 512MiB.*limit\(192MiB\).*MaxRAMPercentage/);
	assert.equal(r.findings[0].link?.slug, 'docker');
	const py = pod('oom-python.txt');
	assert.match(titles(py), /OOMKilled/);
	assert.doesNotMatch(causes(py), /MaxRAMPercentage/);
});

it('CrashLoopBackOff: 종료 코드·로그·Spring 시작 실패·끝나는 작업·실행 파일 없음', () => {
	assert.match(causes(pod('crashloop.txt')), /redis.*Connection refused/);
	const sp = pod('spring-crash.txt');
	assert.equal(sp.findings[0].link?.slug, 'spring-startup');
	assert.match(causes(sp), /MailSender/);
	assert.match(causes(pod('completed.txt')), /Job·CronJob/);
	const nc = pod('nocmd.txt');
	assert.match(titles(nc), /StartError/);
	assert.match(nc.findings[0].facts.join(' '), /\/app\/start\.sh.*no such file/);
	const init = pod('initfail.txt');
	assert.match(titles(init), /init 컨테이너 wait-db/);
});

it('이미지·스케줄링·설정·볼륨·probe', () => {
	assert.match(causes(pod('imagepull.txt')), /레지스트리 주소의 이름을 찾지 못했습니다/);
	assert.match(causes(pod('imagetag.txt')), /이미지나 태그가 없습니다/);
	assert.match(causes(pod('pending-cpu.txt')), /남은 cpu 가/);
	assert.match(causes(pod('pending-selector.txt')), /disktype=ssd/);
	assert.match(causes(pod('pvc.txt')), /PVC/);
	assert.match(causes(pod('configmap.txt')), /configmap "api-config-prod"/);
	assert.match(titles(pod('secret.txt')), /FailedMount/);
	const lv = pod('liveness.txt');
	assert.match(titles(lv), /liveness probe 실패/);
	assert.match(causes(lv), /8080.*아무도 듣고 있지 않습니다/);
	assert.match(causes(pod('readiness.txt')), /404/);
	const ok = pod('ok.txt');
	assert.equal(ok.level, 'success');
});

it('get pods 표와 get events 표', () => {
	const a = analyze(fs.readFileSync(F + 'get-pods.txt', 'utf8'));
	assert.equal(a.rows.length, 17);
	const by = Object.fromEntries(a.listFindings.map((x) => [x.row.name, x]));
	assert.equal(Object.values(by).find((x) => x.row.name.startsWith('web-')).level, 'success');
	assert.equal(by.readiness.level, 'warning');
	assert.match(by.initfail.text, /init 컨테이너/);
	assert.match(by.nocm.text, /ConfigMap/);
	const ev = analyze(fs.readFileSync(F + 'events.txt', 'utf8'));
	assert.ok(ev.events.length > 50);
	assert.ok(ev.events.some((e) => e.reason === 'FailedScheduling' && e.object === 'pod/bigcpu'));
});

it('단위 변환과 가리기', () => {
	assert.equal(toMiB('192Mi'), 192);
	assert.equal(toMiB('1Gi'), 1024);
	assert.equal(xmxMiB('-Xms1g -Xmx2g'), 2048);
	assert.equal(xmxMiB('-Xmx512m'), 512);
	const text = fs.readFileSync(F + 'oom-java.txt', 'utf8');
	const mk = makeMasker(text);
	const out = mk(text);
	assert.doesNotMatch(out, /10\.42\.0\.12|172\.17\.0\.2|node-1\/|registry\.example\.test/);
	assert.match(out, /192\.0\.2\.\d/);
});

it('종료 코드 139·134: JVM 크래시 로그(hs_err) 도구로 안내', () => {
	const src = fs.readFileSync(F + 'crashloop.txt', 'utf8').replace(/Exit Code:\s+1\b/, 'Exit Code:    139');
	const r = analyze(src).pods[0];
	assert.match(causes(r), /SIGSEGV: JVM 이면 크래시 로그 hs_err_pid<pid>\.log/);
	assert.ok(r.findings.some((f) => f.link?.slug === 'hserr' || /hs_err/.test(f.causes.join(' '))));
});
