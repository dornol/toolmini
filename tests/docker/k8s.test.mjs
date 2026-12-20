import { it, beforeAll, afterAll } from 'vitest';
// k8s.ts(compose → 매니페스트)를 실제 Kubernetes 로 확인한다.
//  - kubeconform(공식 스키마, -strict)로 옵션 조합마다 검사
//  - Docker 안의 k3s 에 올려 Deployment·StatefulSet 이 Ready 가 되고, probe 가 통과하고,
//    환경 변수·Secret·ConfigMap 파일·볼륨·서비스 이름 찾기·securityContext 가 compose 의 뜻대로 되는지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import * as K from '../../src/lib/k8s.ts';

const FX = new URL('../fixtures/docker/', import.meta.url).pathname;
const C = 'toolmini-k8stest';
const t = (name, fn) => it(name, fn, 900000);
const SRC = fs.readFileSync(FX + 'k8s-compose.yaml', 'utf8');
const k = (...a) => {
	const r = spawnSync('docker', ['exec', '-i', C, 'kubectl', ...a], { encoding: 'utf8' });
	assert.equal(r.status, 0, `kubectl ${a.join(' ')}\n${r.stderr}`);
	return r.stdout;
};
const kin = (input, ...a) => {
	const r = spawnSync('docker', ['exec', '-i', C, 'kubectl', ...a], { input, encoding: 'utf8' });
	assert.equal(r.status, 0, `kubectl ${a.join(' ')}\n${r.stderr}`);
	return r.stdout;
};

const COMBOS = [
	K.K8S_DEFAULTS,
	{ ...K.K8S_DEFAULTS, namespace: 'shop', serviceType: 'NodePort', splitSecrets: false, statefulForVolumes: false, defaultProbes: true, pvcSize: '2Gi', storageClass: 'local-path' },
	{ ...K.K8S_DEFAULTS, serviceType: 'LoadBalancer', defaultProbes: true }
];

beforeAll(() => {
	spawnSync('docker', ['rm', '-f', C]);
	execFileSync('docker', ['run', '-d', '--name', C, '--privileged', 'rancher/k3s:latest', 'server', '--disable=traefik,metrics-server'], { stdio: 'ignore' });
	spawnSync('docker', ['pull', '-q', 'busybox:1.37']);
	const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
	for (let i = 0; spawnSync('docker', ['exec', C, 'kubectl', 'get', 'nodes'], { encoding: 'utf8' }).stdout?.includes(' Ready') !== true; i++) {
		assert.ok(i < 90, 'k3s 가 뜨지 않음');
		execFileSync('sleep', ['2']);
	}
	const img = execFileSync('docker', ['save', '--platform', `linux/${arch}`, 'busybox:1.37'], { maxBuffer: 1 << 28 });
	spawnSync('docker', ['exec', '-i', C, 'ctr', 'images', 'import', '-'], { input: img });
	for (let i = 0; spawnSync('docker', ['exec', C, 'kubectl', 'get', 'sa', 'default'], { encoding: 'utf8' }).status !== 0; i++) {
		assert.ok(i < 60);
		execFileSync('sleep', ['1']);
	}
}, 600000);
afterAll(() => spawnSync('docker', ['rm', '-f', C]));

t('kubeconform -strict: 옵션 조합마다 공식 스키마에 맞음', () => {
	const ver = JSON.parse(k('version', '-o', 'json')).serverVersion.gitVersion.replace(/^v|\+.*$/g, '');
	for (const o of COMBOS) {
		const { yaml } = K.composeToK8s(SRC, o);
		const r = spawnSync('docker', ['run', '--rm', '-i', 'ghcr.io/yannh/kubeconform:latest', '-strict', '-summary', '-output', 'json', '-kubernetes-version', ver, '-'], { input: yaml, encoding: 'utf8' });
		const out = JSON.parse(r.stdout);
		assert.deepEqual(out.resources?.filter((x) => x.status !== 'statusValid') ?? [], [], JSON.stringify(o));
		assert.ok(out.summary.valid >= 10, r.stdout);
	}
});

t('server dry-run: 옵션 조합마다 API 서버가 받아들임', () => {
	// dry-run 은 Namespace 를 실제로 만들지 않아 그 안의 자원이 NotFound 가 된다: 미리 만들어 둔다
	k('create', 'namespace', 'shop');
	for (const o of COMBOS) {
		const { yaml } = K.composeToK8s(SRC, o);
		kin(yaml, 'apply', '--dry-run=server', '-f', '-');
	}
	k('delete', 'namespace', 'shop', '--wait=false');
});

