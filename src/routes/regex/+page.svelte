<script lang="ts">
	import BigText from '#lib/BigText.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import { parseRegexLiteral } from '#lib/regexlit.js';
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import type { Req, Res, Match } from './regex.worker';

	const FLAGS: { f: string; label: string; desc: string }[] = [
		{ f: 'g', label: 'g', desc: '전역 — 모든 매치' },
		{ f: 'i', label: 'i', desc: '대소문자 무시' },
		{ f: 'm', label: 'm', desc: '여러 줄 — ^ $가 각 줄에 매치' },
		{ f: 's', label: 's', desc: 'dotAll — .이 줄바꿈도 매치' },
		{ f: 'u', label: 'u', desc: '유니코드 — \\p{...}, 서로게이트 쌍' },
		{ f: 'v', label: 'v', desc: 'unicodeSets — u 에 더해 [a-z&&[^aeiou]] 교집합·[\\w--\\d] 차집합·[a[b]] 합집합 (Java·Python 에서 옮긴 패턴이 씀)' },
		{ f: 'y', label: 'y', desc: 'sticky — lastIndex 위치에서만' }
	];

	const PRESETS: { name: string; pattern: string; flags: string }[] = [
		{ name: '이메일', pattern: String.raw`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`, flags: 'g' },
		{ name: 'URL', pattern: String.raw`https?:\/\/[^\s/$.?#][^\s]*`, flags: 'gi' },
		{ name: 'IPv4', pattern: String.raw`\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b`, flags: 'g' },
		{ name: '휴대폰', pattern: String.raw`01[016789]-?\d{3,4}-?\d{4}`, flags: 'g' },
		{ name: '날짜', pattern: String.raw`(?<year>\d{4})-(?<month>0[1-9]|1[0-2])-(?<day>0[1-9]|[12]\d|3[01])`, flags: 'g' },
		{ name: '한글', pattern: String.raw`[가-힣]+`, flags: 'g' },
		{ name: 'UUID', pattern: String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`, flags: 'gi' }
	];

	let pattern = $state(String.raw`(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})`);
	let flags = $state('g');
	let text = $state(`배포일: 2026-12-09, 다음 점검 2027-01-15
문의: dev@example.com / 010-1234-5678
https://example.com/docs?id=42`);
	let replacement = $state('$<day>/$<month>/$<year>');
	let view = $state<'matches' | 'replace' | 'split'>('matches');

	let res = $state.raw<Res | null>(null);
	let timedOut = $state(false);

	let worker: Worker | null = null;
	let reqId = 0;
	let timer: ReturnType<typeof setTimeout>;
	let debounce: ReturnType<typeof setTimeout>;
	const TIMEOUT_MS = 1500;

	function spawn() {
		worker?.terminate();
		worker = new Worker(new URL('./regex.worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = (e: MessageEvent<Res>) => {
			if (e.data.id !== reqId) return;
			clearTimeout(timer);
			timedOut = false;
			res = e.data;
		};
	}

	function run() {
		if (!worker) return;
		const id = ++reqId;
		const req: Req = { id, pattern, flags, text, replacement: view === 'replace' ? replacement : null };
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (id !== reqId) return;
			// 응답 없음 → 워커를 죽이고 새로 만든다 (탭은 멈추지 않음)
			timedOut = true;
			res = null;
			spawn();
		}, TIMEOUT_MS);
		worker.postMessage(req);
	}

	onMount(() => {
		spawn();
		run();
		return () => {
			worker?.terminate();
			clearTimeout(timer);
			clearTimeout(debounce);
		};
	});

	$effect(() => {
		void [pattern, flags, text, replacement, view];
		clearTimeout(debounce);
		debounce = setTimeout(run, 120);
	});

	function toggleFlag(f: string) {
		// u 와 v 는 함께 쓸 수 없다
		const base = f === 'u' ? flags.replace('v', '') : f === 'v' ? flags.replace('u', '') : flags;
		flags = flags.includes(f) ? flags.replace(f, '') : [...base + f].sort((a, b) => 'gimsuvy'.indexOf(a) - 'gimsuvy'.indexOf(b)).join('');
	}

	// 하이라이트용 조각
	type Seg = { text: string; m?: number; empty?: boolean };
	let segments = $derived.by((): Seg[] => {
		if (!res || !res.ok) return [{ text }];
		const out: Seg[] = [];
		let pos = 0;
		res.matches.forEach((m, i) => {
			if (m.index < pos) return;
			if (m.index > pos) out.push({ text: text.slice(pos, m.index) });
			if (m.end === m.index) out.push({ text: '', m: i, empty: true });
			else out.push({ text: text.slice(m.index, m.end), m: i });
			pos = m.end;
		});
		if (pos < text.length) out.push({ text: text.slice(pos) });
		return out;
	});

	let matches = $derived<Match[]>(res && res.ok ? res.matches : []);

	// 코드 내보내기
	/** Python re는 (?<name>) 대신 (?P<name>), \k<name> 대신 (?P=name) */
	const toPython = (s: string) => s.replace(/\(\?<(?![=!])/g, '(?P<').replace(/\\k<(\w+)>/g, '(?P=$1)');
	const javaEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
	let javaFlags = $derived(
		[flags.includes('i') && 'Pattern.CASE_INSENSITIVE', flags.includes('m') && 'Pattern.MULTILINE', flags.includes('s') && 'Pattern.DOTALL', flags.includes('u') && 'Pattern.UNICODE_CASE']
			.filter(Boolean)
			.join(' | ')
	);
	let snippets = $derived([
		{ lang: 'JavaScript', code: `/${pattern.replace(/(?<!\\)\//g, '\\/')}/${flags}` },
		{ lang: 'Java', code: `Pattern.compile("${javaEscape(pattern)}"${javaFlags ? `, ${javaFlags}` : ''})` },
		{ lang: 'Python', code: `re.compile(r"${toPython(pattern).replace(/"/g, '\\"')}"${[flags.includes('i') && 're.I', flags.includes('m') && 're.M', flags.includes('s') && 're.S'].filter(Boolean).length ? ', ' + [flags.includes('i') && 're.I', flags.includes('m') && 're.M', flags.includes('s') && 're.S'].filter(Boolean).join(' | ') : ''})` }
	]);

	const COLORS = ['bg-primary/25', 'bg-secondary/25'];

	// 홈 화면에서 넘긴 /…/flags·Pattern.compile("…")·re.compile(r"…")
	// 옮기면서 바꾼 것·주의 (COMMENTS 모드 풀기, 플래그 자리가 아닌 re.I 등)
	let literalNotes = $state<string[]>([]);
	onHandoff('regex', (h) => {
		const r = parseRegexLiteral(h.text);
		pattern = r ? r.pattern : h.text.trim();
		if (r) flags = [...new Set(r.flags)].filter((f) => FLAGS.some((x) => x.f === f)).join('');
		literalNotes = r?.notes ?? [];
	});
</script>

<h1 class="page-title">정규식 테스터</h1>
<p class="page-lead">입력하는 즉시 매치를 하이라이트하고, 캡처 그룹·치환 결과를 보여줍니다. 브라우저의 JavaScript 정규식 엔진을 사용합니다.</p>

<section class="panel">
	<div class="card-body">
		<div class="flex flex-wrap items-center gap-1">
			<span class="text-base-content/70 mr-1 text-xs">예제</span>
			{#each PRESETS as p (p.name)}
				<button class="btn btn-xs btn-ghost" onclick={() => ((pattern = p.pattern), (flags = p.flags), (literalNotes = []))}>{p.name}</button>
			{/each}
		</div>
		{#each literalNotes as n (n)}
			<p class="text-warning text-xs">{n}</p>
		{/each}

		<div class="join w-full">
			<span class="join-item bg-base-200 border-base-300 flex items-center border px-3 font-mono text-lg">/</span>
			<input
				id="pattern"
				type="text"
				class="input join-item flex-1 font-mono {res && !res.ok ? 'input-error' : ''}"
				bind:value={pattern}
				spellcheck="false"
				placeholder="정규식"
			/>
			<span class="join-item bg-base-200 border-base-300 flex items-center border px-3 font-mono text-lg">/{flags}</span>
		</div>

		<div class="flex flex-wrap items-center gap-2">
			{#each FLAGS as f (f.f)}
				<button
					class="btn btn-xs font-mono {flags.includes(f.f) ? 'btn-primary' : 'btn-ghost border-base-300'}"
					title={f.desc}
					onclick={() => toggleFlag(f.f)}
				>{f.label}</button>
			{/each}
			<span class="flex-1"></span>
			{#if timedOut}
				<span class="badge badge-error badge-soft">⏱ {TIMEOUT_MS / 1000}초 초과 — catastrophic backtracking 의심</span>
			{:else if res && !res.ok}
				<span class="badge badge-error badge-soft regex-error">{res.error}</span>
			{:else if res && res.ok}
				<span class="badge {matches.length ? 'badge-success' : 'badge-ghost'} badge-soft match-count">
					{matches.length}{res.truncated ? '+' : ''}개 매치
				</span>
				<span class="text-base-content/70 text-xs">{res.ms.toFixed(1)} ms</span>
			{/if}
		</div>

		<div class="grid gap-4 lg:grid-cols-2">
			<fieldset class="fieldset">
				<legend class="fieldset-legend">테스트 문자열</legend>
				<BigText id="text" aria-label="테스트 문자열" class="textarea h-56 w-full font-mono" bind:value={text} spellcheck="false" />
			</fieldset>
			<fieldset class="fieldset">
				<legend class="fieldset-legend">하이라이트</legend>
				<pre class="output highlight h-56 overflow-auto">{#each segments as s, i (i)}{#if s.empty}<span class="border-primary -mx-px inline-block h-4 border-l-2 align-middle" title="빈 매치"></span>{:else if s.m !== undefined}<mark class="{COLORS[s.m % 2]} text-base-content rounded-sm">{s.text}</mark>{:else}{s.text}{/if}{/each}</pre>
			</fieldset>
		</div>
	</div>
</section>

<section class="panel">
	<div class="card-body">
		<div role="tablist" class="tabs tabs-box tabs-sm w-fit">
			<button role="tab" aria-selected={view === 'matches'} class={['tab', { 'tab-active': view === 'matches' }]} onclick={() => (view = 'matches')}>매치 · 그룹</button>
			<button role="tab" aria-selected={view === 'replace'} class={['tab', { 'tab-active': view === 'replace' }]} onclick={() => (view = 'replace')}>치환</button>
			<button role="tab" aria-selected={view === 'split'} class={['tab', { 'tab-active': view === 'split' }]} onclick={() => (view = 'split')}>split</button>
		</div>

		{#if view === 'matches'}
			<div class="max-h-96 overflow-auto">
				<table class="table table-sm">
					<thead><tr><th class="w-10">#</th><th class="w-24">위치</th><th>매치</th><th>그룹</th></tr></thead>
					<tbody>
						{#each matches.slice(0, 500) as m, i (i)}
							<tr class="hover:bg-base-200">
								<td>{i + 1}</td>
								<td class="font-mono text-xs">{m.index}–{m.end}</td>
								<td class="font-mono break-all"><mark class="{COLORS[i % 2]} text-base-content rounded-sm">{m.value || '(빈 문자열)'}</mark></td>
								<td class="font-mono text-xs">
									{#each m.groups as g, gi (gi)}
										<div>
											<span class="text-base-content/70">{g.name ?? `$${gi + 1}`}</span>
											{#if g.value === undefined}<span class="text-base-content/70 italic">undefined</span>{:else}{g.value}{/if}
										</div>
									{/each}
								</td>
							</tr>
						{:else}
							<tr><td colspan="4" class="text-base-content/70">매치 없음</td></tr>
						{/each}
					</tbody>
				</table>
				{#if matches.length > 500}<p class="text-base-content/70 text-xs">처음 500개만 표시</p>{/if}
			</div>
		{:else if view === 'replace'}
			<fieldset class="fieldset">
				<legend class="fieldset-legend">치환 문자열 <span class="text-base-content/70 font-normal">$1 · $&lt;name&gt; · $& (전체) · $$ (문자 $)</span></legend>
				<input id="replacement" type="text" class="input w-full font-mono" bind:value={replacement} />
			</fieldset>
			<fieldset class="fieldset">
				<legend class="fieldset-legend flex w-full items-center"><span class="flex-1">결과</span><CopyButton text={res && res.ok ? (res.replaced ?? '') : ''} /></legend>
				<pre class="output replaced max-h-72 overflow-auto">{res && res.ok ? res.replaced : ''}</pre>
			</fieldset>
			{#if !flags.includes('g')}<p class="text-base-content/70 text-xs">g 플래그가 없으면 첫 매치만 치환됩니다.</p>{/if}
		{:else}
			<ol class="list-decimal space-y-1 pl-6 font-mono text-sm">
				{#each res && res.ok ? res.split : [] as part, i (i)}
					<li><span class="bg-base-200 rounded px-1 whitespace-pre-wrap">{part === undefined ? 'undefined' : part || '(빈 문자열)'}</span></li>
				{/each}
			</ol>
		{/if}
	</div>
</section>

<section class="panel">
	<div class="card-body">
		<h2 class="card-title">코드로 복사</h2>
		<table class="table table-sm">
			<tbody>
				{#each snippets as s (s.lang)}
					<tr>
						<th class="w-24">{s.lang}</th>
						<td class="snippet-{s.lang} font-mono text-sm break-all">{s.code}</td>
						<td class="w-px"><CopyButton text={s.code} /></td>
					</tr>
				{/each}
			</tbody>
		</table>
		<details class="collapse collapse-arrow bg-base-200">
			<summary class="collapse-title text-sm font-medium">Java · PCRE와의 차이</summary>
			<div class="collapse-content text-base-content/80 text-sm">
				<ul class="list-disc space-y-1 pl-5">
					<li>JavaScript에는 소유 수량자 <code>a++</code>, 원자 그룹 <code>(?&gt;...)</code>, <code>\A</code> <code>\Z</code>, 인라인 플래그 <code>(?i)</code>가 없습니다 (최신 브라우저는 <code>(?i:...)</code> 부분 지원).</li>
					<li>Java의 <code>Pattern.matches()</code>는 전체 일치이므로 <code>^...$</code>로 감싼 것과 같습니다.</li>
					<li>Java 문자열 리터럴에서는 백슬래시를 두 번 써야 합니다 — 위 "Java" 행은 이스케이프를 반영했습니다.</li>
					<li>치환 문자열: JavaScript는 <code>$&lt;name&gt;</code>, Java는 <code>${'{'}name{'}'}</code>를 씁니다.</li>
				</ul>
			</div>
		</details>
	</div>
</section>
