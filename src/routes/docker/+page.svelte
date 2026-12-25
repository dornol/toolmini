<script lang="ts">
	import { onHandoff, sendTo } from '#lib/handoff.js';
	import { tabFromUrl, writeTabUrl } from '#lib/tab-url.js';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as B from '#lib/baseimage.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as D from '#lib/docker.js';
	import * as F from '#lib/dockerfile.js';
	import * as J from '#lib/jvm.js';
	import { isShowSettings, parseShowSettings, shownHeap, sameShown } from '#lib/showsettings.js';
	import * as K from '#lib/k8s.js';
	import * as S from '#lib/dockerstats.js';
	import * as DF from '#lib/dockerdf.js';
	import TopologyPanel from '#lib/TopologyPanel.svelte';
	import PsTab from './PsTab.svelte';

	type Tab = 'run' | 'dockerfile' | 'jvm' | 'stats' | 'df' | 'ps' | 'k8s' | 'topology';
	const TABS: [Tab, string][] = [
		['run', 'run ↔ compose'],
		['dockerfile', 'Dockerfile'],
		['jvm', 'JVM 메모리'],
		['stats', 'docker stats'],
		['df', '디스크 (system df)'],
		['ps', '컨테이너 상태 (ps·inspect)'],
		['k8s', 'compose → K8s'],
		['topology', '구조 그림 · 점검']
	];
	let tab = $state<Tab>('run');
	// ?tab=jvm 처럼 주소로 탭을 열 수 있게 (/jvm-flags 의 링크·공유한 링크)
	function setTab(t: Tab) {
		tab = t;
		writeTabUrl(t, 'run');
	}
	onMount(() => {
		tab = tabFromUrl(TABS.map(([k]) => k)) ?? tab;
	});

	// ── 구조 그림 (compose·K8s 매니페스트) ──
	let topoText = $state('');
	/** 다른 탭의 compose·매니페스트를 그림 탭에서 열기 */
	function showTopo(t: string) {
		topoText = t;
		tab = 'topology';
		scrollTo({ top: 0 });
	}

	// ── run ↔ compose ──
	const RUN_SAMPLE = `docker network create backend

docker run -d --name db --network backend \\
  -e POSTGRES_USER=app -e POSTGRES_PASSWORD='pa$$word' -e POSTGRES_DB=shop \\
  -v pgdata:/var/lib/postgresql/data \\
  --health-cmd 'pg_isready -U app' --health-interval 5s \\
  --restart unless-stopped postgres:16-alpine

docker run -d --name api --network backend -p 8080:8080 \\
  -e SPRING_PROFILES_ACTIVE=prod \\
  -e SPRING_DATASOURCE_URL=jdbc:postgresql://db:5432/shop \\
  -m 1g --cpus 1.5 -v $(pwd)/logs:/app/logs \\
  --restart unless-stopped ghcr.io/acme/api:1.4.2`;
	const COMPOSE_SAMPLE = `name: shop
services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: secret
      POSTGRES_DB: shop
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app"]
      interval: 5s
    restart: unless-stopped
  api:
    image: ghcr.io/acme/api:1.4.2
    ports:
      - "8080:8080"
    environment:
      SPRING_PROFILES_ACTIVE: prod
      SPRING_DATASOURCE_URL: jdbc:postgresql://db:5432/shop
    depends_on:
      db:
        condition: service_healthy
    deploy:
      resources:
        limits:
          memory: 1g
          cpus: "1.5"
volumes:
  pgdata:`;
	let dir = $state<'toCompose' | 'toRun'>('toCompose');
	let runIn = $state(RUN_SAMPLE);
	let composeIn = $state(COMPOSE_SAMPLE);
	let project = $state('app');
	let conv = $derived.by(() => {
		try {
			if (dir === 'toCompose') {
				if (!runIn.trim()) return null;
				const r = D.runToCompose(runIn);
				return { ok: true as const, out: r.yaml, notes: r.services.flatMap((s) => s.notes.map((n) => ({ ...n, text: `${s.name}: ${n.text}` }))) };
			}
			if (!composeIn.trim()) return null;
			const r = D.composeToRun(composeIn, project.trim() || 'app');
			return { ok: true as const, out: r.script, notes: r.notes };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	function swapDir() {
		if (conv?.ok) {
			if (dir === 'toCompose') composeIn = conv.out;
			else runIn = conv.out;
		}
		dir = dir === 'toCompose' ? 'toRun' : 'toCompose';
	}

	// ── Dockerfile ──
	const DF_SAMPLE = `FROM openjdk:17
MAINTAINER dev@example.com
ENV SPRING_PROFILES_ACTIVE prod
ARG DB_PASSWORD
RUN apt-get update
RUN apt-get install curl
WORKDIR app
ADD build/libs/app.jar app.jar
EXPOSE 8080/TCP
CMD java -Xmx512m -jar app.jar`;
	let dfMode = $state<'lint' | 'boot'>('boot');
	let dfIn = $state(DF_SAMPLE);
	let lint = $derived(dfIn.trim() ? F.lintDockerfile(dfIn) : null);
	let dfLines = $derived(dfIn.replace(/\r\n?/g, '\n').split('\n'));
	let bases = $derived(dfIn.trim() ? B.baseImages(dfIn) : []);
	let baseLines = $derived(B.vulnLines(bases));
	/** 베이스 이미지의 런타임·배포판을 /vuln 으로 넘겨 바로 검사 (지원 종료·취약점) */
	function checkBases() {
		if (baseLines.length && sendTo('vuln', baseLines.join('\n'), 'run')) goto(resolve('/vuln'));
	}
	const LEVEL_LABEL: Record<F.Level, string> = { error: '오류', warn: '경고', info: '제안' };
	const LEVEL_BADGE: Record<F.Level, string> = { error: 'badge-error', warn: 'badge-warning', info: 'badge-info' };
	let counts = $derived({
		error: lint?.findings.filter((f) => f.level === 'error').length ?? 0,
		warn: lint?.findings.filter((f) => f.level === 'warn').length ?? 0,
		info: lint?.findings.filter((f) => f.level === 'info').length ?? 0
	});

	let boot = $state<F.BootOptions>({ ...F.BOOT_DEFAULTS });
	let bootDf = $derived(F.bootDockerfile(boot));
	let bootIgnore = $derived(F.bootDockerignore(boot));
	let bootRun = $derived(`docker build -t my-app .\ndocker run --rm -p ${boot.port}:${boot.port} -m 1g --cpus 2 my-app`);
	let bootLint = $derived(F.lintDockerfile(bootDf).findings.filter((f) => f.level !== 'info'));
	$effect(() => {
		if (boot.layers !== 'tools' && boot.cds) boot.cds = false;
	});
	function lintThis() {
		dfIn = bootDf;
		dfMode = 'lint';
	}

	// ── JVM ──
	let memIn = $state('1g');
	let cpuIn = $state('2');
	let jdk = $state<17 | 21 | 25>(21);
	let hostMemIn = $state('16g');
	// java -XshowSettings 출력: 한도·JDK 를 칸에 채우고, JVM 이 찍은 최대 힙을 계산과 맞춘다 (showsettings.ts)
	let settingsText = $state('');
	const shown = $derived(settingsText.trim() && isShowSettings(settingsText) ? parseShowSettings(settingsText) : null);
	function applySettings(text: string) {
		settingsText = text;
		const s = isShowSettings(text) ? parseShowSettings(text) : null;
		if (!s) return;
		if (s.memLimit !== undefined) memIn = s.memLimit === null ? '' : `${Math.round(s.memLimit / J.Mi)}m`;
		if (s.provider) cpuIn = s.cpus === null ? '' : String(s.cpus);
		if (s.jdk === 17 || s.jdk === 21 || s.jdk === 25) jdk = s.jdk;
	}
	let hostCpu = $state(8);
	let ramPct = $state<number | null>(null);
	let threads = $state(250);
	let headroom = $state(0);
	let appClasses = $state(12500);
	let loadedIn = $state<number | null>(null);
	let toolOpts = $state('');
	let mem = $derived(memIn.trim() ? J.parseMem(memIn) : null);
	let memBad = $derived(!!memIn.trim() && mem == null);
	let cpus = $derived(cpuIn.trim() ? Number(cpuIn) : null);
	let cpuBad = $derived(cpus != null && (!isFinite(cpus) || cpus <= 0));
	let hostMem = $derived(J.parseMem(hostMemIn) ?? 16 * J.Gi);
	let ergo = $derived(J.ergonomics({ jdk, mem, host: hostMem, cpus: cpuBad ? null : cpus, hostCpus: Math.max(1, hostCpu || 1) }));
	let ergoPct = $derived(ramPct != null && ramPct > 0 && ramPct <= 100 ? J.ergonomics({ jdk, mem, host: hostMem, cpus: cpuBad ? null : cpus, hostCpus: Math.max(1, hostCpu || 1), maxRamPct: ramPct }) : null);
	let pk = $derived.by(() => {
		try {
			return J.paketo({ total: mem, threads: Math.max(0, threads || 0), headroom: Math.min(100, Math.max(0, headroom || 0)), loadedClasses: loadedIn, jvmClasses: J.JVM_CLASSES[jdk], appClasses: Math.max(0, appClasses || 0), opts: toolOpts });
		} catch (e) {
			return { ok: false as const, error: (e as Error).message, total: mem ?? J.Gi, loaded: 0, need: 0, regions: [] as J.Region[] };
		}
	});
	/** 이 메모리에 맞는 최대 스레드 수 (힙 64MiB 이상 남도록) */
	let maxThreads = $derived.by(() => {
		if (pk.ok || !pk.regions.length) return null;
		const total = pk.total;
		const fixedNoStack = pk.regions.filter((r) => r.key !== 'stack' && r.key !== 'heap' && r.key !== 'headroom').reduce((a, r) => a + r.bytes, 0);
		const stackPer = threads > 0 ? (pk.regions.find((r) => r.key === 'stack')?.bytes ?? 0) / threads : J.Mi;
		const room = total * (1 - headroom / 100) - fixedNoStack - 64 * J.Mi;
		return room > 0 && stackPer > 0 ? Math.floor(room / stackPer) : 0;
	});
	const REGION_COLOR: Record<J.Region['key'], string> = { heap: 'bg-primary', metaspace: 'bg-secondary', codeCache: 'bg-accent', direct: 'bg-info', stack: 'bg-warning', headroom: 'bg-base-300' };
	let paketoEnv = $derived(
		[`BPL_JVM_THREAD_COUNT=${threads}`, headroom ? `BPL_JVM_HEAD_ROOM=${headroom}` : '', loadedIn != null ? `BPL_JVM_LOADED_CLASS_COUNT=${loadedIn}` : ''].filter(Boolean).join('\n')
	);
	let jtoDocker = $derived(pk.ok ? `ENV JAVA_TOOL_OPTIONS="${pk.javaToolOptions}"` : '');
	let k8sRes = $derived(mem ? `resources:\n  requests:\n    memory: ${K.k8sMemory(mem) ?? mem}${cpus && !cpuBad ? `\n    cpu: ${K.k8sCpu(cpus)}` : ''}\n  limits:\n    memory: ${K.k8sMemory(mem) ?? mem}` : '');
	const GC_DESC: Record<string, string> = { G1: 'G1 GC', Serial: 'Serial GC', Parallel: 'Parallel GC', Z: 'ZGC' };

	// ── docker stats ──
	const STATS_HEAD = 'CONTAINER ID   NAME            CPU %     MEM USAGE / LIMIT     MEM %     NET I/O           BLOCK I/O         PIDS';
	const STATS_SAMPLE = `${STATS_HEAD}
3f2a9c1d7e40   shop-api-1      1.84%     441.2MiB / 512MiB     86.17%    18.4MB / 21.9MB   52.1MB / 4.1kB    61
8b7c6d5e4f31   shop-batch-1    0.27%     958.6MiB / 1GiB       93.61%    2.1MB / 1.4MB     310MB / 88.2MB    44
a1b2c3d4e5f6   shop-db-1       0.95%     212.7MiB / 15.53GiB   1.34%     9.8MB / 12.6MB    188MB / 402MB     12
c0ffee123456   shop-redis-1    0.31%     9.43MiB / 15.53GiB    0.06%     3.2MB / 2.9MB     1.2MB / 0B        6
0badc0de9876   shop-mail-1     0.02%     11.8MiB / 100MiB      11.80%    2.95kB / 1.9kB    918kB / 32.8kB    14`;
	const frame = (api: string, apiPct: string, worker: string, workerPct: string) => `${STATS_HEAD}
3f2a9c1d7e40   shop-api-1      2.10%     ${api} / 1GiB       ${apiPct}    18.4MB / 21.9MB   52.1MB / 4.1kB    63
7d6e5f4a3b2c   shop-worker-1   0.40%     ${worker} / 512MiB   ${workerPct}    1.1MB / 0.9MB     8.2MB / 0B        21`;
	const STATS_TREND = [frame('612.4MiB', '59.80%', '301.5MiB', '58.89%'), frame('655.1MiB', '63.97%', '298.2MiB', '58.24%'), frame('701.8MiB', '68.54%', '303.0MiB', '59.18%')].join('\n');
	let statsIn = $state(STATS_SAMPLE);
	let hostIn = $state('');
	let hostBytes = $derived(hostIn.trim() ? (S.parseSize(hostIn.replace(/^.*:\s*/, '')) ?? J.parseMem(hostIn)) : null);
	let hostBad = $derived(!!hostIn.trim() && hostBytes == null);
	let statsParsed = $derived(statsIn.trim() ? S.parseStats(statsIn) : null);
	let stats = $derived(statsParsed?.snapshots.length ? S.analyze(statsParsed, { host: hostBytes }) : null);
	const STATS_BADGE: Record<S.Level | 'ok', string> = { error: 'badge-error', warn: 'badge-warning', info: 'badge-info', ok: 'badge-success' };
	const STATS_LABEL: Record<S.Level | 'ok', string> = { error: '위험', warn: '주의', info: '참고', ok: '여유' };
	/** 컨테이너 한도를 JVM 메모리 탭으로 넘기기 */
	function toJvm(limit: number) {
		memIn = limit % J.Gi === 0 ? `${limit / J.Gi}g` : `${Math.round(limit / J.Mi)}m`;
		ramPct = null;
		tab = 'jvm';
		scrollTo({ top: 0 });
	}

	// ── docker system df ──
	// 예시: 빈 Docker(docker:dind) 안에 만든 가상 이미지·볼륨으로 받은 실제 출력 (tests/fixtures/dockerdf)
	const DISK_SAMPLE = `TYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE
Images          5         3         150.3MB   14.03MB (9%)
Containers      3         1         10.02MB   10.01MB (99%)
Local Volumes   3         1         26MB      18MB (69%)
Build Cache     8         0         206.1MB   60.05MB

Images space usage:

REPOSITORY   TAG       IMAGE ID       CREATED         SIZE      SHARED SIZE   UNIQUE SIZE   CONTAINERS
<none>       <none>    4be83974aa0a   2 seconds ago   20.2MB    6.14MB        14.02MB       0
app          2         241d42fae3de   3 seconds ago   66.2MB    6.14MB        60.03MB       1
tool         1         ae344fdecfaa   3 seconds ago   36.2MB    6.14MB        30.02MB       1
app          1         8e37ee82eec5   5 seconds ago   46.2MB    6.14MB        40.02MB       1
busybox      1.37      5b0da975d434   2 years ago     6.14MB    6.14MB        3.839kB       0

Containers space usage:

CONTAINER ID   IMAGE     COMMAND                  LOCAL VOLUMES   SIZE      CREATED         STATUS                     NAMES
28b71408165a   tool:1    "true"                   0               4.1kB     2 seconds ago   Exited (0) 2 seconds ago   once
c40bd1b59b70   app:2     "sh -c 'head -c 1000…"   0               10MB      2 seconds ago   Exited (0) 2 seconds ago   job
6e45bac9fffe   app:1     "sh -c 'head -c 8000…"   1               8.19kB    2 seconds ago   Up 2 seconds               web

Local Volumes space usage:

VOLUME NAME                                                        LINKS     SIZE
db-data                                                            1         8MB
old-cache                                                          0         12MB
df4547947c80ba6de216dc8b37c2e91ad5ea9621f81da6bdd4981d06d94545f4   0         6MB

Build cache usage: 206.1MB

CACHE ID       CACHE TYPE     SIZE      CREATED         LAST USED       USAGE     SHARED
mqrrvtktszpz   regular        40MB      5 seconds ago   4 seconds ago   1         true
i9nmmd9zxm2c   regular        60MB      4 seconds ago   4 seconds ago   1         false
8g37owmkmiso   regular        60MB      3 seconds ago   3 seconds ago   1         true
7cu3ewqa3bwu   regular        30MB      3 seconds ago   3 seconds ago   1         true
636equi7zxip   regular        14MB      2 seconds ago   2 seconds ago   1         true
p1lez064qzsn   source.local   8.19kB    5 seconds ago   2 seconds ago   5         false
wcjazkz44c7f   source.local   4.1kB     5 seconds ago   2 seconds ago   5         false
b48m5qe3j7yi   regular        1.9MB     5 seconds ago   2 seconds ago   5         true`;
	let dfText = $state(DISK_SAMPLE);
	let psText = $state('');
	let dfParsed = $derived(dfText.trim() ? DF.parseDf(dfText) : null);
	let dfa = $derived(dfParsed && (dfParsed.summary.length || dfParsed.images || dfParsed.volumes || dfParsed.containers || dfParsed.cache) ? DF.analyzeDf(dfParsed) : null);
	const DF_KIND: Record<DF.Kind, string> = { Images: '이미지', Containers: '컨테이너', 'Local Volumes': '볼륨', 'Build Cache': '빌드 캐시' };

	// ── compose → K8s ──
	let kIn = $state(COMPOSE_SAMPLE);
	let kOpt = $state<K.K8sOptions>({ ...K.K8S_DEFAULTS });
	let k8s = $derived.by(() => {
		if (!kIn.trim()) return null;
		try {
			return { ok: true as const, ...K.composeToK8s(kIn, kOpt) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	let kinds = $derived(k8s?.ok ? k8s.docs.map((d) => `${d.kind}/${(d.metadata as { name: string }).name}`) : []);

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('docker', (h) => {
		if (h.target === 'jvm') { tab = 'jvm'; applySettings(h.text); } else if (h.target === 'df') { tab = 'df'; dfText = h.text; } else if (h.target === 'ps') { tab = 'ps'; psText = h.text; } else if (h.target === 'stats') { tab = 'stats'; statsIn = h.text; } else if (h.target === 'topology') { tab = 'topology'; topoText = h.text; } else if (h.target === 'dockerfile') { tab = 'dockerfile'; dfMode = 'lint'; dfIn = h.text; } else if (h.target === 'compose') { tab = 'run'; dir = 'toRun'; composeIn = h.text; } else { tab = 'run'; dir = 'toCompose'; runIn = h.text; }
	});
</script>

<h1 class="page-title">Docker 도구</h1>
<p class="page-lead">
	docker run 과 compose 를 서로 바꾸고, Dockerfile 을 점검하거나 Spring Boot 용으로 새로 만들고, 컨테이너 메모리에서 JVM 힙이 얼마로 잡히는지 계산하고, <code>docker stats</code> 출력으로
	컨테이너마다 메모리 여유·한도 없음·늘어나는 컨테이너를 짚고, compose 를 Kubernetes 매니페스트로 옮깁니다. <strong>구조 그림</strong> 탭은 compose·Kubernetes 매니페스트를 그림으로 그리고 끊긴 연결(없는 네트워크·볼륨, selector·targetPort 불일치 등)을 찾습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	{#each TABS as [k, l] (k)}
		<button role="tab" aria-selected={tab === k} class={['tab', { 'tab-active': tab === k }]} onclick={() => setTab(k)}>{l}</button>
	{/each}
</div>

{#if tab === 'run'}
	<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
		<section class="panel mb-0 rounded-tl-none">
			<div class="card-body gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<div class="join" role="group" aria-label="변환 방향">
						<button class="btn btn-sm join-item {dir === 'toCompose' ? 'btn-neutral' : ''}" aria-pressed={dir === 'toCompose'} onclick={() => (dir = 'toCompose')}>run → compose</button>
						<button class="btn btn-sm join-item {dir === 'toRun' ? 'btn-neutral' : ''}" aria-pressed={dir === 'toRun'} onclick={() => (dir = 'toRun')}>compose → run</button>
					</div>
					<button class="btn btn-xs btn-ghost border-base-300" onclick={swapDir} disabled={!conv?.ok}>결과를 입력으로 ⇄</button>
					<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (dir === 'toCompose' ? (runIn = RUN_SAMPLE) : (composeIn = COMPOSE_SAMPLE))}>예시</button>
					{#if dir === 'toRun' && composeIn.trim()}<button class="btn btn-xs btn-ghost border-base-300" onclick={() => showTopo(composeIn)}>그림으로 보기</button>{/if}
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (dir === 'toCompose' ? (runIn = '') : (composeIn = ''))}>지우기</button>
				</div>
				{#if dir === 'toCompose'}
					<label class="text-sm" for="run-in">docker run 명령 <span class="text-base-content/70">(여러 개면 줄을 띄워 나열)</span></label>
					<textarea id="run-in" class="textarea h-80 w-full font-mono text-sm {conv && !conv.ok ? 'textarea-error' : ''}" spellcheck="false" bind:value={runIn}></textarea>
				{:else}
					<label class="text-sm" for="compose-in">compose.yaml</label>
					<textarea id="compose-in" class="textarea h-80 w-full font-mono text-sm {conv && !conv.ok ? 'textarea-error' : ''}" spellcheck="false" bind:value={composeIn}></textarea>
					<label class="text-sm">
						프로젝트 이름 <span class="text-base-content/70">(name: 이 없을 때 · 컨테이너·네트워크·볼륨 이름 앞에 붙음)</span>
						<input id="compose-project" class="input input-sm mt-1 w-full font-mono sm:w-48" bind:value={project} />
					</label>
				{/if}
			</div>
		</section>
		<section class="panel mb-0" aria-live="polite">
			<div class="card-body gap-3">
				{#if conv && !conv.ok}
					<div role="alert" class="alert alert-error alert-soft text-sm" id="run-error">{conv.error}</div>
				{:else if conv?.ok}
					<div class="flex items-center gap-2">
						<h2 class="font-semibold">{dir === 'toCompose' ? 'compose.yaml' : 'docker 명령'}</h2>
						{#if dir === 'toCompose'}<button class="btn btn-xs btn-ghost border-base-300 ml-auto" id="run-topo" onclick={() => showTopo(conv.out)}>그림으로 보기</button>{/if}
						<span class={{ 'ml-auto': dir !== 'toCompose' }}><CopyButton text={conv.out} /></span>
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로 스크롤되는 코드 영역을 키보드로도 스크롤하려면 포커스가 필요하다 -->
					<pre class="output overflow-x-auto break-normal! whitespace-pre!" id="run-out" tabindex="0" aria-label="변환 결과">{conv.out}</pre>
					{#if conv.notes.length}
						<ul class="space-y-1 text-sm" id="run-notes">
							{#each conv.notes as n, i (i)}
								<li class="flex gap-2"><span class="badge badge-sm {n.level === 'warn' ? 'badge-warning' : 'badge-ghost'} shrink-0">{n.level === 'warn' ? '주의' : '참고'}</span><span class="min-w-0">{n.text}</span></li>
							{/each}
						</ul>
					{/if}
					<p class="text-base-content/70 text-xs">
						{dir === 'toCompose'
							? '값 안의 $ 는 compose 가 변수로 읽으므로 $$ 로 바꿔 둡니다. $(pwd) 는 compose 파일 기준 ./ 로 바꿉니다.'
							: 'compose 파일이 있는 폴더에서 실행한다고 보고 상대 경로를 $(pwd) 로 바꿉니다. 서비스 이름은 네트워크 별칭으로 넣어 서로 찾을 수 있게 했습니다.'}
					</p>
				{:else}
					<p class="text-base-content/70 text-sm">왼쪽에 입력하세요.</p>
				{/if}
			</div>
		</section>
	</div>
{:else if tab === 'dockerfile'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="join" role="group" aria-label="Dockerfile 작업">
				<button class="btn btn-sm join-item {dfMode === 'boot' ? 'btn-neutral' : ''}" aria-pressed={dfMode === 'boot'} onclick={() => (dfMode = 'boot')}>Spring Boot 용 만들기</button>
				<button class="btn btn-sm join-item {dfMode === 'lint' ? 'btn-neutral' : ''}" aria-pressed={dfMode === 'lint'} onclick={() => (dfMode = 'lint')}>점검</button>
			</div>
			{#if dfMode === 'boot'}
				<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
					<div class="space-y-3 text-sm" id="boot-form">
						<fieldset class="space-y-1">
							<legend class="font-semibold">빌드 도구</legend>
							<div class="join" role="group" aria-label="빌드 도구">
								{#each [['gradle', 'Gradle'], ['maven', 'Maven']] as [v, l] (v)}
									<button class="btn btn-sm join-item {boot.build === v ? 'btn-neutral' : ''}" aria-pressed={boot.build === v} onclick={() => (boot.build = v as 'gradle' | 'maven')}>{l}</button>
								{/each}
							</div>
						</fieldset>
						<fieldset class="space-y-1">
							<legend class="font-semibold">JDK</legend>
							<div class="join" role="group" aria-label="JDK 버전">
								{#each [17, 21, 25] as v (v)}
									<button class="btn btn-sm join-item {boot.jdk === v ? 'btn-neutral' : ''}" aria-pressed={boot.jdk === v} onclick={() => (boot.jdk = v as 17 | 21 | 25)}>{v}</button>
								{/each}
							</div>
							<p class="text-base-content/70 text-xs">build.gradle 의 toolchain / pom.xml 의 java.version 과 맞추세요.</p>
						</fieldset>
						<label class="block">
							<span class="font-semibold">실행 이미지</span>
							<select id="boot-runtime" class="select select-sm mt-1 w-full" bind:value={boot.runtime}>
								<option value="temurin-jre">eclipse-temurin JRE (Ubuntu)</option>
								<option value="temurin-jre-alpine">eclipse-temurin JRE Alpine (작음)</option>
								<option value="distroless">distroless (쉘 없음, nonroot)</option>
								<option value="corretto">Amazon Corretto (AL2023)</option>
							</select>
						</label>
						<label class="block">
							<span class="font-semibold">jar 층 나누기</span>
							<select id="boot-layers" class="select select-sm mt-1 w-full" bind:value={boot.layers}>
								<option value="tools">-Djarmode=tools (Boot 3.3 이상)</option>
								<option value="layertools">-Djarmode=layertools (Boot 2.3 ~ 3.2)</option>
								<option value="none">나누지 않음 (jar 하나)</option>
							</select>
							<span class="text-base-content/70 mt-1 block text-xs">의존성 층을 따로 두면 코드만 고쳤을 때 작은 층만 다시 올라갑니다. Boot 4 에는 layertools 가 없습니다.</span>
						</label>
						<div class="grid grid-cols-2 gap-2">
							<label class="block">
								<span class="font-semibold">포트</span>
								<input id="boot-port" type="number" min="1" max="65535" class="input input-sm mt-1 w-full" bind:value={boot.port} />
							</label>
							<label class="block">
								<span class="font-semibold">힙 비율 %</span>
								<input id="boot-ram" type="number" min="10" max="95" class="input input-sm mt-1 w-full" bind:value={boot.ramPercent} />
							</label>
						</div>
						<label class="block">
							<span class="font-semibold">시간대</span> <span class="text-base-content/70">(비우면 UTC)</span>
							<input id="boot-tz" class="input input-sm mt-1 w-full font-mono" placeholder="Asia/Seoul" bind:value={boot.tz} />
						</label>
						<div class="space-y-1">
							<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={boot.buildInDocker} /> Docker 안에서 빌드 (멀티 스테이지)</label>
							<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={boot.cacheMount} disabled={!boot.buildInDocker} /> 의존성 캐시 마운트</label>
							<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={boot.user} disabled={boot.runtime === 'distroless'} /> root 아닌 사용자로 실행</label>
							<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={boot.healthcheck} disabled={boot.runtime === 'distroless'} /> HEALTHCHECK (actuator)</label>
							<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={boot.cds} disabled={boot.layers !== 'tools' || boot.runtime === 'distroless'} /> CDS 로 시작 시간 줄이기</label>
						</div>
						<p class="text-base-content/70 text-xs">
							Gradle·Maven 프로젝트를 이 Dockerfile 로 실제 빌드해 띄우고 /actuator/health 가 UP 인지 확인한 조합들입니다 (Boot 3.2·4.2, JDK 17·21·25).
						</p>
					</div>
					<div class="min-w-0 space-y-3">
						<div class="flex flex-wrap items-center gap-2">
							<h2 class="font-semibold">Dockerfile</h2>
							{#if bootLint.length === 0}<span class="badge badge-soft badge-success badge-sm">점검 통과</span>{/if}
							<span class="ml-auto flex gap-1"><button class="btn btn-xs btn-ghost border-base-300" onclick={lintThis}>점검 탭에서 열기</button><CopyButton text={bootDf} /></span>
						</div>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로 스크롤되는 코드 영역을 키보드로도 스크롤하려면 포커스가 필요하다 -->
						<pre class="output overflow-x-auto break-normal! whitespace-pre!" id="boot-out" tabindex="0" aria-label="Dockerfile">{bootDf}</pre>
						<div class="flex items-center gap-2">
							<h2 class="font-semibold">.dockerignore</h2>
							<span class="ml-auto"><CopyButton text={bootIgnore} /></span>
						</div>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로 스크롤되는 코드 영역을 키보드로도 스크롤하려면 포커스가 필요하다 -->
						<pre class="output overflow-x-auto break-normal! whitespace-pre!" id="boot-ignore" tabindex="0" aria-label=".dockerignore">{bootIgnore}</pre>
						<div class="flex items-center gap-2">
							<h2 class="font-semibold">빌드 · 실행</h2>
							<span class="ml-auto"><CopyButton text={bootRun} /></span>
						</div>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로 스크롤되는 코드 영역을 키보드로도 스크롤하려면 포커스가 필요하다 -->
						<pre class="output overflow-x-auto break-normal! whitespace-pre!" tabindex="0" aria-label="빌드·실행 명령">{bootRun}</pre>
						{#if !boot.buildInDocker}
							<p class="text-base-content/70 text-xs">먼저 <code>{boot.build === 'gradle' ? './gradlew bootJar' : './mvnw package -DskipTests'}</code> 로 jar 를 만든 뒤 빌드하세요.</p>
						{/if}
					</div>
				</div>
			{:else}
				<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
					<div class="min-w-0 space-y-2">
						<div class="flex items-center gap-2">
							<label class="text-sm font-semibold" for="df-in">Dockerfile</label>
							<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (dfIn = DF_SAMPLE)}>예시</button>
							<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (dfIn = '')}>지우기</button>
						</div>
						<textarea id="df-in" class="textarea h-96 w-full font-mono text-sm" spellcheck="false" bind:value={dfIn}></textarea>
					</div>
					<div class="min-w-0 space-y-2" aria-live="polite">
						{#if lint}
							<div class="flex flex-wrap items-center gap-2" id="df-summary">
								<span class="badge badge-soft badge-error">오류 {counts.error}</span>
								<span class="badge badge-soft badge-warning">경고 {counts.warn}</span>
								<span class="badge badge-soft badge-info">제안 {counts.info}</span>
							</div>
							{#if lint.findings.length === 0}
								<div role="status" class="alert alert-success alert-soft text-sm">찾은 문제가 없습니다.</div>
							{/if}
							<ul class="divide-base-300 divide-y" id="df-findings">
								{#each lint.findings as f, i (i)}
									<li class="py-2 text-sm" data-rule={f.rule}>
										<div class="flex flex-wrap items-center gap-2">
											<span class="badge badge-sm {LEVEL_BADGE[f.level]}">{LEVEL_LABEL[f.level]}</span>
											<span class="text-base-content/70 font-mono text-xs">{f.line}줄</span>
											<span class="font-mono text-xs">{f.rule}</span>
											{#if f.buildkit}<span class="badge badge-ghost badge-xs" title="docker build --check 도 같은 경고를 냅니다">BuildKit</span>{/if}
										</div>
										<p class="mt-1">{f.message}</p>
										{#if dfLines[f.line - 1]?.trim()}<code class="text-base-content/70 mt-1 block truncate text-xs">{dfLines[f.line - 1].trim()}</code>{/if}
										{#if f.fix}<p class="mt-1 text-xs"><span class="text-base-content/70">고치기:</span> <code class="break-all">{f.fix}</code></p>{/if}
									</li>
								{/each}
							</ul>
							{#if bases.length}
								<div class="space-y-2" id="df-bases">
									<div class="flex flex-wrap items-center gap-2">
										<h2 class="font-semibold">베이스 이미지</h2>
										{#if baseLines.length}<button class="btn btn-xs btn-ghost border-base-300 ml-auto" id="df-bases-check" onclick={checkBases} title="endoflife.date·OSV 에 물어봅니다">지원 종료·취약점 확인</button>{/if}
									</div>
									<ul class="divide-base-300 divide-y text-sm">
										{#each bases as b (b.line)}
											{const cmd = $derived(B.versionCommand(b))}
											<li class="py-2" data-image={b.image}>
												<div class="flex flex-wrap items-center gap-2">
													<span class="text-base-content/70 font-mono text-xs">{b.line}줄</span>
													<code class="text-xs break-all">{b.image}</code>
													{#if b.stage}<span class="badge badge-ghost badge-xs">{b.stage}</span>{/if}
													{#if b.final}<span class="badge badge-ghost badge-xs" title="마지막 단계: 실제로 배포되는 이미지">배포</span>{/if}
												</div>
												<p class="mt-1">
													{#if b.product}<span class="font-semibold">{b.product.name} {b.product.version}</span>{#if b.product.series}<span class="text-base-content/70 ml-1">(계열)</span>{/if}{/if}{#if b.product && b.os}<span class="text-base-content/70 mx-1.5" aria-hidden="true">·</span>{/if}{#if b.os}<span>{b.os.label}{b.os.version ? ` ${b.os.version}` : ' (판 모름)'}</span>{/if}
												</p>
												{#each b.notes as n (n)}<p class="text-base-content/70 text-xs">· {n}</p>{/each}
												{#if cmd && (b.product?.series || !b.os?.version)}<div class="mt-1 flex items-center gap-2"><code class="text-base-content/70 min-w-0 truncate text-xs">{cmd}</code><CopyButton text={cmd} /></div>{/if}
											</li>
										{/each}
									</ul>
									{#if baseLines.length}<p class="text-base-content/70 text-xs">「지원 종료·취약점 확인」은 <code>{baseLines.join(' · ')}</code> 를 취약점 검사로 넘겨 바로 묻습니다. 계열만 적힌 것은 지원 종료만 봅니다.</p>{/if}
								</div>
							{/if}
							<p class="text-base-content/70 text-xs">
								BuildKit 표시가 붙은 규칙은 <code>docker build --check</code> 와 같은 기준입니다(무작위 Dockerfile 수백 개로 대조). DF 로 시작하는 규칙은 hadolint 등에서 쓰는 모범 사례입니다.
							</p>
						{:else}
							<p class="text-base-content/70 text-sm">Dockerfile 을 붙여 넣으세요.</p>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	</section>
{:else if tab === 'jvm'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
				<label class="block">
					<span class="font-semibold">컨테이너 메모리</span>
					<input id="jvm-mem" class="input input-sm mt-1 w-full font-mono {memBad ? 'input-error' : ''}" placeholder="1g, 512Mi, 비우면 제한 없음" bind:value={memIn} aria-invalid={memBad} />
				</label>
				<label class="block">
					<span class="font-semibold">CPU</span>
					<input id="jvm-cpu" class="input input-sm mt-1 w-full font-mono {cpuBad ? 'input-error' : ''}" placeholder="1.5, 비우면 제한 없음" bind:value={cpuIn} aria-invalid={cpuBad} />
				</label>
				<fieldset>
					<legend class="font-semibold">JDK</legend>
					<div class="join mt-1" role="group" aria-label="JDK 버전">
						{#each [17, 21, 25] as v (v)}
							<button class="btn btn-sm join-item {jdk === v ? 'btn-neutral' : ''}" aria-pressed={jdk === v} onclick={() => (jdk = v as 17 | 21 | 25)}>{v}</button>
						{/each}
					</div>
				</fieldset>
				<div class="grid grid-cols-2 gap-2">
					<label class="block">
						<span class="font-semibold">노드 메모리</span>
						<input id="jvm-host" class="input input-sm mt-1 w-full font-mono" bind:value={hostMemIn} />
					</label>
					<label class="block">
						<span class="font-semibold">노드 CPU</span>
						<input id="jvm-hostcpu" type="number" min="1" class="input input-sm mt-1 w-full" bind:value={hostCpu} />
					</label>
				</div>
			</div>
			{#if memBad}<p class="text-error text-sm" role="alert">메모리는 512m, 1g, 1.5G, 512Mi 처럼 적으세요.</p>{/if}
			<details class="text-sm" open={!!settingsText}>
				<summary class="cursor-pointer">컨테이너 안에서 찍은 <code>java -XshowSettings:all -version</code> 출력으로 채우기</summary>
				<p class="text-base-content/70 mt-1 text-xs">
					<code>:system</code> 은 cgroup 한도(메모리·CPU), <code>:vm</code> 은 JVM 이 잡은 최대 힙을 찍습니다 (둘을 같이 주면 마지막 것만 나와 <code>:all</code> 이 둘 다). 예: <code>docker exec 컨테이너 java -XshowSettings:all -version</code>
				</p>
				<textarea id="jvm-settings" class="textarea mt-1 h-24 w-full font-mono text-xs" value={settingsText} oninput={(e) => applySettings(e.currentTarget.value)} spellcheck="false" placeholder={'VM settings:\n    Max. Heap Size (Estimated): 247.50M\n...\nOperating System Metrics:\n    Memory Limit: 1.00G'}></textarea>
				{#if settingsText.trim() && !shown}<p class="text-base-content/70 text-xs">-XshowSettings 출력이 아닙니다 (VM settings: · Operating System Metrics: 가 있어야).</p>{/if}
				{#if shown}
					<p class="mt-1 text-xs" id="jvm-settings-read">
						읽은 값: 메모리 {shown.memLimit === undefined ? '(줄 없음: :system 이나 :all 로)' : shown.memLimit === null ? '제한 없음' : J.fmtMem(shown.memLimit)} · CPU {shown.provider ? (shown.cpus ?? `제한 없음 (보이는 CPU ${shown.effectiveCpus})`) : '(줄 없음)'}{shown.jdk ? ` · JDK ${shown.jdk}` : ''}{shown.jdk && ![17, 21, 25].includes(shown.jdk) ? ' (이 계산은 17·21·25 만)' : ''}
					</p>
					{#if shown.maxHeapShown !== null}
						{const want = $derived(shownHeap(ergo.maxHeap, ergo.gc))}
						{#if sameShown(shown.maxHeapShown, want)}
							<p class="text-success mt-1" id="jvm-settings-cmp">✓ JVM 이 찍은 최대 힙 {J.fmtMem(shown.maxHeapShown, 2)} 이 아래 계산(옵션 없이 띄웠을 때)과 같습니다{ergo.gc === 'Serial' ? ' — Serial GC 는 생존 공간 한 칸을 빼고 찍어 MaxHeapSize 보다 조금 작게 보입니다' : ''}.</p>
						{:else}
							<p class="text-warning mt-1" id="jvm-settings-cmp">
								JVM 이 찍은 최대 힙 {J.fmtMem(shown.maxHeapShown, 2)}, 아래 계산으로는 {J.fmtMem(want, 2)}: 실행 옵션(-Xmx·-XX:MaxRAMPercentage·JAVA_TOOL_OPTIONS)을 주고 찍었거나{shown.memLimit === null ? ', 메모리 제한이 없어 노드 메모리(위 칸)가 실제와 다를' : ''} 수 있습니다.
							</p>
						{/if}
					{/if}
				{/if}
			</details>

			<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
				<div class="min-w-0 space-y-3" id="jvm-ergo">
					<h2 class="section-title mb-0">옵션 없이 java -jar 로 띄우면</h2>
					<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
						<dt class="text-base-content/70">최대 힙</dt>
						<dd><span class="font-mono font-semibold" id="ergo-heap">{J.fmtMem(ergo.maxHeap)}</span> <span class="text-base-content/70">({Math.round((ergo.maxHeap / ergo.phys) * 100)}%)</span></dd>
						<dt class="text-base-content/70">시작 힙</dt>
						<dd class="font-mono">{J.fmtMem(ergo.initialHeap)}</dd>
						<dt class="text-base-content/70">GC</dt>
						<dd><span class="font-semibold" id="ergo-gc">{GC_DESC[ergo.gc]}</span> <span class="text-base-content/70">— {ergo.gcReason}</span></dd>
						<dt class="text-base-content/70">CPU 수</dt>
						<dd><span class="font-mono" id="ergo-cpu">{ergo.cpuCount}</span> <span class="text-base-content/70">(Runtime.availableProcessors, 소수는 올림)</span></dd>
					</dl>
					{#if ergo.maxHeap / ergo.phys < 0.3 && ergo.phys >= 512 * J.Mi}
						<div role="note" class="alert alert-warning alert-soft text-sm">
							기본값(25%)이면 메모리 {J.fmtMem(ergo.phys)} 중 {J.fmtMem(ergo.maxHeap)} 만 힙으로 씁니다. 컨테이너 하나에 JVM 하나라면 MaxRAMPercentage 를 올리세요.
						</div>
					{/if}
					{#each ergo.notes as n (n)}<p class="text-sm">· {n}</p>{/each}
					<label class="block text-sm">
						<span class="font-semibold">-XX:MaxRAMPercentage</span> <span class="text-base-content/70">(넣어 보기)</span>
						<input id="jvm-pct" type="number" min="1" max="100" step="5" class="input input-sm mt-1 ml-2 w-24" placeholder="75" bind:value={ramPct} />
					</label>
					{#if ergoPct}
						{const left = $derived(ergoPct.phys - ergoPct.maxHeap)}
						<p class="text-sm" id="ergo-pct">
							최대 힙 <span class="font-mono font-semibold">{J.fmtMem(ergoPct.maxHeap)}</span>, 힙 밖에 남는 메모리 <span class="font-mono font-semibold">{J.fmtMem(left)}</span>
						</p>
						{#if left < 300 * J.Mi}
							<div role="note" class="alert alert-warning alert-soft text-sm">
								힙 밖(Metaspace·스레드 스택·코드 캐시·Direct 버퍼)에 {J.fmtMem(left)} 만 남습니다. Spring Boot 는 보통 200~350 MiB 를 쓰므로 OOMKilled 가 날 수 있습니다.
							</div>
						{/if}
						{#each ergoPct.notes.filter((n) => !ergo.notes.includes(n)) as n (n)}<p class="text-sm">· {n}</p>{/each}
						<div class="flex items-center gap-2"><code class="min-w-0 text-xs break-all">JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage={ramPct}</code><CopyButton text={`JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=${ramPct}`} /></div>
					{/if}
					<p class="text-base-content/70 text-xs">eclipse-temurin 17·21·25 컨테이너를 메모리·CPU 제한을 바꿔 가며 띄워 잰 값과 맞췄습니다 (힙 크기·GC·CPU 수 400가지).</p>
				</div>

				<div class="min-w-0 space-y-3" id="jvm-paketo">
					<h2 class="section-title mb-0">메모리 계산기 방식 (Paketo · bootBuildImage)</h2>
					<p class="text-base-content/70 text-xs">
						힙을 비율로 잡지 않고, 메모리에서 Metaspace·코드 캐시·스레드 스택을 먼저 빼고 남는 만큼을 힙으로 줍니다. <code>./gradlew bootBuildImage</code> 이미지가 띄울 때
						이렇게 계산합니다.
					</p>
					<div class="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
						<label class="block">스레드 수 <input id="pk-threads" type="number" min="0" class="input input-sm mt-1 w-full" bind:value={threads} /></label>
						<label class="block">여유분 % <input id="pk-headroom" type="number" min="0" max="100" class="input input-sm mt-1 w-full" bind:value={headroom} /></label>
						<label class="block">앱 클래스 수 <input id="pk-app" type="number" min="0" step="500" class="input input-sm mt-1 w-full" bind:value={appClasses} /></label>
					</div>
					<p class="text-base-content/70 text-xs">
						스레드 250개는 Tomcat 기본 최대 200개 + 여유입니다. 앱 클래스 수는 jar 안 .class 개수(의존성 포함)로, Boot 4 web+actuator 가 약 12,500개입니다. JVM 클래스 {J.JVM_CLASSES[jdk].toLocaleString()}개는
						JDK {jdk} 기준으로 넣습니다.
					</p>
					<label class="block text-sm">
						JAVA_TOOL_OPTIONS 에 이미 넣은 값 <span class="text-base-content/70">(-Xss, -Xmx 등은 그대로 쓰고 나머지만 계산)</span>
						<input id="pk-opts" class="input input-sm mt-1 w-full font-mono" placeholder="-Xss512k" bind:value={toolOpts} />
					</label>
					{#if pk.ok}
						<div class="bg-base-200 flex h-6 w-full overflow-hidden rounded" role="img" aria-label="메모리 영역 비율: {pk.regions.filter((r) => r.bytes).map((r) => `${r.label} ${J.fmtMem(r.bytes)}`).join(', ')}">
							{#each pk.regions.filter((r) => r.bytes > 0) as r (r.key)}
								<div class={REGION_COLOR[r.key]} style="width: {(r.bytes / pk.total) * 100}%" title="{r.label} {J.fmtMem(r.bytes)}"></div>
							{/each}
						</div>
						<table class="table-sm table" id="pk-table">
							<tbody>
								{#each pk.regions.filter((r) => r.bytes > 0 || r.key === 'heap') as r (r.key)}
									<tr>
										<td><span class="mr-1 inline-block size-3 rounded-sm align-middle {REGION_COLOR[r.key]}" aria-hidden="true"></span>{r.label}</td>
										<td class="text-right font-mono">{J.fmtMem(r.bytes)}</td>
										<td class="font-mono text-xs break-all">{r.flag}{r.user ? ' (직접 지정)' : ''}</td>
									</tr>
								{/each}
							</tbody>
						</table>
						<div class="flex items-center gap-2">
							<h3 class="text-sm font-semibold">계산된 JAVA_TOOL_OPTIONS</h3>
							<span class="ml-auto"><CopyButton text={pk.javaToolOptions} /></span>
						</div>
						<pre class="output" id="pk-out">{pk.javaToolOptions}</pre>
						<div class="flex items-center gap-2 text-sm">
							<span class="text-base-content/70">Dockerfile 에 그대로 넣으려면</span>
							<span class="ml-auto"><CopyButton text={jtoDocker} /></span>
						</div>
						<p class="text-base-content/70 text-xs">bootBuildImage 이미지라면 위 값을 넣지 말고 환경 변수로 계산기를 조절하세요: <code>{paketoEnv.replace(/\n/g, ' ')}</code></p>
					{:else}
						<div role="alert" class="alert alert-error alert-soft text-sm" id="pk-error">
							<div>
								<p class="font-semibold">이 설정으로는 JVM 이 뜨지 않습니다</p>
								<p>{pk.error}</p>
								{#if pk.need}<p class="mt-1">메모리를 <span class="font-mono">{J.fmtMem(pk.need + 64 * J.Mi, 0)}</span> 이상으로 올리거나{#if maxThreads != null && maxThreads > 0}, 스레드 수를 <span class="font-mono">{maxThreads}</span> 개 이하로 줄이세요 (BPL_JVM_THREAD_COUNT){/if}.</p>{/if}
							</div>
						</div>
						{#if pk.regions.length}
							<table class="table-sm table">
								<tbody>
									{#each pk.regions.filter((r) => r.bytes > 0) as r (r.key)}
										<tr><td>{r.label}</td><td class="text-right font-mono">{J.fmtMem(r.bytes)}</td></tr>
									{/each}
								</tbody>
							</table>
						{/if}
					{/if}
					<p class="text-base-content/70 text-xs">Paketo libjvm 의 계산 코드를 그대로 옮겨 원본(Go)과 3,000가지 입력으로 대조했습니다.</p>
				</div>
			</div>
			{#if k8sRes}
				<div class="flex items-center gap-2 text-sm">
					<span class="text-base-content/70">K8s 에서는 requests.memory 를 limits 와 같게 두면 노드 메모리가 모자라도 먼저 쫓겨나지 않습니다.</span>
					<span class="ml-auto"><CopyButton text={k8sRes} label="resources 복사" /></span>
				</div>
			{/if}
		</div>
	</section>
{:else if tab === 'stats'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<label class="text-sm font-semibold" for="stats-in">docker stats 출력</label>
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (statsIn = STATS_SAMPLE)}>예시</button>
				<button class="btn btn-xs btn-ghost border-base-300" id="stats-trend-sample" onclick={() => (statsIn = STATS_TREND)}>세 번 잰 예시</button>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (statsIn = '')}>지우기</button>
			</div>
			<textarea id="stats-in" class="textarea h-48 w-full font-mono text-xs" spellcheck="false" bind:value={statsIn} placeholder="docker stats --no-stream 결과를 붙여 넣으세요"></textarea>
			<div class="flex flex-wrap items-end gap-3 text-sm">
				<label class="block">
					<span class="font-semibold">호스트 메모리</span> <span class="text-base-content/70">(선택, docker info 의 Total Memory)</span>
					<input id="stats-host" class="input input-sm mt-1 block w-48 font-mono {hostBad ? 'input-error' : ''}" placeholder="7.748GiB" bind:value={hostIn} aria-invalid={hostBad} />
				</label>
				<p class="text-base-content/70 min-w-0 flex-1 text-xs">
					<code>docker stats --no-stream</code>, 멈춘 것까지 <code>-a</code>, <code>docker compose stats --no-stream</code>, <code>--format json</code>, <code>kubectl top pods</code>(<code>-A</code>·<code>--containers</code>)를 받습니다. 시간에 따라 늘어나는지 보려면 결과를 여러 번
					이어 붙이거나 <code>timeout 30 docker stats &gt; stats.txt</code> 로 받은 파일을 그대로 넣으세요. kubectl top 은 한도를 찍지 않으니 아래 명령의 출력도 이어 붙이세요.
				</p>
			</div>

			<div class="flex items-center gap-2"><code class="text-base-content/70 min-w-0 truncate text-xs" title="파드마다 컨테이너=한도 (limits.memory)">{S.K8S_LIMIT_CMD}</code><CopyButton text={S.K8S_LIMIT_CMD} label="한도 명령 복사" /></div>
			{#if statsIn.trim() && !stats}
				<div role="alert" class="alert alert-warning alert-soft text-sm" id="stats-error">컨테이너 줄을 찾지 못했습니다. <code>docker stats --no-stream</code> 의 머리줄(CONTAINER ID · NAME · MEM USAGE / LIMIT)까지 함께 붙여 넣으세요.</div>
			{:else if stats}
				<dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4" id="stats-summary">
					<div><dt class="text-base-content/70">컨테이너</dt><dd><span class="font-semibold">{stats.running}개</span>{#if stats.stopped}{' '}<span class="text-base-content/70">(멈춤 {stats.stopped}개)</span>{/if}</dd></div>
					<div>
						<dt class="text-base-content/70">사용 합계</dt>
						<dd><span class="font-mono font-semibold" id="stats-usage">{S.fmt(stats.usage)}</span>{#if stats.host}{' '}<span class="text-base-content/70">(호스트의 {((stats.usage / stats.host.bytes) * 100).toFixed(0)}%)</span>{/if}</dd>
					</div>
					<div>
						<dt class="text-base-content/70">한도 합계</dt>
						<dd>{#if stats.host || stats.kind === 'k8s'}<span class="font-mono font-semibold" id="stats-limits">{S.fmt(stats.limitSum)}</span>{' '}<span class="text-base-content/70">({stats.limited}개{stats.noLimit ? `, 한도 없음 ${stats.noLimit}개` : ''})</span>{:else}<span class="text-base-content/70">호스트 메모리를 알아야 셉니다</span>{/if}</dd>
					</div>
					<div class={{ hidden: stats.kind === 'k8s' }}>
						<dt class="text-base-content/70">호스트 메모리</dt>
						<dd>{#if stats.host}<span class="font-mono font-semibold" id="stats-hostval">{S.fmt(stats.host.bytes)}</span>{' '}<span class="text-base-content/70">{stats.host.from === 'input' ? '(넣은 값)' : '(한도 없는 컨테이너의 LIMIT)'}</span>{:else}<span class="text-base-content/70">모름</span>{/if}</dd>
					</div>
				</dl>
				{#if stats.snapshots > 1}<p class="text-sm" id="stats-snaps">{stats.snapshots}번 잰 결과입니다. 표는 마지막 값이고, 처음과 비교한 변화를 함께 봅니다.</p>{/if}
				{#each stats.notes as n, i (i)}
					<div role="note" class="alert {n.level === 'warn' ? 'alert-warning' : 'alert-info'} alert-soft text-sm">{n.text}</div>
				{/each}
				<div class="overflow-x-auto">
					<table class="table-sm table" id="stats-table">
						<thead>
							<tr><th>컨테이너</th><th class="text-right">사용</th><th class="text-right">한도</th><th class="w-40">사용률</th><th class="text-right">여유</th>{#if stats.snapshots > 1}<th class="text-right">변화</th>{/if}<th class="text-right">PIDS</th><th class="text-right">CPU</th><th></th></tr>
						</thead>
						<tbody>
							{#each stats.items as x (x.row.name)}
								<tr data-name={x.row.name}>
									<td class="font-mono text-xs break-all"><span class="badge badge-xs {STATS_BADGE[x.level]} mr-1">{STATS_LABEL[x.level]}</span>{x.row.name}</td>
									<td class="text-right font-mono">{x.row.usage != null ? S.fmt(x.row.usage) : '—'}</td>
									<td class="text-right font-mono">{x.stopped ? '멈춤' : x.noLimit ? '없음' : x.row.limit != null ? S.fmt(x.row.limit) : '—'}</td>
									<td>
										{#if x.pct != null}
											<div class="flex items-center gap-2">
												<progress class="progress w-24 {x.pct >= 90 ? 'progress-error' : x.pct >= 80 ? 'progress-warning' : 'progress-success'}" value={Math.min(100, x.pct)} max="100" aria-label="{x.row.name} 사용률"></progress>
												<span class="font-mono text-xs">{x.pct.toFixed(1)}%</span>
											</div>
										{:else if x.noLimit && stats.host && x.row.usage != null}
											<span class="text-base-content/70 font-mono text-xs">호스트의 {((x.row.usage / stats.host.bytes) * 100).toFixed(1)}%</span>
										{/if}
									</td>
									<td class="text-right font-mono">{x.free != null ? S.fmt(x.free) : ''}</td>
									{#if stats.snapshots > 1}<td class="text-right font-mono text-xs {x.trend?.rising ? 'text-warning font-semibold' : ''}">{x.trend && x.trend.last !== x.trend.first ? `${x.trend.last > x.trend.first ? '+' : ''}${S.fmt(x.trend.last - x.trend.first)}` : ''}</td>{/if}
									<td class="text-right font-mono">{x.row.pids ?? ''}</td>
									<td class="text-right font-mono text-xs">{x.row.cpu != null ? `${x.row.cpu}%` : ''}</td>
									<td>{#if !x.stopped && !x.noLimit && x.row.limit}<button class="btn btn-xs btn-ghost border-base-300 whitespace-nowrap" onclick={() => toJvm(x.row.limit!)} title="이 한도로 JVM 힙이 얼마로 잡히는지 계산">JVM 힙 계산</button>{/if}</td>
								</tr>
								{#each x.notes as n, i (i)}
									<tr class="border-0"><td colspan={stats.snapshots > 1 ? 9 : 8} class="pt-0 pl-8 text-xs"><span class={n.level === 'error' ? 'text-error' : n.level === 'warn' ? 'text-warning' : 'text-base-content/70'}>{n.text}</span></td></tr>
								{/each}
							{/each}
						</tbody>
					</table>
				</div>
				<div class="flex items-center gap-2"><span class="text-base-content/70 text-xs">요약을 글로 복사해 공유할 수 있습니다.</span><span class="ml-auto"><CopyButton text={S.summaryText(stats)} label="요약 복사" /></span></div>
				{#if statsParsed?.skipped.length}<p class="text-base-content/70 text-xs" id="stats-skipped">읽지 못한 줄 {statsParsed.skipped.length}개: {statsParsed.skipped.slice(0, 3).map((s) => `${s.line}번째 줄`).join(', ')}</p>{/if}
				<details class="text-sm">
					<summary class="cursor-pointer font-semibold">MEM USAGE 는 무엇을 센 값인가</summary>
					<div class="mt-2 space-y-1">
						<p>cgroup 이 센 메모리에서 곧 비울 수 있는 페이지 캐시(inactive_file)를 뺀 값입니다. 프로세스 메모리 외에 최근 읽은 파일의 캐시(active_file)와 tmpfs(<code>/dev/shm</code>)도 들어갑니다.</p>
						<p>그래서 JVM 의 힙 크기와 같지 않습니다. 힙 + Metaspace + 스레드 스택 + 코드 캐시 + Direct 버퍼 + 파일 캐시가 함께 잡힙니다. 한도에 닿으면 커널이 캐시부터 비우고, 그래도 모자라면 프로세스를 죽입니다(OOMKilled).</p>
						<p>LIMIT 는 건 한도이고, 한도를 안 걸었거나 호스트보다 크게 걸면 호스트(Docker Desktop 은 VM) 메모리가 찍힙니다. 컨테이너 안에서 <code>cat /sys/fs/cgroup/memory.stat</code> 으로 anon(프로세스)·file(캐시)을 나눠 볼 수 있습니다.</p>
					</div>
				</details>
			{/if}
		</div>
	</section>
{:else if tab === 'df'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<label class="text-sm font-semibold" for="df-text">docker system df 출력</label>
				<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (dfText = DISK_SAMPLE)}>예시</button>
				<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (dfText = '')}>지우기</button>
			</div>
			<textarea id="df-text" class="textarea h-48 w-full font-mono text-xs" spellcheck="false" bind:value={dfText} placeholder="docker system df; docker system df -v 결과를 붙여 넣으세요"></textarea>
			<div class="flex items-center gap-2">
				<p class="text-base-content/70 min-w-0 flex-1 text-xs">요약(<code>docker system df</code>)과 자세히(<code>-v</code>)를 함께 넣으면 정리 명령마다 무엇이 지워지고 얼마나 돌아오는지 봅니다. <code>--format json</code> 요약도 받습니다.</p>
				<CopyButton text="docker system df; docker system df -v" label="명령 복사" />
			</div>
			{#if dfText.trim() && !dfa}
				<div role="alert" class="alert alert-warning alert-soft text-sm" id="df-error">docker system df 의 표(TYPE · TOTAL · ACTIVE · SIZE · RECLAIMABLE 또는 Images space usage:)를 찾지 못했습니다.</div>
			{:else if dfa}
				<div class="overflow-x-auto">
					<table class="table-sm table" id="df-totals">
						<thead><tr><th>종류</th><th class="text-right">개수</th><th class="text-right">사용 중</th><th class="text-right">크기</th><th class="text-right">돌려받을 수 있음</th></tr></thead>
						<tbody>
							{#each dfa.totals as t (t.type)}
								<tr><td>{DF_KIND[t.type]}</td><td class="text-right font-mono">{t.total}</td><td class="text-right font-mono">{t.active}</td><td class="text-right font-mono">{DF.fmtDec(t.size)}</td><td class="text-right font-mono">{t.reclaimable == null ? '—' : DF.fmtDec(t.reclaimable)}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
				<h2 class="font-semibold">정리 명령</h2>
				<ul class="divide-base-300 divide-y text-sm" id="df-commands">
					{#each dfa.commands as c (c.cmd)}
						<li class="py-2" data-cmd={c.cmd}>
							<div class="flex flex-wrap items-center gap-2">
								<code class="font-semibold">{c.cmd}</code>
								{#if c.danger}<span class="badge badge-error badge-soft badge-sm">데이터 삭제</span>{/if}
								<span class="ml-auto font-mono">{c.bytes == null ? '양 모름' : c.bytes > 0 ? `약 ${DF.fmtDec(c.bytes)}` : '돌아올 것 없음'}</span>
								<CopyButton text={c.cmd} />
							</div>
							<p class="text-base-content/70 mt-1">{c.what}</p>
							{#if c.items.length}<p class="mt-1 font-mono text-xs break-all">{c.items.slice(0, 8).join(' · ')}{c.items.length > 8 ? ` 외 ${c.items.length - 8}개` : ''}</p>{/if}
							{#if c.note}<p class="mt-1 text-xs {c.danger ? 'text-error' : ''}">{c.note}</p>{/if}
						</li>
					{/each}
				</ul>
				{#each dfa.notes as n (n)}<div role="note" class="alert alert-info alert-soft text-sm">{n}</div>{/each}
				{#if dfa.top.length}
					<h2 class="font-semibold">큰 것</h2>
					<table class="table-sm table" id="df-top">
						<tbody>
							{#each dfa.top as x, i (i)}<tr><td class="text-base-content/70">{x.kind}</td><td class="font-mono text-xs break-all">{x.name}</td><td class="text-right font-mono">{DF.fmtDec(x.size)}</td></tr>{/each}
						</tbody>
					</table>
					<p class="text-base-content/70 text-xs">이미지 크기는 다른 이미지와 함께 쓰는 층(SHARED SIZE)까지 센 것이라, 지워서 돌아오는 양은 UNIQUE SIZE 입니다.</p>
				{/if}
				{#if dfParsed?.skipped.length}<p class="text-base-content/70 text-xs">읽지 못한 줄 {dfParsed.skipped.length}개: {dfParsed.skipped.slice(0, 3).map((x) => `${x.line}번째 줄`).join(', ')}</p>{/if}
				<p class="text-base-content/70 text-xs">Docker 29 의 빈 daemon 에서 이미지·컨테이너·볼륨·빌드 캐시를 만들어 정리 명령을 하나씩 돌려, 내다본 양과 실제로 줄어든 양을 맞춰 봤습니다.</p>
			{/if}
		</div>
	</section>
{:else if tab === 'ps'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3"><PsTab bind:text={psText} /></div>
	</section>
{:else if tab === 'k8s'}
	<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
		<section class="panel mb-0 rounded-tl-none">
			<div class="card-body gap-3">
				<div class="flex items-center gap-2">
					<label class="text-sm font-semibold" for="k8s-in">compose.yaml</label>
					<button class="btn btn-xs btn-ghost border-base-300 ml-auto" onclick={() => (kIn = COMPOSE_SAMPLE)}>예시</button>
					<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (kIn = '')}>지우기</button>
					{#if kIn.trim()}<button class="btn btn-xs btn-ghost border-base-300" onclick={() => showTopo(kIn)}>그림으로 보기</button>{/if}
				</div>
				<textarea id="k8s-in" class="textarea h-72 w-full font-mono text-sm {k8s && !k8s.ok ? 'textarea-error' : ''}" spellcheck="false" bind:value={kIn}></textarea>
				<div class="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2" id="k8s-form">
					<label class="block">네임스페이스 <span class="text-base-content/70">(비우면 지정 안 함)</span><input id="k8s-ns" class="input input-sm mt-1 w-full font-mono" bind:value={kOpt.namespace} /></label>
					<label class="block">
						게시 포트(ports)의 Service 종류
						<select id="k8s-svc" class="select select-sm mt-1 w-full" bind:value={kOpt.serviceType}>
							<option value="ClusterIP">ClusterIP (Ingress 를 따로 붙임)</option>
							<option value="NodePort">NodePort</option>
							<option value="LoadBalancer">LoadBalancer</option>
						</select>
					</label>
					<label class="block">PVC 크기<input id="k8s-pvc" class="input input-sm mt-1 w-full font-mono" bind:value={kOpt.pvcSize} /></label>
					<label class="block">StorageClass <span class="text-base-content/70">(비우면 기본)</span><input id="k8s-sc" class="input input-sm mt-1 w-full font-mono" bind:value={kOpt.storageClass} /></label>
				</div>
				<div class="space-y-1 text-sm">
					<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={kOpt.splitSecrets} /> 비밀번호·토큰처럼 보이는 환경 변수는 Secret 으로</label>
					<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={kOpt.statefulForVolumes} /> 볼륨이 있는 서비스는 StatefulSet 으로</label>
					<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={kOpt.defaultProbes} /> healthcheck 가 없으면 포트로 tcpSocket probe</label>
				</div>
			</div>
		</section>
		<section class="panel mb-0" aria-live="polite">
			<div class="card-body gap-3">
				{#if k8s && !k8s.ok}
					<div role="alert" class="alert alert-error alert-soft text-sm" id="k8s-error">{k8s.error}</div>
				{:else if k8s?.ok}
					<div class="flex flex-wrap items-center gap-1" id="k8s-kinds">
						{#each kinds as k (k)}<span class="badge badge-ghost badge-sm font-mono">{k}</span>{/each}
					</div>
					<div class="flex items-center gap-2">
						<h2 class="font-semibold">매니페스트</h2>
						<button class="btn btn-xs btn-ghost border-base-300 ml-auto" id="k8s-topo" onclick={() => showTopo(k8s.yaml)} title="Service selector·targetPort·ConfigMap 참조가 맞게 이어졌는지 확인">그림으로 보기</button>
						<CopyButton text={k8s.yaml} />
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로 스크롤되는 코드 영역을 키보드로도 스크롤하려면 포커스가 필요하다 -->
					<pre class="output max-h-[36rem] overflow-auto break-normal! whitespace-pre!" id="k8s-out" tabindex="0" aria-label="Kubernetes 매니페스트">{k8s.yaml}</pre>
					{#if k8s.notes.length}
						<ul class="space-y-1 text-sm" id="k8s-notes">
							{#each k8s.notes as n, i (i)}
								<li class="flex gap-2"><span class="badge badge-sm {n.level === 'warn' ? 'badge-warning' : 'badge-ghost'} shrink-0">{n.level === 'warn' ? '주의' : '참고'}</span><span class="min-w-0">{n.text}</span></li>
							{/each}
						</ul>
					{/if}
					<p class="text-base-content/70 text-xs">공식 스키마(kubeconform)와 k3s API 서버 검사를 통과하도록 맞췄고, 예시 스택을 k3s 에 올려 파드 사이 접속까지 확인했습니다.</p>
				{:else}
					<p class="text-base-content/70 text-sm">왼쪽에 compose 파일을 넣으세요.</p>
				{/if}
			</div>
		</section>
	</div>
{:else}
	<TopologyPanel bind:text={topoText} />
{/if}
