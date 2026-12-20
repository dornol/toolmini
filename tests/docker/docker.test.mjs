import { it, afterAll } from 'vitest';
// docker.ts·dockerfile.ts 를 실제 Docker 로 확인한다.
//  - docker run → compose: 원래 명령으로 만든 컨테이너와, 바꾼 compose 로 docker compose 가 만든 컨테이너의 docker inspect 를 비교
//  - compose → docker run: 반대로. 컨테이너는 만들기만(create) 하고 실행하지 않는다. 이미지는 busybox
//  - Dockerfile 점검: tests/fixtures/dockerfile 을 docker buildx build --call=check 로 다시 돌려 BuildKit 규칙 결과 비교
//  - Spring Boot Dockerfile 만들기: 옵션 조합마다 --call=check 경고 없음 (베이스 이미지 태그가 실제로 있는지도 확인됨)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as DK from '../../src/lib/docker.ts';
import * as DF from '../../src/lib/dockerfile.ts';

const FX = new URL('../fixtures/docker/', import.meta.url).pathname;
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-docker-'));
const t = (name, fn) => it(name, fn, 900000);
const sh = (script, cwd = FX) => {
	const r = spawnSync('sh', ['-ec', script], { cwd, encoding: 'utf8' });
	assert.equal(r.status, 0, `${script.slice(0, 300)}\n${r.stderr}`);
	return r.stdout;
};
const quiet = (...a) => spawnSync('docker', a, { encoding: 'utf8' });
/** run 을 create 로 바꿔 실행 (-d·--rm 은 create 에서 뜻이 없거나 같음) */
const asCreate = (script) => script.replace(/\bdocker run -d\b/g, 'docker create').replace(/\bdocker run\b/g, 'docker create');
const inspect = (names) => JSON.parse(execFileSync('docker', ['inspect', ...names], { encoding: 'utf8' }));

const shq = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
/** 비교할 설정만 뽑고, 이름 차이(compose 의 프로젝트 접두어 등)는 map 으로 맞춘다 */
function norm(c, rename = (s) => s) {
	const H = c.HostConfig, C = c.Config;
	const labels = Object.fromEntries(Object.entries(C.Labels ?? {}).filter(([k]) => !k.startsWith('com.docker.compose.')));
	const sortObj = (o) => (o ? Object.fromEntries(Object.entries(o).sort()) : null);
	const nets = Object.fromEntries(
		Object.entries(c.NetworkSettings.Networks ?? {}).map(([n, v]) => [rename(n), (v.Aliases ?? []).filter((a) => a !== c.Name.slice(1) && !/^[0-9a-f]{12}$/.test(a)).map(rename).sort()])
	);
	return {
		Image: C.Image,
		// docker run 의 --entrypoint 는 하나만 받아 나머지를 명령 앞에 붙인다 (실행 결과는 같음): 합쳐서 비교
		Exec: [...(C.Entrypoint ?? []), ...(C.Cmd ?? [])],
		Env: (C.Env ?? []).filter((e) => !e.startsWith('PATH=')).sort(),
		User: C.User,
		WorkingDir: C.WorkingDir,
		Labels: sortObj(labels),
		// docker run 은 ["CMD", …] 형식을 줄 수 없어 CMD-SHELL 로 옮긴다 (변환 결과의 안내에도 있음): 같은 쉘 명령으로 맞춰 비교
		Healthcheck: C.Healthcheck?.Test?.[0] === 'CMD' ? { ...C.Healthcheck, Test: ['CMD-SHELL', C.Healthcheck.Test.slice(1).map(shq).join(' ')] } : (C.Healthcheck ?? null),
		ExposedPorts: Object.keys(C.ExposedPorts ?? {}).sort(),
		StopSignal: C.StopSignal ?? null,
		StopTimeout: C.StopTimeout ?? null,
		Hostname: /^[0-9a-f]{12}$/.test(C.Hostname) ? '' : C.Hostname,
		// Docker Desktop(macOS) 의 compose 는 바인드 경로를 /host_mnt/private/tmp 처럼 풀어 적는다
		Mounts: (c.Mounts ?? []).map((m) => `${m.Type} ${m.Type === 'volume' ? rename(m.Name) : m.Source.replace(/^\/host_mnt/, '').replace(/^\/private\//, '/')} ${m.Destination} ${m.RW ? 'rw' : 'ro'}`).sort(),
		Tmpfs: H.Tmpfs ?? null,
		TmpfsMounts: (H.Mounts ?? []).filter((m) => m.Type === 'tmpfs').map((m) => `${m.Target} ${m.TmpfsOptions?.SizeBytes ?? ''}`),
		PortBindings: sortObj(H.PortBindings),
		RestartPolicy: `${H.RestartPolicy?.Name || 'no'}:${H.RestartPolicy?.MaximumRetryCount ?? 0}`,
		Memory: H.Memory, MemoryReservation: H.MemoryReservation, NanoCpus: H.NanoCpus, PidsLimit: H.PidsLimit || null, ShmSize: H.ShmSize,
		CapAdd: H.CapAdd ?? null, CapDrop: H.CapDrop ?? null, SecurityOpt: H.SecurityOpt ?? null,
		ExtraHosts: (H.ExtraHosts ?? []).sort(), Dns: H.Dns ?? [], DnsSearch: H.DnsSearch ?? [],
		Ulimits: (H.Ulimits ?? []).map((u) => `${u.Name}=${u.Soft}:${u.Hard}`).sort(),
		Sysctls: sortObj(H.Sysctls), LogConfig: H.LogConfig, Init: !!H.Init, ReadonlyRootfs: H.ReadonlyRootfs,
		OomScoreAdj: H.OomScoreAdj, GroupAdd: H.GroupAdd ?? null, IpcMode: H.IpcMode, Privileged: H.Privileged,
		NetworkMode: rename(H.NetworkMode),
		Networks: nets
	};
}

