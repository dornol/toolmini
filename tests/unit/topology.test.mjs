import { it } from 'vitest';
// 정답: tests/fixtures/topology/make.sh 가 남긴 docker compose config 오류·실행 결과와 k3s 의 endpoints·이벤트.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../../src/lib/topology.ts';
const F = new URL('../fixtures/topology/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(F + f, 'utf8');
const errors = (g) => g.issues.filter((i) => i.level === 'error');

it('compose: 정상 구성은 오류가 없고 노드·연결이 맞다', () => {
	assert.equal(read('compose/ok.config.txt').trim(), '(오류 없음)');
	const g = T.build(read('compose/ok.yml'));
	assert.equal(g.kind, 'compose');
	assert.deepEqual(errors(g), []);
	const ids = g.nodes.map((n) => n.id).sort();
	assert.deepEqual(ids, ['b:./logs', 'p:0.0.0.0:8080/tcp', 's:api', 's:cache', 's:db', 's:proxy', 'secret:db_password', 'v:pgdata'].sort());
	assert.deepEqual(g.networks.sort(), ['back', 'front']);
	const dep = (a, b) => g.edges.find((e) => e.kind === 'depends' && e.from === 's:' + a && e.to === 's:' + b);
	assert.equal(dep('api', 'db').label, 'healthy');
	assert.equal(dep('api', 'cache').label, 'started');
	assert.ok(dep('proxy', 'api'));
	// 기다리는 쪽이 왼쪽: 포트(0) proxy(1) api(2) db·cache(3) 자원(4)
	const col = (id) => g.nodes.find((n) => n.id === id).col;
	assert.deepEqual([col('p:0.0.0.0:8080/tcp'), col('s:proxy'), col('s:api'), col('s:db'), col('v:pgdata')], [0, 1, 2, 3, 4]);
	// redis 는 시작만 기다림 → 참고
	assert.ok(g.issues.some((i) => i.level === 'info' && /api → cache: 시작만/.test(i.title)));
	const L = T.layout(g);
	assert.equal(L.nodes.length, g.nodes.length);
	assert.ok(L.width > 0 && L.height > 0);
});

it('compose: docker compose config 가 거부하는 것을 같은 이유로 잡는다', () => {
	const cases = [
		['undefined-network', /refers to undefined network backend/, /선언하지 않은 네트워크 backend/],
		['undefined-volume', /refers to undefined volume pgdata/, /선언하지 않은 볼륨 pgdata/],
		['undefined-dep', /depends on undefined service "postgres"/, /depends_on 의 postgres 서비스가 없음/],
		['cycle', /dependency cycle detected: a -> b -> a/, /depends_on 순환/]
	];
	for (const [name, truth, mine] of cases) {
		assert.match(read(`compose/${name}.config.txt`), truth, name);
		const e = errors(T.build(read(`compose/${name}.yml`)));
		assert.ok(e.some((i) => mine.test(i.title)), `${name}: ${e.map((i) => i.title).join(' / ')}`);
	}
	// 끊긴 연결은 broken 으로 그린다
	const g = T.build(read('compose/undefined-volume.yml'));
	assert.ok(g.edges.find((e) => e.to === 'v:pgdata').broken);
	assert.ok(g.nodes.find((n) => n.id === 'v:pgdata').missing);
});

it('compose: 실행해야 드러나는 실수 (healthcheck 없음·포트 충돌·localhost)', () => {
	// config 는 통과하지만 healthcheck 없는 서비스를 service_healthy 로 기다림
	const hc = errors(T.build(read('compose/no-healthcheck.yml')));
	assert.ok(hc.some((i) => /cache 의 healthcheck 가 없는데/.test(i.title)));

	assert.equal(read('compose/port-conflict.config.txt').trim(), '(오류 없음)');
	assert.match(read('compose/port-conflict.up.txt'), /0\.0\.0\.0:18080 failed: port is already allocated/);
	const pc = errors(T.build(read('compose/port-conflict.yml')));
	assert.ok(pc.some((i) => i.title === '호스트 포트 18080 를 두 서비스가 씀'));

	// 실제로 띄워 보면 localhost 는 거부, 서비스 이름은 PONG
	assert.match(read('compose/localhost.logs.txt'), /localhost: Could not connect.*Connection refused/);
	assert.match(read('compose/localhost.logs.txt'), /cache: PONG/);
	const lh = errors(T.build(read('compose/localhost.yml')));
	const hit = lh.find((i) => /REDIS_URL 가 localhost:6379/.test(i.title));
	assert.ok(hit);
	assert.match(hit.detail, /redis:\/\/cache:6379/);
});

it('k8s: 끊긴 연결이 k3s 에서 본 결과와 같다', () => {
	const g = T.build(read('k8s/shop.yaml'));
	assert.equal(g.kind, 'k8s');
	const titles = g.issues.map((i) => `${i.level} ${i.title}`);
	const has = (re) => assert.ok(titles.some((t) => re.test(t)), `${re}\n${titles.join('\n')}`);

	// endpoints: web 만 있고 api·admin 은 <none>
	const ep = read('k8s/endpoints.txt');
	assert.match(ep, /^web\s+10\.42\.\S+:80,/m);
	assert.match(ep, /^api\s+<none>/m);
	assert.match(ep, /^admin\s+<none>/m);
	has(/^error Service api: selector 에 맞는 파드가 없음/);
	has(/^error Service admin: targetPort 이름 admin 가 web 에 없음/);
	assert.ok(!titles.some((t) => /Service web:/.test(t)));
	const sel = (s) => g.edges.filter((e) => e.kind === 'select' && e.from === `svc:shop/${s}`).map((e) => e.to);
	assert.deepEqual(sel('web'), ['wl:shop/Deployment/web']);
	assert.deepEqual(sel('api'), []);

	// describe ingress: admin-svc not found, web:8080 은 빈 백엔드
	const ing = read('k8s/describe-ingress.txt');
	assert.match(ing, /admin-svc:80 \(<error: services "admin-svc" not found>\)/);
	assert.match(ing, /\/static\s+web:8080 \(\)/);
	has(/^warning Ingress shop: Service admin-svc 가 YAML 에 없음/);
	has(/^error Ingress shop: Service web 에 포트 8080 가 없음/);
	assert.ok(g.edges.find((e) => e.kind === 'route' && e.to === 'svc:shop/admin-svc').broken);

	// 이벤트: ConfigMap 키·PVC·ServiceAccount
	const ev = read('k8s/events.txt');
	assert.match(ev, /couldn't find key DB_URL in ConfigMap shop\/api-config/);
	has(/^error api: ConfigMap api-config 에 키 DB_URL 가 없음/);
	assert.match(ev, /persistentvolumeclaim "report-data" not found/);
	has(/^warning report: PersistentVolumeClaim report-data 가 YAML 에 없음/);
	assert.match(ev, /serviceaccount "worker-sa" not found/);
	has(/^warning worker: ServiceAccount worker-sa 가 YAML 에 없음/);
	assert.match(read('k8s/pods.txt'), /api-\S+\s+0\/1\s+CreateContainerConfigError/);

	// HPA: CPU requests 없음
	assert.match(read('k8s/describe-hpa.txt'), /missing request for cpu in container nginx/);
	has(/^error HPA web: web 에 CPU requests 가 없음/);
	has(/^info web: HPA 가 있는데 replicas/);
});

it('k8s: selector 와 template 라벨이 다르면 API 서버처럼 거부', () => {
	assert.match(read('k8s/bad-selector.apply.txt'), /`selector` does not match template `labels`/);
	const e = errors(T.build(read('k8s/bad-selector.yaml')));
	assert.ok(e.some((i) => /Deployment bad: selector 가 파드 라벨과 다름/.test(i.title)));
});

it('입력 판별과 오류', () => {
	assert.throws(() => T.build('a: [1, 2'), /YAML 오류/);
	assert.throws(() => T.build('foo: bar'), /compose.*Kubernetes/);
	assert.deepEqual(T.parsePort('127.0.0.1:5432:5432'), { hostIp: '127.0.0.1', host: '5432', container: '5432', proto: 'tcp' });
	assert.deepEqual(T.parsePort('53:53/udp'), { hostIp: undefined, host: '53', container: '53', proto: 'udp' });
	assert.deepEqual(T.parsePort('8080'), { hostIp: undefined, host: undefined, container: '8080', proto: 'tcp' });
	// kind: List 도 펼친다
	const g = T.build('apiVersion: v1\nkind: List\nitems:\n- apiVersion: v1\n  kind: ConfigMap\n  metadata: {name: a}\n  data: {k: v}\n');
	assert.equal(g.nodes[0].id, 'configmap:/a');
});