t('k3s 에 올리면 Ready, probe 통과, 환경 변수·Secret·ConfigMap·볼륨·서비스 이름이 compose 대로', () => {
	const { yaml, docs } = K.composeToK8s(SRC, K.K8S_DEFAULTS);
	// 파일에서 만드는 Secret·ConfigMap 은 자리표시자와 만드는 명령을 낸다: 그 명령을 그대로 돌린다
	const fileDocs = docs.filter((d) => /kubectl create/.test(JSON.stringify(d.stringData ?? d.data ?? {})));
	assert.deepEqual(fileDocs.map((d) => `${d.kind}/${d.metadata.name}`).sort(), ['ConfigMap/app-conf', 'Secret/api-key']);
	for (const d of fileDocs) {
		const cmd = /# (kubectl create [^\n"]+)/.exec(JSON.stringify(d.stringData ?? d.data))[1];
		const m = /--from-file=(\w+)=\.\/([\w.]+)/.exec(cmd);
		const args = cmd.replace(/^kubectl /, '').replace(/--from-file=\S+/, `--from-literal=${m[1]}=${fs.readFileSync(FX + m[2], 'utf8').trim()}`).split(' ');
		k(...args);
	}
	const rest = yaml.split(/^---$/m).filter((part) => !fileDocs.some((d) => part.includes(`name: ${d.metadata.name}\n`) && /kubectl create/.test(part))).join('---');
	kin(rest, 'apply', '-f', '-');
	k('rollout', 'status', 'statefulset/db', '--timeout=180s');
	k('rollout', 'status', 'deployment/api', '--timeout=180s');
	k('rollout', 'status', 'deployment/worker', '--timeout=180s');
	assert.equal(JSON.parse(k('get', 'deploy', 'api', '-o', 'json')).status.readyReplicas, 2);
	assert.equal(JSON.parse(k('get', 'pvc', 'pgdata-db-0', '-o', 'json')).status.phase, 'Bound');
	// api 가 Secret·ConfigMap 파일과 환경 변수로 만든 페이지를 worker 가 서비스 이름으로 받아 감
	const ex = (dep, ...cmd) => k('exec', `deploy/${dep}`, '--', ...cmd);
	assert.equal(ex('api', 'cat', '/www/index.html').trim(), 'hello k8s');
	assert.equal(ex('api', 'cat', '/www/key').trim(), 'test-key-0000');
	assert.equal(ex('api', 'cat', '/www/conf').trim(), 'mode=test');
	assert.equal(k('exec', 'db-0', '--', 'sh', '-c', 'echo $POSTGRES_USER:$POSTGRES_PASSWORD').trim(), 'app:s3cret-pass');
	for (let i = 0; ; i++) {
		if (spawnSync('docker', ['exec', C, 'kubectl', 'exec', 'deploy/worker', '--', 'test', '-f', '/tmp/ok']).status === 0) break;
		assert.ok(i < 30, 'worker 가 db·api 에 접속하지 못함');
		execFileSync('sleep', ['2']);
	}
	assert.equal(ex('worker', 'cat', '/tmp/api').trim(), 'hello k8s');
	assert.equal(ex('worker', 'id', '-u').trim(), '1000');
	// read_only: 루트 파일 시스템에 쓰기 실패, tmpfs(/tmp)에는 쓰기
	assert.notEqual(spawnSync('docker', ['exec', C, 'kubectl', 'exec', 'deploy/worker', '--', 'touch', '/x']).status, 0);
	// 볼륨: db 파드를 지워도 PVC 의 파일이 남음
	k('exec', 'db-0', '--', 'sh', '-c', 'echo keep > /data/keep');
	k('delete', 'pod', 'db-0');
	k('rollout', 'status', 'statefulset/db', '--timeout=180s');
	for (let i = 0; spawnSync('docker', ['exec', C, 'kubectl', 'exec', 'db-0', '--', 'cat', '/data/keep'], { encoding: 'utf8' }).stdout?.trim() !== 'keep'; i++) {
		assert.ok(i < 30, 'PVC 내용이 남지 않음');
		execFileSync('sleep', ['2']);
	}
});
