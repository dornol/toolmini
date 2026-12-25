<script lang="ts">
	import { onHandoff } from '#lib/handoff.js';
	import CopyButton from '#lib/CopyButton.svelte';
	import * as M from '#lib/mojibake.js';

	let input = $state('');
	// 예시는 실제로 깨뜨려 만든다 (보이지 않는 제어 문자까지 그대로)
	const twice = (t: string) => M.corrupt(M.corrupt(t, { wrote: 'utf-8', read: 'cp1252' })!, { wrote: 'utf-8', read: 'cp1252' })!;
	const EXAMPLES: [string, string][] = [
		[M.corrupt('주문이 완료되었습니다', { wrote: 'utf-8', read: 'cp1252' })!, 'UTF-8 → ISO-8859-1'],
		[M.corrupt('안녕하세요', { wrote: 'cp949', read: 'latin1' })!, 'EUC-KR → ISO-8859-1'],
		[twice('안녕하세요'), '두 번 깨짐 (MySQL latin1)'],
		[M.corrupt('안녕하세요', { wrote: 'cp949', read: 'utf-8' })!, 'EUC-KR → UTF-8 (손실)']
	];

	const result = $derived.by(() => {
		if (!input.trim()) return null;
		return { diag: M.diagnose(input), candidates: M.repair(input) };
	});

	let preview = $state('안녕하세요, 주문이 완료되었습니다.');
	const previews = $derived(
		M.STEPS.map((st) => ({ st, out: M.corrupt(preview, st) })).filter((p) => p.out !== null && p.out !== preview)
	);
	const stepText = (steps: M.Step[]) => steps.map((s) => `${M.ENC_LABEL[s.wrote]} → ${M.ENC_LABEL[s.read]}`).join(' → 다시 ');
	const showCtl = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

	// 홈 화면에서 붙여 넣은 글 받기 (handoff.ts)
	onHandoff('mojibake', (h) => {
		input = h.text;
	});
</script>

<h1 class="page-title">깨진 한글 복구</h1>
<p class="page-lead">
	<code>ì•ˆë…•</code>·<code>¾È³ç</code>·<code>Ã¬â€¢</code> 처럼 깨진 글을 UTF-8·EUC-KR(CP949)·ISO-8859-1·Windows-1252 조합으로 되돌려 보고, 어디서 인코딩이 어긋났는지(Tomcat·MySQL·엑셀·윈도 콘솔) 알려 줍니다.
</p>

<section class="panel" aria-labelledby="in-h">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<h2 id="in-h" class="font-semibold">깨진 글</h2>
			<div class="ml-auto flex flex-wrap gap-2">
				{#each EXAMPLES as [text, label] (label)}
					<button class="btn btn-xs btn-soft" onclick={() => (input = text)}>예시: {label}</button>
				{/each}
			</div>
		</div>
		<textarea id="garbled" class="textarea h-28 w-full font-mono text-sm" bind:value={input} spellcheck="false" aria-label="깨진 글" placeholder="ì•ˆë…•í•˜ì„¸ìš”"></textarea>

		{#if result}
			{#if result.diag.kind === 'ok' && !result.candidates.length}
				<div role="status" class="alert alert-success alert-soft text-sm">깨지지 않은 글로 보입니다.</div>
			{:else if result.diag.kind === 'question'}
				<div role="alert" class="alert alert-warning alert-soft text-sm">{result.diag.detail}</div>
			{:else if result.diag.kind === 'replacement' && !result.candidates.length}
				<div role="alert" class="alert alert-warning alert-soft text-sm">{result.diag.detail}</div>
			{:else if !result.candidates.length}
				<div role="status" class="alert alert-info alert-soft text-sm">알려진 조합으로는 되돌리지 못했습니다. 다른 문자셋(Shift_JIS·GB2312 등)이거나 일부가 잘린 글일 수 있습니다.</div>
			{/if}

			{#if result.candidates.length}
				<h3 class="mt-2 font-medium">되돌린 결과 <span class="text-base-content/60 text-sm font-normal">가능성 높은 순</span></h3>
				<ol class="flex flex-col gap-3">
					{#each result.candidates as c, i (c.text)}
						{const ex = $derived(M.explain(c.steps))}
						<li class="rounded-box border p-3 {i === 0 ? 'border-primary' : 'border-base-300'}">
							<div class="flex items-start gap-2">
								<p class="min-w-0 flex-1 text-lg break-all whitespace-pre-wrap" lang="ko">{c.text}</p>
								<CopyButton text={c.text} />
							</div>
							<p class="text-base-content/70 mt-1 text-sm">
								<span class="font-medium">{ex.title}</span>
								{#if c.lossy}<span class="badge badge-warning badge-soft badge-sm ml-1">일부 손실</span>{/if}
							</p>
							{#if i === 0}
								<details class="mt-2 text-sm" open>
									<summary class="cursor-pointer">흔한 원인</summary>
									<ul class="text-base-content/80 mt-1 list-disc pl-5">
										{#each ex.causes as cause (cause)}<li>{cause}</li>{/each}
									</ul>
								</details>
							{:else}
								<p class="text-base-content/60 text-xs">되돌린 순서: {stepText(c.steps)}</p>
							{/if}
						</li>
					{/each}
				</ol>
			{/if}
		{/if}
	</div>
</section>

<section class="panel" aria-labelledby="pv-h">
	<div class="card-body gap-3">
		<h2 id="pv-h" class="font-semibold">이렇게 깨집니다</h2>
		<p class="text-base-content/70 text-sm">정상 글을 넣으면 인코딩을 잘못 맞췄을 때 어떤 모양이 되는지 보여 줍니다. 로그·DB 에서 본 모양과 비교해 원인을 찾을 때 쓰세요.</p>
		<label class="flex flex-col gap-1">
			<span class="text-sm">정상 글</span>
			<input class="input input-sm w-full" bind:value={preview} aria-label="정상 글" />
		</label>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex : 가로로 스크롤되는 표는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
		<div class="overflow-x-auto" tabindex="0" role="region" aria-label="깨진 모양 표">
			<table class="table-sm table">
				<thead><tr><th>쓴 인코딩 → 읽은 인코딩</th><th>보이는 모양</th></tr></thead>
				<tbody>
					{#each previews as p (p.st.wrote + p.st.read)}
						<tr>
							<td class="text-sm whitespace-nowrap">{M.ENC_LABEL[p.st.wrote]} → {M.ENC_LABEL[p.st.read]}</td>
							<td class="font-mono text-sm break-all">{showCtl(p.out!)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</div>
</section>
