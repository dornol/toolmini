<script lang="ts">
	import { onMount } from 'svelte';
	import CopyButton from '#lib/CopyButton.svelte';
	import { onHandoff } from '#lib/handoff.js';
	import * as E from '#lib/emoji.js';

	let data = $state<Awaited<ReturnType<typeof E.loadEmoji>> | null>(null);
	let err = $state('');
	onMount(() => {
		E.loadEmoji()
			.then((d) => (data = d))
			.catch((e) => (err = String(e)));
	});
	let q = $state('');
	let group = $state('');
	let tone = $state('');
	let picked = $state<E.Emoji | null>(null);
	let copied = $state('');
	let focusAt = $state(0);
	/** 화살표: 좌우는 하나씩, 위아래는 한 줄(지금 그려진 칸 수)씩 */
	function gridKey(ev: KeyboardEvent) {
		const grid = ev.currentTarget as HTMLElement;
		const btns = [...grid.querySelectorAll<HTMLButtonElement>('button')];
		const cur = btns.indexOf(document.activeElement as HTMLButtonElement);
		if (cur < 0) return;
		const perRow = Math.max(1, btns.filter((b) => b.offsetTop === btns[0].offsetTop).length);
		const next = { ArrowRight: cur + 1, ArrowLeft: cur - 1, ArrowDown: cur + perRow, ArrowUp: cur - perRow, Home: 0, End: btns.length - 1 }[ev.key];
		if (next === undefined) return;
		ev.preventDefault();
		const to = Math.max(0, Math.min(btns.length - 1, next));
		focusAt = to;
		btns[to].focus();
	}
	// 붙여 넣은 글 분석 (이모지가 아니어도)
	let probe = $state('');

	const mod = $derived(E.TONES.find((t) => t.id === tone)?.mod ?? '');
	const results = $derived(data ? E.search(group ? data.list.filter((x) => x.group === group) : data.list, q, q.trim() ? 300 : 2000) : []);
	// 단추 2천 개를 한 번에 그리면 느린 기계에서 몇 초 멈춘다(WebKit 첫 그리기 1초, Firefox 는 글자 칠 때마다 0.35초): 앞 240개만, 나머지는 「더 보기」
	const PAGE = 240;
	let limit = $state(PAGE);
	const visible = $derived(results.slice(0, limit));
	$effect(() => {
		void q;
		void group;
		limit = PAGE;
		focusAt = 0;
	});
	const shown = $derived(picked ? E.withTone(picked, mod) : '');
	const target = $derived(probe || shown);
	const info = $derived(target ? E.charInfo(target) : null);
	/** 코드 포인트마다 이름 (이모지 자료·이음 글자·지역 표시·태그) */
	const cpName = (c: number): string => {
		if (E.NAMED[c]) return E.NAMED[c];
		if (c >= 0x1f1e6 && c <= 0x1f1ff) return `지역 표시 ${String.fromCharCode(65 + c - 0x1f1e6)}`;
		if (c >= 0xe0020 && c <= 0xe007e) return `태그 ${String.fromCharCode(c - 0xe0000)}`;
		const ch = String.fromCodePoint(c);
		const hit = data?.list.find((x) => x.e === ch || x.e === ch + '️');
		return hit ? hit.ko : '';
	};
	async function pick(x: E.Emoji) {
		picked = x;
		probe = '';
		const s = E.withTone(x, mod);
		try {
			await navigator.clipboard.writeText(s);
			copied = s;
		} catch {
			copied = '';
		}
	}
	onHandoff('emoji', (h) => {
		// MySQL 오류 문구면 '\xF0\x9F\x98\x80' 를 글자로 풀어 보인다
		const m = /Incorrect string value: '((?:\\x[0-9A-F]{2})+)/i.exec(h.text);
		probe = m ? new TextDecoder().decode(Uint8Array.from(m[1].match(/[0-9A-F]{2}/gi)!.map((x) => parseInt(x, 16)))) : h.text.trim();
	});
</script>

<h1 class="page-title">이모지 · 글자 정보</h1>
<p class="page-lead">이모지를 한국어·영어 이름, 키워드, 초성(ㅇㅈ), 코드 포인트(U+1F600)로 찾아 누르면 복사합니다. 고른 이모지나 붙여 넣은 글자의 코드 포인트, UTF-8·UTF-16 바이트, 언어마다 다른 길이(JS·Java length·Python len·MySQL), MySQL utf8(mb3) 열에 들어가는지, 언어별 이스케이프를 보입니다. 길이·이스케이프는 Java 21·Python 3.13·MySQL 8.4 에서 잰 값과 같습니다.</p>

