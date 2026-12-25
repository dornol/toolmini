<script lang="ts">
	import { urlTab } from '#lib/url-tab.svelte.js';
	import { resolve } from '$app/paths';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { saveFile, hiddenNote } from '#lib/download.js';
	import * as S from '#lib/springconf.js';
	import * as V from '#lib/springsvc.js';
	import RedisTab from './RedisTab.svelte';
	import KafkaTab from './KafkaTab.svelte';
	import MailTab from './MailTab.svelte';
	import SslTab from './SslTab.svelte';

	const home = resolve('/');

	type Tab = 'datasource' | 'multi' | 'redis' | 'kafka' | 'mail' | 'ssl';
	const TABS: [Tab, string][] = [
		['datasource', 'DataSource'],
		['multi', '다중 DataSource'],
		['redis', 'Redis'],
		['kafka', 'Kafka'],
		['mail', 'Mail'],
		['ssl', 'HTTPS (server.ssl)']
	];
	// 탭을 옮겨 다녀도 입력한 값이 남게 여기서 들고 있는다
	let redis = $state(V.defaultRedis());
	let kafka = $state(V.defaultKafka());
	let mail = $state(V.defaultMail());
	let ssl = $state(V.defaultSsl());
	let tab = $state<Tab>('datasource');
	urlTab(['datasource', 'multi', 'redis', 'kafka', 'mail', 'ssl'], () => tab, (t) => (tab = t));

	// ── 공통: Boot 세대·출력 형식 ──
	let boot = $state<S.BootGen>('3');
	let fmt = $state<S.OutFormat>('yaml');

	// ── DataSource ──
	let f = $state<S.DsForm>(S.defaultForm('postgresql'));
	const def = $derived(S.dbOf(f.db));
	const built = $derived(S.buildEntries(f, boot));
	const out = $derived(S.render(built.entries, fmt));
	const deps = $derived(S.buildDeps(f.db, boot, f.jpa.on));
	let depView = $state<'gradle' | 'maven'>('gradle');
	const local = $derived(/^(localhost|127\.0\.0\.1)$/i.test(f.host.trim()) && f.db !== 'h2' && (fmt === 'env' || fmt === 'compose' || fmt === 'k8s'));

	function pickDb(id: S.DbId) {
		if (id !== f.db) f = S.switchDb(f, id);
	}

	// 기존 URL·설정 읽기
	let pasted = $state('');
	const found = $derived(pasted.trim() ? S.readDatasourceText(pasted) : {});
	const parsed = $derived(found.url ? S.parseJdbcUrl(found.url) : undefined);
	let applied = $state(false);
	function applyParsed() {
		if (!parsed?.db) return;
		const base = parsed.db === f.db ? f : S.switchDb(f, parsed.db);
		const d = S.dbOf(parsed.db);
		f = {
			...base,
			...parsed.form,
			port: parsed.form.port || d.port,
			username: found.username ?? parsed.form.username ?? base.username,
			password: found.password ?? parsed.form.password ?? base.password,
			opts: { ...S.defaultOpts(parsed.db), ...parsed.form.opts },
			db: parsed.db
		} as S.DsForm;
		applied = true;
	}
	const LEVEL: Record<S.Level, string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' };

	// ── 다중 DataSource ──
	let multi = $state<S.MultiDs[]>([
		{ name: 'primary', url: 'jdbc:postgresql://db1:5432/order', username: 'app', password: '${PRIMARY_DB_PASSWORD}', maxPool: '10', pkg: 'com.example.order' },
		{ name: 'secondary', url: 'jdbc:mysql://db2:3306/log', username: 'app', password: '${SECONDARY_DB_PASSWORD}', maxPool: '5', pkg: 'com.example.log' }
	]);
	let lang = $state<'java' | 'kotlin'>('java');
	let mJpa = $state(true);
	let configPkg = $state('com.example.config');
	const mb = $derived(S.buildMulti(multi, { boot, lang, jpa: mJpa, configPkg }));
	const mOut = $derived(S.render(mb.entries, fmt));
	let fileIdx = $state(0);
	const file = $derived(mb.files[Math.min(fileIdx, mb.files.length - 1)]);
	function addDs() {
		const n = multi.length + 1;
		multi.push({ name: `db${n}`, url: '', username: '', password: `\${DB${n}_PASSWORD}`, maxPool: '', pkg: `com.example.db${n}` });
	}
	function removeDs(i: number) {
		multi.splice(i, 1);
	}
	function useCurrent(i: number) {
		multi[i].url = built.url;
		multi[i].username = f.username;
		multi[i].password = f.password;
	}

	const fileNameOf = (x: S.OutFormat) => (x === 'yaml' ? 'application.yml' : x === 'properties' ? 'application.properties' : x === 'env' ? '.env' : x === 'compose' ? 'compose.override.yml' : 'env.yaml');

	onHandoff('spring-config', (h) => {
		const rd = V.parseRedisUrl(h.text.trim());
		if (h.target === 'redis' && rd) {
			redis = { ...redis, ...rd.form };
			tab = 'redis';
			return;
		}
		tab = 'datasource';
		pasted = h.text;
		const r = S.readDatasourceText(h.text);
		if (r.url && S.parseJdbcUrl(r.url).db) applyParsed();
	});
