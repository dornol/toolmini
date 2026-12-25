<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as C from '#lib/config.js';
	import { saveFile, hiddenNote } from '#lib/download.js';

	const SAMPLE = `spring:
  datasource:
    url: jdbc:mysql://localhost:3306/app
    username: app
    password: 0123
  jpa:
    open-in-view: off
server:
  port: 8080
app:
  feature:
    enabled: yes
  allowed-origins:
    - https://example.com
    - https://admin.example.com
  greeting: 안녕하세요
---
spring:
  config:
    activate:
      on-profile: prod
server:
  port: 80
`;

	type In = 'auto' | C.Format;
	type Out = 'properties' | 'yaml' | 'json' | 'env' | 'k8s' | 'toml';
	let input = $state(SAMPLE);
	let inFmt = $state<In>('auto');
	let outFmt = $state<Out>('properties');
	let unicode = $state(true);

	let detected = $derived(C.detect(input));
	let fmt = $derived<C.Format>(inFmt === 'auto' ? detected : inFmt);
	const FMT_LABEL: Record<C.Format, string> = { yaml: 'YAML', properties: 'properties', json: 'JSON', env: '.env', toml: 'TOML' };

	let result = $derived.by(() => {
		if (!input.trim()) return null;
		try {
			return { ok: true as const, ...C.parseAny(input, fmt) };
		} catch (e) {
			const err = e as C.ConfigError;
			return { ok: false as const, error: err.message, line: err.line };
		}
	});

	let output = $derived.by(() => {
		if (!result?.ok) return { text: '', notes: [] as string[] };
		const docs = result.docs;
		const notes: string[] = [];
		const builtNotes = (b: C.Built) => {
			for (const c of b.conflicts) notes.push(`YAML로 옮길 수 없는 키: ${c}`);
			if (b.gaps.length) notes.push(`목록에 빈 자리가 있어 null로 채웠습니다: ${b.gaps.join(', ')}`);
		};
		switch (outFmt) {
			case 'properties':
				return { text: C.toProperties(docs, unicode), notes };
			case 'yaml': {
				const r = C.toYaml(docs);
				builtNotes(r.built);
				return { text: r.text, notes };
			}
			case 'json': {
				const r = C.toJson(docs);
				builtNotes(r.built);
				if (docs.length > 1) notes.push('문서가 여러 개라 배열로 묶었습니다');
				return { text: r.text, notes };
			}
			case 'env': {
				const r = C.toEnv(docs);
				if (r.skipped.length) notes.push(`환경변수 이름으로 표현할 수 없어 뺀 키: ${r.skipped.join(', ')}`);
				return { text: r.text, notes };
			}
			case 'toml': {
				const r = C.toToml(docs);
				builtNotes(r.built);
				notes.push(...r.notes);
				return { text: r.text, notes };
			}
			case 'k8s': {
				if (docs.length > 1) notes.push('첫 번째 문서만 옮겼습니다 (프로파일별 문서는 따로 변환하세요)');
				return { text: C.toK8sEnv(docs), notes };
			}
		}
	});

	let entries = $derived(result?.ok ? result.docs.flatMap((d, i) => d.entries.map((e) => ({ ...e, doc: i }))) : []);
	let flagged = $derived(entries.filter((e) => e.note));
	let showAll = $state(false);

	const OUTS: { key: Out; label: string }[] = [
		{ key: 'properties', label: 'properties' },
		{ key: 'yaml', label: 'YAML' },
		{ key: 'json', label: 'JSON' },
		{ key: 'env', label: '환경변수' },
		{ key: 'k8s', label: 'Kubernetes env' },
		{ key: 'toml', label: 'TOML' }
	];
	const outName: Record<Out, string> = { properties: 'application.properties', yaml: 'application.yml', json: 'application.json', env: '.env', k8s: 'env.yaml', toml: 'config.toml' };

	const download = () => saveFile(output.text, outName[outFmt], 'text/plain;charset=utf-8');

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('yaml', (h) => {
		input = h.text;
	});
</script>

<h1 class="page-title">YAML · properties · TOML 변환</h1>
<p class="page-lead">
	Spring 설정을 YAML·properties·JSON·환경변수·TOML 사이에서 바꿉니다. 값은 Spring Boot가 실제로 읽는 방식(YAML 1.1)으로 해석해, <code>0123</code>이 83이 되거나 <code>off</code>가 false가 되는 경우를 알려 줍니다.
</p>

