<script lang="ts">
	// 파서가 낸 알림 하나 (gclog·heapinfo·jstat·nmt·linuxmem·linuxdisk·ulimit·vmstat 의 Hint). class: 위젯 시험이 고르는 이름
	// 본문이 /server-tools 진단 탭을 말하면 (「OOM 탭」·「커널 설정 탭」) 그 탭으로 가는 링크로 (tab-links.ts)
	import type { Hint } from '#lib/gclog.js';
	import { getContext } from 'svelte';
	import { resolve } from '$app/paths';
	import { splitTabLinks, TAB_GOTO } from '#lib/tab-links.js';
	let { hint, class: cls = '' }: { hint: Hint; class?: string } = $props();
	const ALERT = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' } as const;
	const go = getContext<((tab: string) => void) | undefined>(TAB_GOTO);
	const parts = $derived(splitTabLinks(hint.body));
	const href = (tab: string) => `${resolve('/server-tools')}/?tab=${tab}`;
</script>

<div role="note" class={['alert alert-soft text-sm', ALERT[hint.level], cls]}>
	<div class="text-left">
		<strong class="block">{hint.title}</strong><span
			>{#each parts as p, i (i)}{#if typeof p === 'string'}{p}{:else}<a
						class="link tab-link"
						href={href(p.tab)}
						data-tab={p.tab}
						onclick={(e) => {
							if (!go) return;
							e.preventDefault();
							go(p.tab);
						}}>{p.text}</a
					>{/if}{/each}</span
		>
	</div>
</div>
