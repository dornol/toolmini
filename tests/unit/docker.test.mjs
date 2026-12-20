import { it } from 'vitest';
// dockerfile.ts·docker.ts·k8s.ts 단위 테스트 (Docker 없이). 실제 Docker·k3s 로 확인하는 것은 tests/docker/docker.test.mjs·k8s.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as DF from '../../src/lib/dockerfile.ts';
import * as DK from '../../src/lib/docker.ts';
import * as K from '../../src/lib/k8s.ts';

const DFX = new URL('../fixtures/dockerfile/', import.meta.url).pathname;
const FX = new URL('../fixtures/docker/', import.meta.url).pathname;

it('Dockerfile 점검: BuildKit 규칙이 docker buildx build --call=check 결과(fixtures/dockerfile/*.check.json)와 같음', () => {
	const files = fs.readdirSync(DFX).filter((f) => f.endsWith('.Dockerfile'));
	assert.ok(files.length >= 4);
	const rules = new Set();
	for (const f of files) {
		const ref = JSON.parse(fs.readFileSync(DFX + f.replace('.Dockerfile', '.check.json'), 'utf8'));
		// buildx 는 오류에서 멈춰 뒤 규칙을 보지 않는다. 오류가 날 수밖에 없는 규칙(InvalidDefaultArgInFrom)만 fatal- 파일로 따로 둔다
		if (f.startsWith('fatal-')) assert.ok(ref.buildError, f);
		else assert.equal(ref.buildError ?? null, null, f);
		const want = (ref.warnings ?? []).map((w) => `${w.location.ranges[0].start.line} ${w.ruleName}`).sort();
		// alpine 베이스에는 PATH 만 있다 (buildx 는 베이스 이미지의 ENV 를 본다)
		const got = DF.lintDockerfile(fs.readFileSync(DFX + f, 'utf8'), { baseEnv: ['PATH'] }).findings.filter((x) => x.buildkit).map((x) => `${x.line} ${x.rule}`).sort();
		assert.deepEqual(got, want, f);
		for (const w of want) rules.add(w.split(' ')[1]);
	}
	// BuildKit 규칙 19가지를 모두 한 번 이상 겪어 봄
	assert.ok(rules.size >= 19, [...rules].join(' '));
});

it('compose → docker run: 기본 네트워크는 compose 파일의 키 순서, service:x 는 실제 컨테이너 이름, volumes_from :ro 안내', () => {
	const { script, notes } = DK.composeToRun(fs.readFileSync(FX + 'compose.yaml', 'utf8'));
	// backend(tmy_backend) 가 front(name: tmy-public) 보다 먼저: docker compose 도 backend 를 기본 네트워크로 삼는다
	assert.match(script, /--network name=tmy_backend,alias=api \\\n {2}--network name=tmy-public,alias=api/);
	assert.match(script, /--network container:tmy-api-1/);
	assert.match(script, /--volumes-from tmy-db-1:ro/);
	assert.ok(notes.some((n) => /volumes_from 의 :ro/.test(n.text)));
	const r = DK.runToCompose('docker run -d --name a --volumes-from b:ro busybox');
	assert.ok(r.services[0].notes.some((n) => n.level === 'warn' && /:ro/.test(n.text)));
});

it('compose → K8s: 파일 Secret·ConfigMap 은 만드는 명령을 알려 주고, 옵션별 종류', () => {
	const src = fs.readFileSync(FX + 'k8s-compose.yaml', 'utf8');
	const { docs } = K.composeToK8s(src, K.K8S_DEFAULTS);
	assert.deepEqual(docs.map((d) => `${d.kind}/${d.metadata.name}`), ['ConfigMap/db-env', 'Secret/db-secret', 'StatefulSet/db', 'Service/db', 'ConfigMap/api-env', 'Secret/api-key', 'ConfigMap/app-conf', 'Deployment/api', 'Service/api', 'Deployment/worker']);
	assert.match(JSON.stringify(docs[5]), /kubectl create secret generic api-key --from-file=api_key=\.\/api_key\.txt/);
	const o = K.composeToK8s(src, { ...K.K8S_DEFAULTS, namespace: 'shop', serviceType: 'NodePort', statefulForVolumes: false });
	assert.equal(o.docs[0].kind, 'Namespace');
	assert.ok(o.docs.some((d) => d.kind === 'PersistentVolumeClaim'));
	assert.equal(o.docs.find((d) => d.kind === 'Service' && d.metadata.name === 'api').spec.type, 'NodePort');
});