</script>

<h1 class="page-title">Spring 설정 도우미</h1>
<p class="page-lead">DataSource(DBMS 별 JDBC URL·드라이버·Hikari·JPA)·다중 DataSource·Redis·Kafka·Mail·HTTPS 설정을 Boot 버전에 맞는 키로 만들고, 가지고 있는 URL 을 읽어 흔한 실수를 짚습니다. 브라우저 안에서만 만들며 실제 서버에 접속해 보지는 않습니다.</p>

<div class="mb-3 flex flex-wrap items-center gap-3 text-sm">
	<div class="join" role="group" aria-label="Spring Boot 버전">
		{#each S.BOOT_GENS as [g, l] (g)}<button class="btn btn-sm join-item {boot === g ? 'btn-neutral' : ''}" aria-pressed={boot === g} onclick={() => (boot = g)}>{l}</button>{/each}
	</div>
	<span class="text-base-content/70 text-xs">3.x 는 3.1 이상 기준</span>
	<label class="flex items-center gap-2">출력
		<select class="select select-sm w-52" bind:value={fmt} aria-label="출력 형식">
			{#each S.OUT_FORMATS as [k, l] (k)}<option value={k}>{l}</option>{/each}
		</select>
	</label>
</div>

<div role="tablist" class="tabs tabs-lift">
	{#each TABS as [k, label] (k)}
		<button role="tab" id="tab-{k}" class={['tab', { 'tab-active': tab === k }]} aria-selected={tab === k} onclick={() => (tab = k)}>{label}</button>
	{/each}
</div>
<section class="panel rounded-tl-none" aria-labelledby="tab-{tab}">
	<div class="card-body gap-4">
		{#if tab === 'datasource'}
			<div class="grid gap-6 lg:grid-cols-2">
				<div class="flex min-w-0 flex-col gap-4">
					<details class="collapse collapse-arrow bg-base-200" open={!!pasted}>
						<summary class="collapse-title text-sm font-medium">가지고 있는 URL·설정 읽기</summary>
						<div class="collapse-content flex flex-col gap-2">
							<textarea id="ds-paste" class="textarea h-20 w-full font-mono text-xs" bind:value={pasted} oninput={() => (applied = false)} spellcheck="false" aria-label="읽을 JDBC URL 이나 설정" placeholder={'jdbc:mysql://db:3306/app?useSSL=false\n또는 spring.datasource.url=… 가 든 application.properties·yml, postgres://user:pw@host/db'}></textarea>
							{#if pasted.trim() && !found.url}<p class="text-base-content/70 text-sm">JDBC URL 을 찾지 못했습니다.</p>{/if}
							{#if parsed}
								{#if parsed.converted}<p class="text-sm">바꾼 URL: <code class="font-mono text-xs break-all">{parsed.converted}</code></p>{/if}
								{#each parsed.findings as x (x.text)}<div class="alert {LEVEL[x.level]} alert-soft py-2 text-sm">{x.text}</div>{/each}
								{#if parsed.db && !parsed.findings.length}<div class="alert alert-success alert-soft py-2 text-sm">{S.dbOf(parsed.db).name} URL 입니다. 짚을 것이 없습니다.</div>{/if}
								{#if parsed.params.length}
									<table class="table-xs table font-mono"><tbody>{#each parsed.params as [k, v], i (i)}<tr><td>{k}</td><td class="break-all">{v}</td></tr>{/each}</tbody></table>
								{/if}
								{#if parsed.db}<button class="btn btn-sm self-start" onclick={applyParsed}>{applied ? '폼에 옮겼습니다 ✓' : '이 값으로 아래 폼 채우기'}</button>{/if}
							{/if}
						</div>
					</details>

					<div class="flex flex-wrap gap-1" role="group" aria-label="DBMS">
						{#each S.DBS as d (d.id)}<button class="btn btn-sm {f.db === d.id ? 'btn-primary' : ''}" aria-pressed={f.db === d.id} onclick={() => pickDb(d.id)}>{d.name}</button>{/each}
					</div>

					{#if f.db === 'oracle'}
						<div class="join" role="group" aria-label="Oracle 접속 방식">
							{#each [['service', '서비스 이름 (@//host/서비스)'], ['sid', 'SID (@host:SID)'], ['tns', 'TNS 디스크립터']] as [k, l] (k)}<button class="btn btn-xs join-item {f.oracleMode === k ? 'btn-neutral' : ''}" onclick={() => (f.oracleMode = k as S.OracleMode)}>{l}</button>{/each}
						</div>
					{:else if f.db === 'h2'}
						<div class="join" role="group" aria-label="H2 방식">
							{#each [['mem', '메모리'], ['file', '파일'], ['tcp', '서버 (tcp)']] as [k, l] (k)}<button class="btn btn-xs join-item {f.h2Mode === k ? 'btn-neutral' : ''}" onclick={() => (f.h2Mode = k as S.H2Mode)}>{l}</button>{/each}
						</div>
					{/if}

					<div class="grid gap-3 sm:grid-cols-3">
						{#if !(f.db === 'h2' && f.h2Mode !== 'tcp')}
							<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>호스트</span><input id="ds-host" class="input input-sm w-full font-mono" bind:value={f.host} spellcheck="false" autocomplete="off" /></label>
							<label class="flex flex-col gap-1 text-sm"><span>포트</span><input class="input input-sm w-full font-mono" bind:value={f.port} placeholder={def.port} inputmode="numeric" /></label>
						{/if}
						<label class="flex flex-col gap-1 text-sm sm:col-span-3"><span>{f.db === 'oracle' && f.oracleMode === 'sid' ? 'SID' : f.db === 'h2' ? (f.h2Mode === 'mem' ? 'DB 이름' : '경로 (./data/app, ~/test)') : def.dbLabel}</span><input id="ds-db" class="input input-sm w-full font-mono" bind:value={f.database} spellcheck="false" autocomplete="off" /></label>
						<label class="flex flex-col gap-1 text-sm"><span>username</span><input class="input input-sm w-full font-mono" bind:value={f.username} spellcheck="false" autocomplete="off" /></label>
						<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>password (환경변수 자리표시 권장)</span><input class="input input-sm w-full font-mono" bind:value={f.password} spellcheck="false" autocomplete="off" /></label>
					</div>

					{#if def.opts.length}
						<fieldset class="flex flex-col gap-2">
							<legend class="mb-1 text-sm font-medium">URL 옵션</legend>
							{#each def.opts as o (o.key)}
								<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
									{#if o.type === 'bool'}
										<label class="flex cursor-pointer items-center gap-2 font-mono"><input type="checkbox" class="checkbox checkbox-sm" checked={f.opts[o.key] === true} onchange={(e) => (f.opts[o.key] = e.currentTarget.checked)} />{o.label}</label>
									{:else if o.type === 'select'}
										<label class="flex items-center gap-2 font-mono">{o.label}
											<select class="select select-xs w-40" value={String(f.opts[o.key] ?? '')} onchange={(e) => (f.opts[o.key] = e.currentTarget.value)}>
												{#each o.values ?? [] as v (v)}<option value={v}>{v || '(안 적음)'}</option>{/each}
											</select>
										</label>
									{:else}
										<label class="flex items-center gap-2 font-mono">{o.label}<input class="input input-xs w-36 font-mono" value={String(f.opts[o.key] ?? '')} oninput={(e) => (f.opts[o.key] = e.currentTarget.value)} placeholder={o.placeholder} /></label>
									{/if}
									<span class="text-base-content/70 text-xs">{o.desc}</span>
								</div>
							{/each}
						</fieldset>
					{/if}
					<label class="flex flex-col gap-1 text-sm"><span>그 밖의 URL 옵션 ({def.sep === 'semicolon' ? 'a=1;b=2' : 'a=1&b=2'})</span><input class="input input-sm w-full font-mono" bind:value={f.extra} spellcheck="false" placeholder={def.sep === 'semicolon' ? 'loginTimeout=10' : 'connectTimeout=5000'} /></label>
					<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={f.driverClass} disabled={f.db === 'tibero'} />driver-class-name 적기 <span class="text-base-content/70 text-xs">(적지 않아도 Boot 가 URL 로 고르지만, Tibero 는 꼭 적어야 함)</span></label>

					<details class="collapse collapse-arrow bg-base-200" open={f.hikari.on}>
						<summary class="collapse-title text-sm font-medium">Hikari 연결 풀</summary>
						<div class="collapse-content flex flex-col gap-3">
							<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={f.hikari.on} />풀 설정 넣기 (비운 칸은 Hikari 기본값)</label>
							<div class="grid gap-3 sm:grid-cols-3">
								<label class="flex flex-col gap-1 text-sm"><span>pool-name</span><input class="input input-sm font-mono" bind:value={f.hikari.poolName} placeholder="HikariPool-1" disabled={!f.hikari.on} /></label>
								<label class="flex flex-col gap-1 text-sm"><span>maximum-pool-size</span><input class="input input-sm font-mono" bind:value={f.hikari.maxPool} placeholder="10" disabled={!f.hikari.on} /></label>
								<label class="flex flex-col gap-1 text-sm"><span>minimum-idle</span><input class="input input-sm font-mono" bind:value={f.hikari.minIdle} placeholder="= 최대" disabled={!f.hikari.on} /></label>
								<label class="flex flex-col gap-1 text-sm"><span>connection-timeout (ms)</span><input class="input input-sm font-mono" bind:value={f.hikari.connTimeout} placeholder="30000" disabled={!f.hikari.on} /></label>
								<label class="flex flex-col gap-1 text-sm"><span>max-lifetime (ms)</span><input class="input input-sm font-mono" bind:value={f.hikari.maxLifetime} placeholder="1800000" disabled={!f.hikari.on} /></label>
								<label class="flex flex-col gap-1 text-sm"><span>leak-detection-threshold</span><input class="input input-sm font-mono" bind:value={f.hikari.leak} placeholder="0 (끔)" disabled={!f.hikari.on} /></label>
							</div>
						</div>
					</details>

					<details class="collapse collapse-arrow bg-base-200" open={f.jpa.on}>
						<summary class="collapse-title text-sm font-medium">JPA · Hibernate</summary>
						<div class="collapse-content flex flex-col gap-3 text-sm">
							<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="toggle toggle-sm" bind:checked={f.jpa.on} />JPA 설정 넣기 (의존성도 data-jpa 로)</label>
							<div class={['flex flex-wrap items-center gap-4', { 'opacity-50': !f.jpa.on }]}>
								<label class="flex items-center gap-2">ddl-auto
									<select class="select select-sm w-32" bind:value={f.jpa.ddlAuto} disabled={!f.jpa.on}>
										{#each ['none', 'validate', 'update', 'create', 'create-drop'] as v (v)}<option>{v}</option>{/each}
									</select>
								</label>
								<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.jpa.openInView} disabled={!f.jpa.on} />open-in-view</label>
								<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={f.jpa.showSql} disabled={!f.jpa.on} />SQL·바인딩 값 로그</label>
								<label class="flex items-center gap-2">batch_size<input class="input input-sm w-20 font-mono" bind:value={f.jpa.batch} placeholder="안 씀" disabled={!f.jpa.on} /></label>
							</div>
						</div>
					</details>
				</div>

				<div class="flex min-w-0 flex-col gap-3">
					<div class="flex items-center gap-2"><span class="text-sm font-medium">JDBC URL</span><div class="ml-auto"><CopyButton text={built.url} /></div></div>
					<pre id="ds-url" class="output text-xs break-all whitespace-pre-wrap">{built.url}</pre>

					<div class="flex items-center gap-2">
						<span class="font-mono text-sm font-medium">{fileNameOf(fmt)}</span>
						<div class="ml-auto flex gap-2"><CopyButton text={out.text} /><button class="btn btn-sm" onclick={() => saveFile(out.text, fileNameOf(fmt), 'text/plain;charset=utf-8')}>다운로드</button></div>
					</div>
					{#if hiddenNote(fileNameOf(fmt))}<p class="text-base-content/70 text-xs hidden-note">{hiddenNote(fileNameOf(fmt))}</p>{/if}
					<pre id="ds-out" class="output overflow-x-auto text-xs">{out.text}</pre>
					{#if out.skipped.length}<div class="alert alert-warning alert-soft py-2 text-sm">환경변수로 옮기면 맵 키 이름이 바뀌어(점·대소문자) 뺐습니다. application.yml 에 두세요: <code class="font-mono text-xs">{out.skipped.join(', ')}</code></div>{/if}
					{#if fmt === 'k8s'}<div class="alert alert-info alert-soft py-2 text-sm">비밀번호는 value 대신 valueFrom.secretKeyRef 로 Secret 에서 읽으세요.</div>{/if}
					{#if local}<div class="alert alert-info alert-soft py-2 text-sm">호스트가 localhost 입니다: 컨테이너 안에서 localhost 는 컨테이너 자신입니다. compose 면 DB 서비스 이름, 호스트의 DB 면 host.docker.internal 을 쓰세요.</div>{/if}
					{#each built.notes as n (n)}<div class="alert alert-info alert-soft py-2 text-sm">{n}</div>{/each}

					<div class="flex items-center gap-2">
						<span class="text-sm font-medium">의존성</span>
						<div class="join">
							<button class="btn btn-xs join-item {depView === 'gradle' ? 'btn-neutral' : ''}" onclick={() => (depView = 'gradle')}>build.gradle.kts</button>
							<button class="btn btn-xs join-item {depView === 'maven' ? 'btn-neutral' : ''}" onclick={() => (depView = 'maven')}>pom.xml</button>
						</div>
						<div class="ml-auto"><CopyButton text={depView === 'gradle' ? deps.gradle : deps.maven} /></div>
					</div>
					<pre class="output overflow-x-auto text-xs">{depView === 'gradle' ? deps.gradle : deps.maven}</pre>
					{#each deps.notes as n (n)}<p class="text-base-content/70 text-xs">{n}</p>{/each}
					<p class="text-sm">
						<a class="link link-primary" href="{home}jasypt/">비밀번호를 ENC(...) 로 감싸기 →</a>
						<span class="text-base-content/60 mx-2">·</span>
						<a class="link link-primary" href="{home}yaml/">다른 설정과 합쳐 YAML ↔ properties 바꾸기 →</a>
					</p>
				</div>
			</div>
		{:else if tab === 'redis'}
			<RedisTab {boot} {fmt} bind:f={redis} />
		{:else if tab === 'kafka'}
			<KafkaTab {boot} {fmt} bind:f={kafka} />
		{:else if tab === 'mail'}
			<MailTab {fmt} bind:f={mail} />
		{:else if tab === 'ssl'}
			<SslTab {boot} {fmt} bind:f={ssl} />
		{:else}
			<div class="flex flex-wrap items-center gap-4 text-sm">
				<div class="join" role="group" aria-label="언어">
					<button class="btn btn-sm join-item {lang === 'java' ? 'btn-neutral' : ''}" onclick={() => (lang = 'java')}>Java</button>
					<button class="btn btn-sm join-item {lang === 'kotlin' ? 'btn-neutral' : ''}" onclick={() => (lang = 'kotlin')}>Kotlin</button>
				</div>
				<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" class="toggle toggle-sm" bind:checked={mJpa} />JPA (DB 마다 EntityManagerFactory·리포지토리 패키지)</label>
				<label class="flex items-center gap-2">설정 클래스 패키지<input class="input input-sm w-56 font-mono" bind:value={configPkg} spellcheck="false" /></label>
			</div>

			<div class="grid gap-6 lg:grid-cols-2">
				<div class="flex min-w-0 flex-col gap-3">
					{#each multi as d, i (i)}
						<fieldset class="border-base-300 rounded-box grid gap-2 border p-3 sm:grid-cols-6">
							<legend class="px-1 text-sm font-medium">{i === 0 ? '@Primary' : `DataSource ${i + 1}`}</legend>
							<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>이름</span><input class="input input-sm font-mono" bind:value={d.name} spellcheck="false" /></label>
							<label class="flex flex-col gap-1 text-sm sm:col-span-4"><span>JDBC URL</span><input class="input input-sm font-mono" bind:value={d.url} spellcheck="false" placeholder="jdbc:…" /></label>
							<label class="flex flex-col gap-1 text-sm sm:col-span-2"><span>username</span><input class="input input-sm font-mono" bind:value={d.username} spellcheck="false" /></label>
							<label class="flex flex-col gap-1 text-sm sm:col-span-3"><span>password</span><input class="input input-sm font-mono" bind:value={d.password} spellcheck="false" /></label>
							<label class="flex flex-col gap-1 text-sm"><span>최대 풀</span><input class="input input-sm font-mono" bind:value={d.maxPool} placeholder="10" /></label>
							{#if mJpa}<label class="flex flex-col gap-1 text-sm sm:col-span-6"><span>엔티티·리포지토리 패키지</span><input class="input input-sm font-mono" bind:value={d.pkg} spellcheck="false" /></label>{/if}
							<div class="flex gap-2 sm:col-span-6">
								<button class="btn btn-xs" onclick={() => useCurrent(i)} title={built.url}>DataSource 탭의 URL 가져오기</button>
								{#if multi.length > 2}<button class="btn btn-xs btn-ghost ml-auto" onclick={() => removeDs(i)}>빼기</button>{/if}
							</div>
						</fieldset>
					{/each}
					<button class="btn btn-sm self-start" onclick={addDs}>DataSource 더하기</button>
					{#each mb.errors as e (e)}<div class="alert alert-error alert-soft py-2 text-sm">{e}</div>{/each}
					{#each mb.notes as n (n)}<div class="alert alert-info alert-soft py-2 text-sm">{n}</div>{/each}
				</div>

				<div class="flex min-w-0 flex-col gap-3">
					<div class="flex items-center gap-2">
						<span class="font-mono text-sm font-medium">{fileNameOf(fmt)}</span>
						<div class="ml-auto"><CopyButton text={mOut.text} /></div>
					</div>
					<pre id="m-out" class="output overflow-x-auto text-xs">{mOut.text}</pre>
					{#if file}
						<div class="flex flex-wrap items-center gap-2">
							<div role="tablist" class="tabs tabs-box tabs-sm">
								{#each mb.files as x, i (x.name)}<button role="tab" class={['tab font-mono', { 'tab-active': file === x }]} aria-selected={file === x} onclick={() => (fileIdx = i)}>{x.name}</button>{/each}
							</div>
							<div class="ml-auto flex gap-2"><CopyButton text={file.code} /><button class="btn btn-sm" onclick={() => saveFile(file.code, file.name, 'text/plain;charset=utf-8')}>다운로드</button></div>
						</div>
						{#if hiddenNote(file.name)}<p class="text-base-content/70 text-xs hidden-note">{hiddenNote(file.name)}</p>{/if}
						<pre id="m-code" class="output overflow-x-auto text-xs">{file.code}</pre>
					{/if}
				</div>
			</div>
		{/if}
	</div>
</section>