function cleanup() {
	const ids = quiet('ps', '-aq', '--filter', 'name=^tm[xy]').stdout.trim().split('\n').filter(Boolean);
	if (ids.length) quiet('rm', '-f', ...ids);
	for (const p of ['tmxc', 'tmy']) quiet('compose', '-p', p, 'down', '-v', '--remove-orphans');
	for (const n of ['tmx-back', 'tmy_backend', 'tmy-public']) quiet('network', 'rm', n);
	for (const v of ['tmx-data', 'tmy_pgdata']) quiet('volume', 'rm', v);
}
afterAll(() => {
	cleanup();
	fs.rmSync(W, { recursive: true, force: true });
});

t('docker run → compose: docker compose 가 만든 컨테이너 설정이 원래 명령과 같음', () => {
	cleanup();
	quiet('pull', '-q', 'busybox:1.37');
	const runs = fs.readFileSync(FX + 'runs.sh', 'utf8');
	sh(asCreate(runs));
	const names = ['tmx-db', 'tmx-api', 'tmx-worker'];
	const want = inspect(names).map((c) => norm(c));
	quiet('rm', '-f', ...names);
	const { yaml, services } = DK.runToCompose(runs);
	fs.writeFileSync(FX + 'compose.out.yaml', yaml);
	try {
		sh('docker compose -p tmxc -f compose.out.yaml create --quiet-pull');
	} finally {
		fs.rmSync(FX + 'compose.out.yaml');
	}
	const got = inspect(names).map((c) => norm(c));
	for (let i = 0; i < names.length; i++) assert.deepEqual(got[i], want[i], names[i]);
	assert.deepEqual(services.flatMap((s) => s.notes.filter((n) => n.level === 'warn')), []);
});

