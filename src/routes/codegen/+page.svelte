<script lang="ts">
	import { onMount } from 'svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { saveFile } from '#lib/download.js';
	import * as G from '#lib/codegen.js';
	import { parseDdl } from '#lib/ddl.js';
	import * as E from '#lib/entity.js';
	import { toErd, DEFAULT_ERD, type ErdOptions } from '#lib/erd.js';
	import MermaidPanel from '#lib/MermaidPanel.svelte';

	const SAMPLE_JSON = `{
  "orderId": 9007199254740993,
  "order_no": "ORD-2026-0001",
  "createdAt": "2026-03-10T09:15:30+09:00",
  "totalAmount": 45900.5,
  "memo": null,
  "customer": { "id": 42, "name": "홍길동", "phone-number": "010-0000-0000" },
  "items": [
    { "sku": "A-100", "price": 39000, "qty": 1 },
    { "sku": "B-200", "price": 6900.5, "qty": 1, "discount": { "code": "WELCOME", "rate": 0.1 } }
  ]
}`;

	const SAMPLE_DDL = `CREATE TABLE \`team\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`name\` varchar(100) NOT NULL COMMENT '팀 이름',
  PRIMARY KEY (\`id\`)
) COMMENT='팀';

CREATE TABLE \`users\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`team_id\` bigint NOT NULL,
  \`email\` varchar(255) NOT NULL COMMENT '로그인 이메일',
  \`status\` enum('ACTIVE','DORMANT') NOT NULL DEFAULT 'ACTIVE',
  \`point\` int NOT NULL DEFAULT '0',
  \`profile\` text,
  \`created_at\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_users_email\` (\`email\`),
  CONSTRAINT \`fk_users_team\` FOREIGN KEY (\`team_id\`) REFERENCES \`team\` (\`id\`)
) COMMENT='회원';`;

	type Tab = 'json' | 'ddl' | 'erd';
	let tab = $state<Tab>('json');

	// ── JSON → 코드 ──
	let json = $state(SAMPLE_JSON);
	let jo = $state<G.Options>({ ...G.DEFAULT_OPTIONS });
	const LANGS: { id: G.Lang; label: string; file: string }[] = [
		{ id: 'kotlin', label: 'Kotlin', file: 'kt' },
		{ id: 'java', label: 'Java record', file: 'java' },
		{ id: 'typescript', label: 'TypeScript', file: 'ts' },
		{ id: 'go', label: 'Go', file: 'go' },
		{ id: 'zod', label: 'Zod', file: 'ts' },
		{ id: 'rust', label: 'Rust serde', file: 'rs' },
		{ id: 'csharp', label: 'C#', file: 'cs' }
	];
	let jr = $derived.by(() => {
		if (!json.trim()) return null;
		try {
			return { ok: true as const, ...G.generate(json, jo) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	const annotOk = $derived(jo.lang === 'kotlin' || jo.lang === 'java');

	// ── DDL → Entity ──
	let ddl = $state(SAMPLE_DDL);
	let eo = $state<E.EntityOptions>({ ...E.DEFAULT_ENTITY });
	let parsed = $derived(parseDdl(ddl));
	let er = $derived(parsed.tables.length ? E.generateEntities(parsed.tables, eo) : null);
	let fileIdx = $state(0);
	$effect(() => {
		if (er && fileIdx >= er.files.length) fileIdx = 0;
	});
	const allFiles = $derived(er ? er.files.map((f) => `// ── ${f.name} ──\n${f.code}`).join('\n') : '');

	// ── DDL → ERD (같은 DDL 입력을 씀) ──
	let erdo = $state<ErdOptions>({ ...DEFAULT_ERD });
	const erd = $derived(parsed.tables.length ? toErd(parsed.tables, erdo) : '');

	// 고른 옵션은 이 브라우저에 기억
	const PREF = 'codegen-prefs';
	onMount(() => {
		try {
			const p = JSON.parse(localStorage.getItem(PREF) ?? '{}');
			if (p.jo) jo = { ...jo, ...p.jo, root: jo.root };
			if (p.eo) eo = { ...eo, ...p.eo };
		} catch {
			/* 무시 */
		}
		const qt = new URLSearchParams(location.search).get('tab');
		if (qt === 'ddl' || qt === 'erd') setTab(qt);
	});
	$effect(() => {
		const v = JSON.stringify({ jo: { lang: jo.lang, annotations: jo.annotations, richTypes: jo.richTypes }, eo: $state.snapshot(eo) });
		try {
			localStorage.setItem(PREF, v);
		} catch {
			/* 무시 */
		}
	});

	function setTab(t: Tab) {
		tab = t;
		const u = new URL(location.href);
		if (t !== 'json') u.searchParams.set('tab', t);
		else u.searchParams.delete('tab');
		history.replaceState(history.state, '', u);
	}

	onHandoff('codegen', (h) => {
		if (h.target === 'ddl' || h.target === 'erd') {
			ddl = h.text;
			setTab(h.target);
		} else {
			json = h.text;
			setTab('json');
		}
	});
</script>

<h1 class="page-title">JSON · DDL → 코드</h1>
<p class="page-lead">
	API 응답 JSON 으로 Kotlin data class·Java record·TypeScript·Go 타입을, <code>CREATE TABLE</code> 로 JPA 엔티티와 ERD(Mermaid)를 만듭니다. 배열 안 객체는 합쳐서 「없을 수 있음」·「null 가능」을 판단하고, 2^53 을 넘는 숫자도 원문으로 봅니다. 입력은 브라우저 밖으로 나가지 않습니다.
</p>

<div role="tablist" class="tabs tabs-lift">
	<button role="tab" id="tab-json" aria-selected={tab === 'json'} class="tab" class:tab-active={tab === 'json'} onclick={() => setTab('json')}>JSON → 코드</button>
	<button role="tab" id="tab-ddl" aria-selected={tab === 'ddl'} class="tab" class:tab-active={tab === 'ddl'} onclick={() => setTab('ddl')}>DDL → JPA Entity</button>
	<button role="tab" id="tab-erd" aria-selected={tab === 'erd'} class="tab" class:tab-active={tab === 'erd'} onclick={() => setTab('erd')}>DDL → ERD</button>
</div>

{#if tab === 'json'}
	<section class="panel rounded-tl-none" aria-labelledby="tab-json">
		<div class="card-body gap-4">
			<div class="flex flex-wrap items-center gap-3">
				<div class="join" role="group" aria-label="언어">
					{#each LANGS as l (l.id)}
						<button class="btn btn-sm join-item {jo.lang === l.id ? 'btn-primary' : ''}" aria-pressed={jo.lang === l.id} onclick={() => (jo.lang = l.id)}>{l.label}</button>
					{/each}
				</div>
				<label class="input input-sm w-44">
					<span class="text-base-content/70">이름</span>
					<input id="cg-root" bind:value={jo.root} spellcheck="false" autocomplete="off" />
				</label>
				{#if annotOk}
					<select class="select select-sm w-auto" bind:value={jo.annotations} aria-label="직렬화 어노테이션">
						<option value="jackson">Jackson @JsonProperty</option>
						{#if jo.lang === 'kotlin'}<option value="kotlinx">kotlinx @SerialName</option>{/if}
						<option value="none">어노테이션 없음</option>
					</select>
				{/if}
				{#if jo.lang !== 'typescript' && jo.lang !== 'rust'}
					<label class="flex cursor-pointer items-center gap-2 text-sm" title="ISO 날짜·시각·UUID 모양의 문자열을 {{ go: 'time.Time', zod: 'z.iso.datetime·z.guid', csharp: 'DateTimeOffset·DateOnly·Guid' }[jo.lang as string] ?? 'java.time·UUID'} 로">
						<input type="checkbox" class="toggle toggle-sm" bind:checked={jo.richTypes} />날짜·UUID 타입
					</label>
				{/if}
			</div>
			<div class="grid gap-4 xl:grid-cols-2">
				<div>
					<textarea id="cg-json" aria-label="JSON 예시" class="textarea h-[30rem] w-full font-mono text-sm {jr && !jr.ok ? 'textarea-error' : ''}" bind:value={json} spellcheck="false"></textarea>
					{#if jr && !jr.ok}<p class="text-error mt-1 text-sm" role="alert">{jr.error}</p>{/if}
				</div>
				<div class="min-w-0">
					{#if jr?.ok}
						<div class="mb-2 flex items-center gap-2">
							<span class="text-base-content/70 text-sm">클래스 {jr.classes}개</span>
							<div class="ml-auto flex gap-2">
								<CopyButton text={jr.code} />
								<button class="btn btn-sm" onclick={() => saveFile(jr.code, `${jo.root || 'Root'}.${LANGS.find((l) => l.id === jo.lang)?.file}`, 'text/plain;charset=utf-8')}>다운로드</button>
							</div>
						</div>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 결과 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
						<pre id="cg-out" tabindex="0" aria-label="만든 코드" class="output h-[28rem] overflow-auto whitespace-pre">{jr.code}</pre>
						{#if jr.notes.length}
							<ul class="mt-2 space-y-1 text-sm break-words" id="cg-notes">
								{#each jr.notes as n (n)}<li class="bg-warning/15 rounded-field px-2 py-1">{n}</li>{/each}
							</ul>
						{/if}
					{/if}
				</div>
			</div>
		</div>
	</section>
{:else if tab === 'erd'}
	<section class="panel rounded-tl-none" aria-labelledby="tab-erd">
		<div class="card-body gap-4">
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
				<div class="join" role="group" aria-label="컬럼">
					{#each [['all', '모든 컬럼'], ['keys', 'PK·FK 만'], ['none', '테이블만']] as [k, l] (k)}
						<button class="btn btn-sm join-item {erdo.columns === k ? 'btn-primary' : ''}" aria-pressed={erdo.columns === k} onclick={() => (erdo.columns = k as ErdOptions['columns'])}>{l}</button>
					{/each}
				</div>
				<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={erdo.types} />타입</label>
				<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={erdo.comments} />주석·null</label>
				<select class="select select-sm w-auto" bind:value={erdo.direction} aria-label="방향">
					<option value="TB">위 → 아래</option>
					<option value="LR">왼쪽 → 오른쪽</option>
				</select>
			</div>
			<details class="text-sm" open={!ddl.trim()}>
				<summary class="cursor-pointer">CREATE TABLE ({parsed.tables.length}개 테이블) — JPA Entity 탭과 같은 입력</summary>
				<textarea id="erd-ddl" aria-label="CREATE TABLE" class="textarea mt-2 h-60 w-full font-mono text-sm" bind:value={ddl} spellcheck="false"></textarea>
				{#each parsed.warnings as w (w)}<p class="text-warning mt-1 text-sm">{w}</p>{/each}
			</details>
			<p class="text-base-content/70 text-xs">관계는 외래 키에서 그립니다. <code>||</code> 부모가 꼭 있음(NOT NULL) · <code>|o</code> 없을 수 있음 · <code>o&#123;</code> 여러 개 · <code>o|</code> 하나(FK 가 PK·UNIQUE) · 실선은 FK 가 자식의 PK 에 들어 있는 식별 관계. 아래에서 고쳐 그려 보고 SVG·PNG 로 저장할 수 있습니다.</p>
			{#if erd}
				{#key erd}<MermaidPanel code={erd} />{/key}
			{/if}
		</div>
	</section>
{:else}
	<section class="panel rounded-tl-none" aria-labelledby="tab-ddl">
		<div class="card-body gap-4">
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
				<div class="join" role="group" aria-label="언어">
					<button class="btn btn-sm join-item {eo.lang === 'kotlin' ? 'btn-primary' : ''}" aria-pressed={eo.lang === 'kotlin'} onclick={() => (eo.lang = 'kotlin')}>Kotlin</button>
					<button class="btn btn-sm join-item {eo.lang === 'java' ? 'btn-primary' : ''}" aria-pressed={eo.lang === 'java'} onclick={() => (eo.lang = 'java')}>Java</button>
				</div>
				<label class="flex cursor-pointer items-center gap-2 text-sm" title="FK 컬럼을 @ManyToOne(LAZY) 연관관계로 (끄면 Long 값)">
					<input type="checkbox" class="toggle toggle-sm" bind:checked={eo.relations} />연관관계
				</label>
				{#if eo.lang === 'java'}
					<label class="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" bind:checked={eo.lombok} />Lombok</label>
				{/if}
				<label class="flex cursor-pointer items-center gap-2 text-sm" title="끄면 Spring 기본 이름 규칙(camelCase → snake_case)과 다를 때만 씁니다">
					<input type="checkbox" class="toggle toggle-sm" bind:checked={eo.columnNames} />@Column(name) 항상
				</label>
				<select class="select select-sm w-auto" bind:value={eo.jakarta} aria-label="패키지">
					<option value={true}>jakarta.persistence (Boot 3+)</option>
					<option value={false}>javax.persistence (Boot 2)</option>
				</select>
				<label class="input input-sm w-64">
					<span class="text-base-content/70">package</span>
					<input id="ent-pkg" bind:value={eo.packageName} placeholder="com.example.domain" spellcheck="false" autocomplete="off" />
				</label>
			</div>
			<div class="grid gap-4 xl:grid-cols-2">
				<div>
					<textarea id="ent-ddl" aria-label="CREATE TABLE" class="textarea h-[30rem] w-full font-mono text-sm" bind:value={ddl} spellcheck="false"></textarea>
					<p class="text-base-content/70 mt-1 text-xs">MySQL·MariaDB·PostgreSQL(pg_dump 의 ALTER TABLE·COMMENT ON 포함)·Oracle·SQL Server. INSERT 같은 다른 문장은 건너뜁니다.</p>
					{#each parsed.warnings as w (w)}<p class="text-warning mt-1 text-sm">{w}</p>{/each}
				</div>
				<div class="min-w-0">
					{#if er}
						<div class="mb-2 flex flex-wrap items-center gap-2">
							<div role="tablist" class="tabs tabs-box tabs-sm" aria-label="파일">
								{#each er.files as f, i (f.name)}
									<button role="tab" class="tab" class:tab-active={fileIdx === i} aria-selected={fileIdx === i} onclick={() => (fileIdx = i)}>{f.name}</button>
								{/each}
							</div>
							<div class="ml-auto flex gap-2">
								<CopyButton text={er.files[fileIdx]?.code ?? ''} />
								<CopyButton text={allFiles} label="모두 복사" />
								<button class="btn btn-sm" onclick={() => er && saveFile(er.files[fileIdx].code, er.files[fileIdx].name, 'text/plain;charset=utf-8')}>다운로드</button>
							</div>
						</div>
						<pre id="ent-out" class="output h-[28rem] overflow-auto whitespace-pre">{er.files[fileIdx]?.code}</pre>
						{#if er.notes.length}
							<ul class="mt-2 space-y-1 text-sm" id="ent-notes">
								{#each er.notes as n (n)}<li class="bg-base-200 rounded-field px-2 py-1">{n}</li>{/each}
							</ul>
						{/if}
					{/if}
				</div>
			</div>
		</div>
	</section>
{/if}
