<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import { diffDocs, toMarkdown, type Severity, type Change } from '#lib/openapi-diff.js';

	let before = $state('');
	let after = $state('');
	let show = $state<Record<Severity, boolean>>({ breaking: true, warning: true, info: false });

	async function loadSample() {
		const m = await import('#lib/openapi-diff-samples.js');
		before = m.BEFORE;
		after = m.AFTER;
	}
	async function onFile(e: Event, side: 'before' | 'after') {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		const t = await f.text();
		if (side === 'before') before = t;
		else after = t;
	}

	const r = $derived.by(() => {
		if (!before.trim() || !after.trim()) return null;
		try {
			return { ok: true as const, ...diffDocs(before, after) };
		} catch (e) {
			return { ok: false as const, error: (e as Error).message };
		}
	});
	const groups = $derived.by(() => {
		if (!r?.ok) return [];
		const m = new Map<string, Change[]>();
		for (const c of r.changes) if (show[c.sev]) m.set(c.op ?? '(문서)', [...(m.get(c.op ?? '(문서)') ?? []), c]);
		const rank = (xs: Change[]) => (xs.some((x) => x.sev === 'breaking') ? 0 : xs.some((x) => x.sev === 'warning') ? 1 : 2);
		const order: Record<Severity, number> = { breaking: 0, warning: 1, info: 2 };
		for (const xs of m.values()) xs.sort((x, y) => order[x.sev] - order[y.sev]);
		return [...m.entries()].sort((a, b) => rank(a[1]) - rank(b[1]));
	});

	const SEV: Record<Severity, { label: string; badge: string; desc: string }> = {
		breaking: { label: '깨짐', badge: 'badge-error', desc: '기존 클라이언트가 실패합니다' },
		warning: { label: '깨질 수 있음', badge: 'badge-warning', desc: '클라이언트 구현에 따라 다릅니다' },
		info: { label: '참고', badge: 'badge-ghost', desc: '호환되는 변경' }
	};

	onHandoff('openapi-diff', (h) => {
		if (h.target === 'after') after = h.text;
		else before = h.text;
	});
</script>

<h1 class="page-title">OpenAPI 비교 (breaking change)</h1>
<p class="page-lead">
	API 문서 두 버전(Swagger 2.0·OpenAPI 3.0·3.1, JSON·YAML)을 비교해 기존 클라이언트를 깨뜨리는 변경을 찾습니다. 없어진 엔드포인트, 새로 필수가 된 파라미터·필드, 타입 변경, enum 축소, 성공 상태 코드·인증 변경을 요청과 응답 방향에 맞게 판정합니다. 문서는 브라우저 밖으로 나가지 않습니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">문서</h2>
			<span class="text-base-content/70 text-xs">springdoc 이면 <code>/v3/api-docs</code>(JSON)·<code>/v3/api-docs.yaml</code> 을 저장해 넣으세요.</span>
			<button class="btn btn-xs btn-soft ml-auto" onclick={loadSample}>예시: 주문 API v1 → v2</button>
		</div>
		<div class="grid gap-3 lg:grid-cols-2">
			{#each [['before', '이전 (배포된 것)'], ['after', '이후 (바꾼 것)']] as [side, label] (side)}
				<div class="flex flex-col gap-1">
					<div class="flex items-center gap-2 text-sm">
						<span class="font-medium">{label}</span>
						<label class="btn btn-xs btn-ghost border-base-300 ml-auto">파일 열기<input type="file" class="hidden" accept=".json,.yaml,.yml" onchange={(e) => onFile(e, side as 'before' | 'after')} /></label>
					</div>
					{#if side === 'before'}
						<BigText id="oad-before" wrap="off" class="textarea h-64 w-full font-mono text-xs" bind:value={before} spellcheck="false" aria-label={label} placeholder="openapi: 3.0.3 ..." />
					{:else}
						<BigText id="oad-after" wrap="off" class="textarea h-64 w-full font-mono text-xs" bind:value={after} spellcheck="false" aria-label={label} placeholder="openapi: 3.1.0 ..." />
					{/if}
				</div>
			{/each}
		</div>
	</div>
</section>

{#if r && !r.ok}
	<div role="alert" class="alert alert-error alert-soft text-sm">{r.error}</div>
{:else if r?.ok}
	<section class="panel" aria-labelledby="res-h">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<h2 id="res-h" class="font-semibold">결과</h2>
				<span class="badge badge-ghost badge-sm">{r.before.kind} {r.before.version ?? ''} ({r.before.ops}개 작업) → {r.after.kind} {r.after.version ?? ''} ({r.after.ops}개)</span>
				<div class="ml-auto"><CopyButton text={toMarkdown(r)} label="Markdown 복사" /></div>
			</div>
			<div class="stats stats-vertical sm:stats-horizontal bg-base-200 w-full" id="oad-counts">
				{#each ['breaking', 'warning', 'info'] as Severity[] as s (s)}
					<label class="stat cursor-pointer py-2">
						<div class="stat-title flex items-center gap-2 text-xs"><input type="checkbox" class="checkbox checkbox-xs" bind:checked={show[s]} />{SEV[s].label}</div>
						<div class="stat-value text-2xl {r.counts[s] ? (s === 'breaking' ? 'text-error' : s === 'warning' ? 'text-warning' : '') : 'text-base-content/60'}">{r.counts[s]}</div>
						<div class="stat-desc">{SEV[s].desc}</div>
					</label>
				{/each}
			</div>
			{#if !r.changes.length}
				<div class="alert alert-success alert-soft text-sm">바뀐 점이 없습니다.</div>
			{:else if r.counts.breaking === 0}
				<div class="alert alert-success alert-soft text-sm">깨지는 변경은 없습니다.{r.counts.warning ? ' 「깨질 수 있음」은 클라이언트 구현을 확인하세요.' : ''}</div>
			{/if}
			<ul class="flex flex-col gap-3" id="oad-list">
				{#each groups as [op, cs] (op)}
					<li class="border-base-300 rounded-box border p-3">
						<div class="mb-2 font-mono text-sm font-semibold">{op}</div>
						<ul class="flex flex-col gap-1">
							{#each cs as c, i (i)}
								<li class="flex flex-wrap items-baseline gap-2 text-sm">
									<span class="badge {SEV[c.sev].badge} badge-sm shrink-0">{SEV[c.sev].label}</span>
									{#if c.where !== '작업'}<span class="font-mono text-xs">{c.where}</span>{/if}
									<span>{c.msg}</span>
								</li>
							{/each}
						</ul>
					</li>
				{/each}
			</ul>
			<details class="text-base-content/70 text-xs">
				<summary class="cursor-pointer">판정 기준</summary>
				<ul class="mt-2 list-disc space-y-1 pl-5">
					<li>요청(파라미터·본문)은 서버가 더 까다로워지면 깨집니다: 새 필수 값, 줄어든 enum·길이·범위, 바뀐 타입, 없어진 미디어 타입.</li>
					<li>응답은 클라이언트가 기대한 것이 없어지거나 모르는 것이 오면 깨집니다: 없어진 필수 필드, 바뀐 타입, 바뀐 성공 상태 코드. 늘어난 enum·null 가능·int64 는 생성한 클라이언트(Jackson enum, Kotlin non-null, int)에 따라 깨질 수 있습니다.</li>
					<li>경로 변수 이름만 바뀐 것({'{orderId}'} → {'{id}'})은 같은 엔드포인트로 봅니다. 문서 밖을 가리키는 $ref 는 비교하지 않습니다.</li>
				</ul>
			</details>
		</div>
	</section>
{/if}