t('compose → docker run: 만든 명령으로 만든 컨테이너 설정이 docker compose 와 같음', () => {
	cleanup();
	sh('docker compose -f compose.yaml create --quiet-pull');
	const names = ['tmy-db-1', 'tmy-api-1', 'tmy-worker-1'];
	const ids = Object.fromEntries(inspect(names).map((c) => [c.Id, c.Name.slice(1)]));
	// network_mode: service:api 는 compose 가 container:<id> 로 적는다
	const rename = (s) => (s?.startsWith('container:') ? `container:${ids[s.slice(10)] ?? s.slice(10)}` : s);
	const want = inspect(names).map((c) => norm(c, rename));
	sh('docker compose -f compose.yaml down');
	const { script, notes } = DK.composeToRun(fs.readFileSync(FX + 'compose.yaml', 'utf8'));
	sh(asCreate(script).replace(/^docker network create .*$/gm, '$& >/dev/null 2>&1 || true'));
	const ids2 = Object.fromEntries(inspect(names).map((c) => [c.Id, c.Name.slice(1)]));
	const rename2 = (s) => (s?.startsWith('container:') ? `container:${ids2[s.slice(10)] ?? s.slice(10)}` : s);
	const got = inspect(names).map((c) => norm(c, rename2));
	// volumes_from: ["db:ro"] — docker compose 는 :ro 를 무시하고(쓰기 가능), docker run 은 지킨다. 변환 결과의 안내에 적혀 있다
	assert.ok(notes.some((n) => /volumes_from 의 :ro/.test(n.text)));
	assert.deepEqual([want[2].Mounts, got[2].Mounts], [['bind /tmp /host-tmp ro', 'volume tmy_pgdata /var/lib/data rw'], ['bind /tmp /host-tmp ro', 'volume tmy_pgdata /var/lib/data ro']]);
	want[2].Mounts = got[2].Mounts;
	for (let i = 0; i < names.length; i++) assert.deepEqual(got[i], want[i], names[i]);
});

// ── Dockerfile ──

const DFX = new URL('../fixtures/dockerfile/', import.meta.url).pathname;
const check = (file, dir, platform) => {
	const r = spawnSync('docker', ['buildx', 'build', '-q', ...(platform ? ['--platform', platform] : []), '--call=check,format=json', '-f', file, W], { cwd: dir, encoding: 'utf8' });
	return JSON.parse(r.stdout);
};
const keys = (j) => (j.warnings ?? []).map((w) => `${w.location.ranges[0].start.line} ${w.ruleName}`).sort();

t('Dockerfile 점검: 지금 Docker 의 buildx --call=check 와 BuildKit 규칙이 같음', () => {
	for (const f of fs.readdirSync(DFX).filter((x) => x.endsWith('.Dockerfile'))) {
		const ref = check(f, DFX);
		const ours = DF.lintDockerfile(fs.readFileSync(DFX + f, 'utf8'), { baseEnv: ['PATH'] }).findings.filter((x) => x.buildkit).map((x) => `${x.line} ${x.rule}`).sort();
		assert.deepEqual(ours, keys(ref), f);
	}
});

t('Spring Boot Dockerfile 만들기: 옵션 조합 72개가 --call=check 경고 없이 통과 (베이스 이미지 태그 확인)', () => {
	const arm = os.arch() === 'arm64';
	let n = 0;
	for (const o of bootCombos()) {
		const df = DF.bootDockerfile(o);
		const f = path.join(W, `boot-${n++}.Dockerfile`);
		fs.writeFileSync(f, df);
		// eclipse-temurin:17-jre-alpine 은 amd64 전용이라 (만든 Dockerfile 에도 적혀 있음) arm64 에서는 확인할 수 없다
		if (arm && o.runtime === 'temurin-jre-alpine' && o.jdk === 17) {
			assert.match(df, /amd64 전용/);
			continue;
		}
		const r = check(f, W);
		assert.deepEqual([keys(r), r.buildError ?? null], [[], null], `${JSON.stringify(o)}\n${df}`);
		assert.deepEqual(DF.lintDockerfile(df).findings.filter((x) => x.buildkit), []);
	}
});

export function bootCombos() {
	const out = [];
	let i = 0;
	for (const build of ['gradle', 'maven'])
		for (const jdk of [17, 21, 25])
			for (const runtime of ['temurin-jre', 'temurin-jre-alpine', 'distroless', 'corretto'])
				for (const layers of ['tools', 'layertools', 'none']) {
					i++;
					out.push({ ...DF.BOOT_DEFAULTS, build, jdk, runtime, layers, cds: layers === 'tools' && i % 2 === 0, buildInDocker: i % 3 !== 0, cacheMount: i % 4 !== 0, healthcheck: i % 5 === 0, user: i % 6 !== 0, tz: i % 7 === 0 ? 'Asia/Seoul' : '' });
				}
	return out;
}
