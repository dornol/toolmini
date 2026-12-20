<script lang="ts">
	import CopyButton from '#lib/CopyButton.svelte';
	import * as A from '#lib/ascii.js';

	type Tab = 'table' | 'convert' | 'keys';
	let tab = $state<Tab>('table');

	// ── 표 ──
	let q = $state('');
	let range = $state<'ascii' | 'ext'>('ascii');
	type Kind = 'all' | A.Row['kind'] | 'letter';
	let kind = $state<Kind>('all');
	const KINDS: [Kind, string][] = [
		['all', '전체'],
		['control', '제어 문자'],
		['digit', '숫자'],
		['letter', '영문자'],
		['symbol', '기호·공백']
	];
	let rows = $derived.by(() => {
		let r = range === 'ascii' ? A.ASCII : A.EXTENDED;
		if (range === 'ascii' && kind !== 'all')
			r = r.filter((x) => (kind === 'letter' ? x.kind === 'upper' || x.kind === 'lower' : kind === 'symbol' ? x.kind === 'symbol' || x.kind === 'space' : x.kind === kind));
		return A.searchRows(q, r);
	});
	const utf8 = (n: number) => [...new TextEncoder().encode(String.fromCharCode(n))].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

	// ── 변환 ──
	let text = $state('Hello, 한글 😀');
	let unit = $state<A.Unit>('cp');
	let outputs = $derived(A.FORMATS.filter((f) => f.units.includes(unit)).map((f) => ({ ...f, out: f.fn(text, unit), warn: f.note?.(text) ?? null })));
	let codes = $state('U+D55C \\uAE00 &#x1F600; 0x21');
	let base = $state<10 | 16 | 8 | 2>(10);
	let asBytes = $state(false);
	let decoded = $derived(A.decode(codes, { base, bytes: asBytes }));
	const UNITS: [A.Unit, string, string][] = [
		['cp', '코드포인트', '글자 하나에 숫자 하나 (😀 = U+1F600)'],
		['utf16', 'UTF-16', 'Java char · JS 문자열 단위. 😀 는 두 개(서로게이트 쌍)'],
		['utf8', 'UTF-8 바이트', '파일·네트워크에 실리는 바이트. 한글은 3바이트']
	];

	// ── 키 코드 ──
	type KeyInfo = { key: string; code: string; keyCode: number; location: number; mods: string; repeat: boolean; composing: boolean; type: string };
	let last = $state<KeyInfo | null>(null);
	let log = $state<KeyInfo[]>([]);
	let keyBox = $state('');
	const LOC = ['표준', '왼쪽', '오른쪽', '숫자 키패드'];
	function onKey(e: KeyboardEvent) {
		const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean).join('+');
		const k: KeyInfo = { key: e.key, code: e.code, keyCode: e.keyCode, location: e.location, mods, repeat: e.repeat, composing: e.isComposing, type: e.type };
		last = k;
		log = [k, ...log].slice(0, 12);
		// 단축키가 브라우저 동작(뒤로 가기, 찾기 등)을 일으키지 않게. Tab·Esc 는 포커스 이동에 필요하니 둔다
		if (e.key !== 'Tab' && e.key !== 'Escape' && (e.ctrlKey || e.metaKey || e.altKey || /^F\d{1,2}$/.test(e.key))) e.preventDefault();
	}
	const showKey = (k: string) => (k === ' ' ? '" " (Space)' : k);
	let snippet = $derived(
		last
			? `window.addEventListener('keydown', (e) => {\n  if (e.isComposing) return; // 한글 입력 조합 중에는 무시\n  if (${[last.mods.includes('Ctrl') && 'e.ctrlKey', last.mods.includes('Meta') && 'e.metaKey', last.mods.includes('Alt') && 'e.altKey', last.mods.includes('Shift') && 'e.shiftKey'].filter(Boolean).concat(`e.key === ${JSON.stringify(last.key)}`).join(' && ')}) {\n    e.preventDefault();\n    // ...\n  }\n});`
			: ''
	);
</script>