<section class="panel">
	<div class="card-body gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<input class="input input-sm w-64" bind:value={q} placeholder="찾기: 웃음 · ㅇㅈ · thumbs · U+1F600" aria-label="이모지 찾기" id="emoji-q" />
			<select class="select select-sm w-auto" bind:value={group} aria-label="분류">
				<option value="">모든 분류</option>
				{#each data?.groups ?? [] as g (g)}<option value={g}>{E.GROUP_KO[g] ?? g}</option>{/each}
			</select>
			<div class="join" role="group" aria-label="피부색">
				{#each E.TONES as t (t.id)}<button class={['btn btn-sm join-item', { 'btn-active': tone === t.id }]} onclick={() => (tone = t.id)} title={t.label}>{t.id ? '✋' + t.mod : '✋'}</button>{/each}
			</div>
			{#if data}<span class="text-base-content/70 text-xs">{results.length.toLocaleString()}개 · 유니코드 이모지 {data.version} · 이름은 CLDR 한국어</span>{/if}
		</div>
		{#if err}<p class="text-error text-sm" role="alert">이모지 자료를 불러오지 못했습니다: {err}</p>{/if}
		{#if !data && !err}<p class="text-sm">불러오는 중…</p>{/if}
		<!-- 이모지가 2천 개라 Tab 은 한 번만 멈추고 안에서는 화살표·Home·End 로 옮긴다 (roving tabindex) -->
		<!-- svelte-ignore a11y_interactive_supports_focus (초점은 안의 단추 하나가 받는다) -->
		<div class="flex max-h-96 flex-wrap gap-1 overflow-y-auto p-1" id="emoji-grid" role="toolbar" aria-orientation="horizontal" aria-label="이모지 (화살표로 옮기고 Enter 로 복사)" data-roving onkeydown={gridKey}>
			{#each visible as x, i (x.e)}
				<button class="btn btn-ghost btn-sm h-10 w-10 p-0 text-2xl" tabindex={i === Math.min(focusAt, visible.length - 1) ? 0 : -1} title={`${x.ko} · ${x.en}`} aria-label={x.ko} onclick={() => pick(x)} onfocus={() => (focusAt = i)}>{E.withTone(x, mod)}</button>
			{/each}
		</div>
		{#if results.length > visible.length}
			<button class="btn btn-sm btn-ghost border-base-300 self-start" id="emoji-more" onclick={() => (limit += PAGE * 2)}>더 보기 ({(results.length - visible.length).toLocaleString()}개 남음)</button>
		{/if}
		{#if copied}<p class="text-success text-sm" role="status">{copied} 복사함</p>{/if}
	</div>
</section>

<section class="panel">
	<div class="card-body gap-3">
		<h2 class="card-title text-base">글자 정보</h2>
		<input class="input input-sm w-full" bind:value={probe} placeholder="아무 글자나 붙여 넣기 (위에서 고른 이모지는 비워 두면)" aria-label="글자" id="emoji-probe" />
		{#if info}
			<div class="flex flex-wrap items-center gap-3">
				<span class="max-w-full text-5xl break-all" id="emoji-shown">{target}</span>
				<div class="min-w-0 flex-1">
					{#if picked && !probe}<p class="font-semibold">{picked.ko}</p><p class="text-base-content/70 text-sm">{picked.en} · {E.GROUP_KO[picked.group] ?? picked.group} › {picked.sub} · Emoji {picked.version}</p>{#if picked.koKw.length}<p class="text-base-content/70 text-xs">{picked.koKw.join(', ')}</p>{/if}{/if}
					<p class="mt-1 text-sm" id="emoji-mb3">
						{#if info.mysqlUtf8mb3}<span class="text-success">MySQL utf8(mb3) 열에도 들어감</span>{:else}<span class="text-error">MySQL utf8(utf8mb3) 열에는 못 넣음 — ERROR 1366 Incorrect string value. 열·테이블·연결 문자셋을 utf8mb4 로</span>{/if}
					</p>
				</div>
			</div>
			<div class="grid gap-4 md:grid-cols-2">
				<table class="table-sm table" id="emoji-lengths">
					<tbody>{#each info.lengths as l (l.label)}<tr><td>{l.label}<br /><span class="text-base-content/70 text-xs">{l.note ?? ''}</span></td><td class="text-right font-mono text-lg">{l.value}</td></tr>{/each}</tbody>
				</table>
				<table class="table-sm table" id="emoji-cps">
					<thead><tr><th>코드 포인트</th><th>UTF-8</th><th></th></tr></thead>
					<tbody>
						{#each info.codePoints as c, i (i)}
							<tr><td class="font-mono">{E.cpLabel(c)}</td><td class="font-mono text-xs">{[...new TextEncoder().encode(String.fromCodePoint(c))].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}</td><td class="text-xs">{cpName(c)}</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
			<table class="table-sm table" id="emoji-escapes">
				<tbody>{#each info.escapes as e (e.label)}<tr><td class="w-48 text-sm">{e.label}</td><td class="font-mono text-xs break-all">{e.value}</td><td><CopyButton text={e.value} /></td></tr>{/each}</tbody>
			</table>
			{#if info.graphemes !== info.codePoints.length}<p class="text-base-content/70 text-xs">보이는 글자 {info.graphemes}개가 코드 포인트 {info.codePoints.length}개로 되어 있습니다 — 글자 수 제한·자르기(substring)를 코드 단위로 하면 이모지가 깨집니다. Java 는 BreakIterator, JS 는 Intl.Segmenter 로 자르세요.</p>{/if}
		{/if}
	</div>
</section>
