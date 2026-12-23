<script lang="ts">
	// 큰 글을 받는 입력칸: 한도(bigtext.ts)를 넘으면 textarea 를 감추고(display:none 이면 그리지 않아 빠르다) 요약을 보인다.
	// textarea 는 같은 id 로 늘 남아 있어 값 읽기·쓰기(시험의 e.value = …)는 그대로 된다.
	// 큰 글을 붙여 넣거나 파일을 끌어 놓으면 입력칸에 그리기 전에 받아 바로 요약으로 바꾼다.
	import type { HTMLTextareaAttributes } from 'svelte/elements';
	import { isBig, lineCount, head, splice, sizeLabel } from './bigtext.js';

	let {
		value = $bindable(''),
		onvalue,
		class: cls = '',
		id,
		...rest
	}: Omit<HTMLTextareaAttributes, 'value'> & {
		value?: string;
		/** 안에서 값이 바뀔 때 (bind:value 대신 쓸 때) */
		onvalue?: (v: string) => void;
	} = $props();
	/** id 를 주지 않은 입력칸도 요약 칸과 짝을 짓게 (data-big-for) */
	const uid = $props.id();
	const tid = $derived(id ?? `bigtext-${uid}`);

	/** 「입력칸에서 고치기」를 누르면 큰 글도 입력칸에 (값이 한도 밑으로 내려가면 풀림) */
	let forced = $state(false);
	const big = $derived(isBig(value));
	const hide = $derived(big && !forced);
	const stats = $derived(hide ? { lines: lineCount(value).toLocaleString(), size: sizeLabel(value), head: head(value) } : null);
	$effect(() => {
		if (!big) forced = false;
	});

	function set(v: string) {
		value = v;
		onvalue?.(v);
	}
	function oninput(e: Event & { currentTarget: HTMLTextAreaElement }) {
		set(e.currentTarget.value);
		(rest.oninput as ((e: Event) => void) | undefined)?.(e);
	}
	let summary = $state<HTMLElement>();
	/** Firefox 는 글을 넣을 수 없는 요소(요약 칸)에 초점이 있을 때 붙여 넣기 이벤트를 그 요소로 보내지 않는다: 문서에서 받아 요약 칸 몫이면 처리 */
	function docPaste(e: ClipboardEvent) {
		if (e.defaultPrevented || !summary || document.activeElement !== summary) return;
		onpaste(e);
	}
	function onpaste(e: ClipboardEvent) {
		if (e.defaultPrevented) return;
		const t = e.clipboardData?.getData('text/plain');
		if (!t) return;
		const ta = e.currentTarget instanceof HTMLTextAreaElement ? e.currentTarget : null;
		const next = ta ? splice(ta.value, ta.selectionStart, ta.selectionEnd, t) : t;
		if (!ta || isBig(next)) {
			e.preventDefault();
			forced = false;
			set(next);
		}
	}
	// 파일을 입력칸에 놓으면 브라우저가 그 파일을 새로 열어 버린다: 글로 읽어 넣는다
	const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
	function ondragover(e: DragEvent) {
		if (hasFiles(e)) e.preventDefault();
	}
	async function ondrop(e: DragEvent) {
		const f = e.dataTransfer?.files?.[0];
		if (!f) return;
		e.preventDefault();
		forced = false;
		set(await f.text());
	}
</script>

<svelte:document onpaste={docPaste} />
<textarea {...rest} id={tid} class="{cls} {hide ? 'hidden' : ''}" {value} {oninput} {onpaste} {ondragover} {ondrop}></textarea>
{#if stats}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (붙여 넣기를 받으려면 초점을 받아야 한다) -->
	<div class="border-base-300 bg-base-200 rounded-box flex flex-col gap-2 border p-3" role="region" aria-label="큰 입력 요약 (여기에 붙여 넣으면 바꿈)" tabindex="0" data-big-for={tid} bind:this={summary} {onpaste} {ondragover} {ondrop}>
		<p class="text-sm font-semibold">큰 입력 · {stats.size} · {stats.lines}줄</p>
		<p class="text-base-content/70 text-xs">줄이 아주 많은 글은 브라우저(특히 Chrome)의 입력칸이 그리는 데만 몇 초~몇십 초 걸려, 입력칸 대신 요약을 보입니다. 결과는 그대로 계산합니다. 여기를 눌러 붙여 넣거나 파일을 끌어 놓으면 바꿉니다.</p>
		<pre class="bg-base-100 max-h-40 overflow-auto rounded p-2 font-mono text-xs">{stats.head}</pre>
		<div class="flex flex-wrap gap-2">
			<button class="btn btn-xs btn-ghost border-base-300" onclick={() => set('')}>비우기</button>
			<button class="btn btn-xs btn-ghost border-base-300" onclick={() => (forced = true)}>입력칸에서 고치기 (느릴 수 있음)</button>
		</div>
	</div>
{/if}
