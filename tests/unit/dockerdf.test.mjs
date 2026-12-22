import { it } from 'vitest';
// dockerdf.ts (docker system df 읽기) 단위 테스트. 빈 Docker(docker:dind) 안에서 받은 출력과 정리 명령을 실제로 돌린 결과는 ../fixtures/dockerdf (make.sh, check.mjs)
import assert from 'node:assert/strict';
import * as D from '../../src/lib/dockerdf.ts';
import { detect } from '../../src/lib/detect.ts';
import { checkDfDir } from '../fixtures/dockerdf/check.mjs';

it('Docker 29 에서 정리 명령 7개를 하나씩 돌려 본 결과: 내다본 양이 실제로 줄어든 양과 같다', () => {
	assert.deepEqual(checkDfDir(new URL('../fixtures/dockerdf/', import.meta.url).pathname), [
		['docker container prune', 10],
		['docker image prune', 14],
		['docker volume prune', 6],
		['docker volume prune -a', 12],
		['docker builder prune', 74],
		['docker image prune -a', 90],
		['docker builder prune', 90]
	]);
});

const V = `Images space usage:

REPOSITORY   TAG       IMAGE ID       CREATED        SIZE      SHARED SIZE   UNIQUE SIZE   CONTAINERS
shop/api     1.4.2     0123456789ab   2 weeks ago    412MB     80MB          332MB         1
shop/api     1.4.1     0123456789ac   3 weeks ago    410MB     80MB          330MB         1
<none>       <none>    0123456789ad   3 weeks ago    405MB     80MB          325MB         0
postgres     16        0123456789ae   About a month ago   438MB   0B      438MB         1

Containers space usage:

CONTAINER ID   IMAGE            COMMAND                  LOCAL VOLUMES   SIZE      CREATED       STATUS                      NAMES
aaaaaaaaaaaa   shop/api:1.4.2   "java -jar /app.jar"     0               1.2MB     2 weeks ago   Up 3 days                   api
bbbbbbbbbbbb   postgres:16      "docker-entrypoint.s…"   1               63B       2 weeks ago   Up 3 days                   db
cccccccccccc   shop/api:1.4.1   "java -jar /app.jar"     0               52.4MB    3 weeks ago   Exited (137) 3 weeks ago    api-old

Local Volumes space usage:

VOLUME NAME                                                        LINKS     SIZE
pgdata                                                             1         1.8GB
pgdata-old                                                         0         2.1GB
f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f   0         40MB

Build cache usage: 3.4GB

CACHE ID       CACHE TYPE     SIZE      CREATED       LAST USED     USAGE     SHARED
abc123def456   regular        1.1GB     2 weeks ago   2 weeks ago   1         false
abc123def457   exec.cachemount 900MB    3 weeks ago   2 weeks ago   3         false`;

it('-v 만 넣어도: 멈춘 컨테이너, 태그 없는 이미지, 쓰지 않는 이미지(멈춘 컨테이너만 쓰는 것은 container prune 뒤), 익명·이름 붙은 볼륨(데이터 삭제 경고)', () => {
	const df = D.parseDf(V);
	assert.deepEqual(df.skipped, []);
	assert.deepEqual(
		df.containers.map((c) => [c.name, c.running, c.size]),
		[
			['api', true, 1.2e6],
			['db', true, 63],
			['api-old', false, 52.4e6]
		]
	);
	assert.equal(df.images[3].repo, 'postgres');
	const a = D.analyzeDf(df);
	const c = Object.fromEntries(a.commands.map((x) => [x.cmd, x]));
	assert.equal(c['docker container prune'].bytes, 52.4e6);
	assert.deepEqual(c['docker container prune'].items, ['api-old (shop/api:1.4.1, Exited (137) 3 weeks ago) 52.4 MB']);
	assert.equal(c['docker image prune'].bytes, 325e6);
	assert.equal(c['docker image prune -a'].bytes, 325e6);
	assert.match(c['docker image prune -a'].note, /멈춘 컨테이너만 쓰는 이미지 1개\(shop\/api:1\.4\.1\)는 container prune 뒤에/);
	assert.equal(c['docker volume prune'].bytes, 40e6);
	assert.equal(c['docker volume prune -a'].bytes, 2.14e9);
	assert.equal(c['docker volume prune -a'].danger, true);
	assert.deepEqual(c['docker volume prune -a'].items, ['pgdata-old 2.1 GB']);
	assert.match(c['docker volume prune -a'].note, /되돌릴 수 없습니다/);
	// 빌드 캐시는 요약이 없으면 양을 모른다
	assert.equal(c['docker builder prune'].bytes, null);
	// 큰 것부터
	assert.equal(a.commands[0].cmd, 'docker volume prune -a');
	assert.deepEqual(
		a.top.slice(0, 2).map((x) => [x.kind, x.name]),
		[
			['볼륨', 'pgdata-old'],
			['볼륨(사용 중)', 'pgdata']
		]
	);
	assert.deepEqual(
		a.totals.map((t) => [t.type, t.total, t.active]),
		[
			['Images', 4, 3],
			['Containers', 3, 2],
			['Local Volumes', 3, 1],
			['Build Cache', 2, 0]
		]
	);
	assert.equal(a.totals[3].size, 3.4e9);
	assert.equal(a.totals[3].reclaimable, null);
});

it('요약만 넣으면 종류별 양과 정리 명령, 볼륨은 -v 가 있어야 익명·이름 붙은 것을 나눈다', () => {
	const a = D.analyzeDf(
		D.parseDf(
			'$ docker system df\nTYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE\nImages          12        3         9.8GB     6.2GB (63%)\nContainers      5         3         120MB     80MB (66%)\nLocal Volumes   7         2         4.1GB     3GB (73%)\nBuild Cache     40        0         2.5GB     2.5GB'
		)
	);
	assert.deepEqual(
		a.commands.map((c) => [c.cmd, c.bytes]),
		[
			['docker image prune -a', 6.2e9],
			['docker builder prune', 2.5e9],
			['docker container prune', 80e6]
		]
	);
	assert.ok(a.notes.some((n) => /docker volume prune 은 익명만/.test(n)));
	assert.ok(a.notes.some((n) => /docker system df -v 출력을 넣으세요/.test(n)));
	assert.ok(a.notes.some((n) => /builder prune 까지/.test(n)));
});

it('홈 화면에 붙여 넣으면 Docker 도구의 디스크 탭으로', () => {
	for (const t of [
		'TYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE\nImages 1 1 1MB 0B (0%)',
		V,
		'{"Active":"3","Reclaimable":"3.839kB (0%)","Size":"136.2MB","TotalCount":"4","Type":"Images"}'
	]) {
		const c = detect(t)[0];
		assert.deepEqual([c.slug, c.target], ['docker', 'df'], t.slice(0, 40));
	}
});