<div class="grid gap-4 xl:grid-cols-2">
	<section class="panel mb-0">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="font-semibold">입력</h2>
				<select class="select select-sm ml-auto w-auto" aria-label="입력 형식" bind:value={inFmt} id="in-fmt">
					<option value="auto">자동 ({FMT_LABEL[detected]})</option>
					<option value="yaml">YAML</option>
					<option value="properties">properties</option>
					<option value="json">JSON</option>
					<option value="env">.env</option>
					<option value="toml">TOML</option>
				</select>
			</div>
			<BigText
				id="cfg-input"
				aria-label="변환할 설정"
				class="textarea h-[28rem] w-full font-mono text-sm {result && !result.ok ? 'textarea-error' : ''}"
				bind:value={input}
				spellcheck="false"
			/>
			{#if result && !result.ok}
				<p class="text-error text-sm" role="alert" id="cfg-error">{result.line ? `${result.line}행: ` : ''}{result.error}</p>
			{/if}
		</div>
	</section>

	<section class="panel mb-0">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				<div class="join" role="group" aria-label="출력 형식">
					{#each OUTS as o (o.key)}
						<button class="btn btn-sm join-item {outFmt === o.key ? 'btn-primary' : ''}" aria-pressed={outFmt === o.key} onclick={() => (outFmt = o.key)}>{o.label}</button>
					{/each}
				</div>
				<span class="ml-auto flex gap-1">
					<CopyButton text={output.text} />
					<button class="btn btn-xs btn-ghost border-base-300" onclick={download} disabled={!output.text}>저장</button>
				</span>
			</div>
			{#if hiddenNote(outName[outFmt])}<p class="text-base-content/70 text-xs hidden-note">{hiddenNote(outName[outFmt])}</p>{/if}
			<pre class="output h-[28rem] overflow-auto" id="cfg-output">{output.text}</pre>
			{#if outFmt === 'properties'}
				<label class="label cursor-pointer gap-2 text-sm whitespace-normal">
					<input type="checkbox" class="checkbox checkbox-sm" bind:checked={unicode} />
					<span>한글 등 ASCII 밖 문자를 \uXXXX로 — Spring Boot는 .properties를 ISO-8859-1로 읽어서, 그대로 두면 한글이 깨집니다</span>
				</label>
			{/if}
			{#if outFmt === 'env'}
				<p class="text-base-content/70 text-xs">Spring Boot 규칙: 점은 _, 대시는 삭제, 대문자, 목록 번호는 _0_ 처럼. 거꾸로 바꿀 때는 대시를 되살릴 수 없습니다.</p>
			{/if}
			{#each output.notes as n (n)}<p class="text-warning text-sm">{n}</p>{/each}
		</div>
	</section>
</div>

{#if result?.ok}
	<section class="panel mt-4">
		<div class="card-body">
			<div class="flex flex-wrap items-center gap-2">
				<h2 class="card-title text-base">Spring이 읽는 값</h2>
				{#if flagged.length}
					<span class="badge badge-soft badge-warning" id="flag-count">주의할 값 {flagged.length}개</span>
				{:else}
					<span class="badge badge-soft badge-success">값이 바뀌는 항목 없음</span>
				{/if}
				<label class="label ml-auto cursor-pointer gap-2 text-sm">
					<input type="checkbox" class="checkbox checkbox-sm" bind:checked={showAll} />전체 보기 ({entries.length}개)
				</label>
			</div>
			{#each result.warnings as w (w)}<p class="text-warning text-sm">{w}</p>{/each}
			{#if showAll || flagged.length}
				<div class="overflow-x-auto">
					<table class="table table-sm" id="cfg-table">
						<thead><tr>{#if result.docs.length > 1}<th>문서</th>{/if}<th>키</th><th>값</th><th>설명</th></tr></thead>
						<tbody>
							{#each showAll ? entries : flagged as e, i (i)}
								<tr class={e.note ? 'bg-warning/10' : ''} data-key={e.key}>
									{#if result.docs.length > 1}<td class="text-base-content/70">{e.doc + 1}</td>{/if}
									<td class="font-mono text-sm">{e.key}</td>
									<td class="font-mono text-sm break-all">{e.value === '' ? '(빈 값)' : e.value}</td>
									<td class="text-sm">{e.note ?? ''}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
			<p class="text-base-content/70 text-xs">
				Spring Boot 3.5의 YamlPropertySourceLoader·PropertiesPropertySourceLoader와 같은 결과가 나오도록 맞췄습니다. 주석은 옮겨지지 않습니다. 문서 구분: YAML은 ---, properties는 #---.
			</p>
		</div>
	</section>
{/if}