<h1 class="page-title">ASCII · 문자 코드</h1>
<p class="page-lead">ASCII 표(제어 문자 이름·이스케이프·Ctrl 키), 글자를 10진·16진·\u·&#x;·%XX 로 바꾸고 되돌리기, 키보드 이벤트의 key·code·keyCode 를 확인합니다.</p>

<div role="tablist" class="tabs tabs-lift">
	{#each [['table', 'ASCII 표'], ['convert', '문자 ↔ 코드'], ['keys', '키 코드']] as [k, l] (k)}
		<button role="tab" aria-selected={tab === k} class="tab" class:tab-active={tab === k} onclick={() => (tab = k as Tab)}>{l}</button>
	{/each}
</div>

{#if tab === 'table'}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<div class="flex flex-wrap items-center gap-2">
				<input id="ascii-q" type="search" class="input input-sm w-full sm:w-64" placeholder="A, 65, 0x1b, ^C, \n, esc, 줄바꿈" aria-label="ASCII 검색" bind:value={q} />
				<div class="join" role="group" aria-label="범위">
					<button class="btn btn-sm join-item {range === 'ascii' ? 'btn-neutral' : ''}" aria-pressed={range === 'ascii'} onclick={() => (range = 'ascii')}>0–127 ASCII</button>
					<button class="btn btn-sm join-item {range === 'ext' ? 'btn-neutral' : ''}" aria-pressed={range === 'ext'} onclick={() => (range = 'ext')}>128–255 Latin-1 · Windows-1252</button>
				</div>
			</div>
			{#if range === 'ascii'}
				<div class="flex flex-wrap gap-1" role="group" aria-label="종류">
					{#each KINDS as [k, l] (k)}
						<button class="btn btn-xs {kind === k ? 'btn-primary' : 'btn-ghost border-base-300'}" aria-pressed={kind === k} onclick={() => (kind = k)}>{l}</button>
					{/each}
				</div>
			{:else}
				<p class="text-base-content/70 text-sm">
					128 이상은 ASCII 가 아닙니다. 같은 바이트라도 ISO-8859-1(Latin-1)과 Windows-1252 는 0x80–0x9F 가 다릅니다. "깨진 모양"은 그 글자를 UTF-8 로 저장한 파일을 Windows-1252(또는 Latin-1)로 잘못 열었을 때 보이는 글자입니다 — <code>Ã©</code> 가 보이면 원래 <code>é</code> 입니다.
				</p>
			{/if}
			<div class="overflow-x-auto">
				{#if range === 'ascii'}
					<table class="table table-sm table-pin-rows" id="ascii-table">
						<thead><tr><th>10진</th><th>16진</th><th>8진</th><th>2진</th><th>문자</th><th>이름</th><th>이스케이프 · Ctrl</th><th>HTML</th></tr></thead>
						<tbody class="font-mono">
							{#each rows as r (r.dec)}
								<tr class="hover:bg-base-200">
									<td>{r.dec}</td>
									<td>{r.hex}</td>
									<td>{r.oct}</td>
									<td class="text-base-content/70">{r.bin}</td>
									<td class="font-semibold {r.kind === 'control' || r.kind === 'space' ? 'text-info' : 'text-base'}">{r.char}</td>
									<td class="font-sans text-xs">
										{#if r.ctrl}<span class="font-medium">{r.ctrl.name}</span>{#if r.ctrl.ko}<span class="text-base-content/70"> — {r.ctrl.ko}</span>{/if}{:else if r.kind === 'space'}Space{/if}
									</td>
									<td>{[r.ctrl?.esc, r.caret].filter(Boolean).join('  ')}</td>
									<td class="text-base-content/70">{r.entity ?? ''}</td>
								</tr>
							{:else}
								<tr><td colspan="8" class="text-base-content/70 text-center font-sans">맞는 문자가 없습니다.</td></tr>
							{/each}
						</tbody>
					</table>
				{:else}
					<table class="table table-sm table-pin-rows" id="ext-table">
						<thead><tr><th>10진</th><th>16진</th><th>Latin-1</th><th>Windows-1252</th><th>HTML</th><th>UTF-8 바이트</th><th>깨진 모양</th></tr></thead>
						<tbody class="font-mono">
							{#each rows as r (r.dec)}
								<tr class="hover:bg-base-200">
									<td>{r.dec}</td>
									<td>{r.hex}</td>
									<td class="font-semibold">{r.dec < 160 ? '(제어)' : r.char}</td>
									<td class={r.cp1252 !== undefined ? 'text-warning font-semibold' : 'text-base-content/70'}>{r.cp1252 !== undefined ? r.cp1252 || '(정의 안 됨)' : '같음'}</td>
									<td class="text-base-content/70">{r.entity ?? ''}</td>
									<td>{r.dec >= 160 ? utf8(r.dec) : ''}</td>
									<td>{r.mojibake ?? ''}</td>
								</tr>
							{:else}
								<tr><td colspan="7" class="text-base-content/70 text-center font-sans">맞는 문자가 없습니다.</td></tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</div>
			<p class="text-base-content/70 text-xs">
				대문자와 소문자는 32(0x20) 차이라 <code>c ^ 0x20</code> 으로 바뀝니다. 숫자 글자는 <code>c - '0'</code>(48)로 값이 됩니다. Ctrl+글자는 그 글자의 코드에서 64 를 뺀 제어 문자입니다(Ctrl+C = 3). Java 문자열 이스케이프는 <code>\b \t \n \f \r</code> 만 있고 나머지는 <code>\u001b</code> 처럼 씁니다.
			</p>
		</div>
	</section>
{:else if tab === 'convert'}
	<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
		<section class="panel rounded-tl-none mb-0">
			<div class="card-body gap-3">
				<h2 class="section-title mb-0">문자 → 코드</h2>
				<textarea id="conv-text" aria-label="변환할 문자열" class="textarea h-20 w-full" bind:value={text}></textarea>
				<div class="join" role="group" aria-label="단위">
					{#each UNITS as [u, l, tip] (u)}
						<button class="btn btn-sm join-item {unit === u ? 'btn-neutral' : ''}" aria-pressed={unit === u} title={tip} onclick={() => (unit = u)}>{l}</button>
					{/each}
				</div>
				<p class="text-base-content/70 -mt-1 text-xs">{UNITS.find((x) => x[0] === unit)?.[2]}</p>
				<dl class="space-y-2" id="conv-out">
					{#each outputs as o (o.key)}
						<div>
							<dt class="flex items-center gap-2 text-xs font-semibold">{o.label}<span class="ml-auto"><CopyButton text={o.out} /></span></dt>
							<dd class="output mt-1 text-xs" data-fmt={o.key}>{o.out}</dd>
							{#if o.warn}<dd class="text-warning mt-1 text-xs">{o.warn}</dd>{/if}
						</div>
					{/each}
				</dl>
				<p class="text-base-content/70 text-xs">글자마다 이름·범주·보이지 않는 문자를 보려면 <a class="link" href="../text/">문자열 · 한글 도구</a>의 유니코드 검사를, EUC-KR 바이트나 Java byte[] 는 <a class="link" href="../bytes/">바이트 변환</a>을 쓰세요.</p>
			</div>
		</section>
		<section class="panel mb-0">
			<div class="card-body gap-3">
				<h2 class="section-title mb-0">코드 → 문자</h2>
				<textarea id="conv-codes" aria-label="코드" class="textarea h-20 w-full font-mono" bind:value={codes}></textarea>
				<p class="text-base-content/70 -mt-1 text-xs">U+AC00 · 가 · \u&#123;1F600&#125; · &amp;#xAC00; · &amp;#44032; · &amp;amp; · %EA%B0%80 · \xEA · 0x41 · 0b1000001 을 섞어 써도 됩니다. \x 와 %XX 는 UTF-8 바이트로 읽습니다.</p>
				<div class="flex flex-wrap items-center gap-3 text-sm">
					<label class="flex items-center gap-2">
						접두사 없는 숫자
						<select id="conv-base" class="select select-sm w-28" bind:value={base}>
							<option value={10}>10진수</option>
							<option value={16}>16진수</option>
							<option value={8}>8진수</option>
							<option value={2}>2진수</option>
						</select>
					</label>
					<label class="flex items-center gap-2"><input type="checkbox" class="checkbox checkbox-sm" bind:checked={asBytes} /> 숫자를 UTF-8 바이트로 읽기</label>
				</div>
				{#if decoded.error}<div role="alert" class="alert alert-error alert-soft py-2 text-sm">{decoded.error}</div>{/if}
				<div class="flex items-center gap-2">
					<h3 class="text-xs font-semibold">결과</h3>
					<span class="ml-auto"><CopyButton text={decoded.text} /></span>
				</div>
				<p class="output text-lg" id="conv-result">{decoded.text}</p>
				{#if decoded.tokens.length}
					<div class="flex flex-wrap gap-1" id="conv-tokens">
						{#each decoded.tokens.slice(0, 200) as t, i (i)}
							<span class="badge badge-sm {t.error ? 'badge-error' : 'badge-ghost'} font-mono" title={t.error ?? t.note ?? ''}>{t.src} → {t.cp !== undefined ? A.codeLabel(t.cp) : '?'}</span>
						{/each}
					</div>
				{/if}
			</div>
		</section>
	</div>
{:else}
	<section class="panel rounded-tl-none">
		<div class="card-body gap-3">
			<label class="text-sm" for="key-input">여기를 누르고 키를 눌러 보세요</label>
			<input id="key-input" class="input input-lg w-full font-mono" autocomplete="off" placeholder="아무 키나 누르기 (한글 입력도 됩니다)" bind:value={keyBox} onkeydown={onKey} />
			{#if last}
				<div class="grid grid-cols-2 gap-2 sm:grid-cols-4" id="key-last">
					{#each [['e.key', showKey(last.key)], ['e.code', last.code || '(없음)'], ['e.keyCode', String(last.keyCode)], ['조합 키', last.mods || '없음'], ['e.location', `${last.location} (${LOC[last.location]})`], ['e.repeat', String(last.repeat)], ['e.isComposing', String(last.composing)]] as [k, v] (k)}
						<div class="bg-base-200 rounded-box p-3">
							<div class="text-base-content/70 text-xs">{k}</div>
							<div class="font-mono text-lg font-semibold break-all" data-k={k}>{v}</div>
						</div>
					{/each}
				</div>
				{#if last.keyCode === 229 || last.composing}
					<div role="note" class="alert alert-warning alert-soft text-sm">
						한글 입력기가 조합 중인 키입니다 (keyCode 229, isComposing true). Enter 로 전송하는 입력창에서 마지막 글자가 두 번 들어가거나 전송이 두 번 되는 문제가 여기서 생깁니다. <code>if (e.isComposing) return;</code> 으로 걸러 내세요.
					</div>
				{/if}
				<div class="flex items-center gap-2">
					<h2 class="text-sm font-semibold">이 키를 처리하는 코드</h2>
					<span class="ml-auto"><CopyButton text={snippet} /></span>
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex : 스크롤되는 코드 상자는 키보드로 스크롤할 수 있어야 한다 (WCAG 2.1.1) -->
				<pre class="output overflow-x-auto break-normal! whitespace-pre! text-xs" id="key-snippet" tabindex="0" aria-label="키 처리 코드">{snippet}</pre>
				<div class="overflow-x-auto">
					<table class="table table-sm" id="key-log">
						<thead><tr><th>key</th><th>code</th><th>keyCode</th><th>조합 키</th><th>위치</th><th>조합 중</th></tr></thead>
						<tbody class="font-mono">
							{#each log as k, i (i)}
								<tr><td>{showKey(k.key)}</td><td>{k.code}</td><td>{k.keyCode}</td><td>{k.mods}</td><td class="font-sans">{LOC[k.location]}</td><td>{k.composing ? '예' : ''}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
			<p class="text-base-content/70 text-xs">
				<b>key</b> 는 입력된 글자(배열·Shift 에 따라 a, A, ㅁ), <b>code</b> 는 물리 키 위치(KeyA, 배열과 상관없음)입니다. 단축키는 code 로, 글자 입력은 key 로 처리하세요. keyCode 는 오래된 속성(deprecated)이라 새 코드에서는 쓰지 마세요.
			</p>
		</div>
	</section>
{/if}
