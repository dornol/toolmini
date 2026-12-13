<script lang="ts">
	/**
	 * 본문 넓게 보기: 켜면 모든 도구가 화면 폭을 다 쓴다. 끄면 도구별 기본(표·이미지 도구만 넓게).
	 * 값은 <html data-width="wide"> 로 두어 app.html 이 렌더 전에 같은 값을 적용한다 (깜빡임 방지).
	 */
	import { onMount } from 'svelte';
	import { WIDTH_KEY, type WidthPref } from '#lib/tools.js';
	import MoveHorizontal from '@lucide/svelte/icons/move-horizontal';

	let { pref = $bindable('auto') }: { pref?: WidthPref } = $props();

	onMount(() => {
		pref = document.documentElement.dataset.width === 'wide' ? 'wide' : 'auto';
	});

	function toggle() {
		pref = pref === 'wide' ? 'auto' : 'wide';
		try {
			if (pref === 'wide') localStorage.setItem(WIDTH_KEY, 'wide');
			else localStorage.removeItem(WIDTH_KEY);
		} catch {
			/* 사생활 보호 모드 등: 이번 화면에만 적용 */
		}
		if (pref === 'wide') document.documentElement.dataset.width = 'wide';
		else delete document.documentElement.dataset.width;
	}
</script>

<button
	id="width-toggle"
	class="btn btn-sm w-full justify-start gap-2 font-normal max-lg:hidden {pref === 'wide' ? 'btn-primary btn-soft' : 'btn-ghost border-base-300'}"
	aria-pressed={pref === 'wide'}
	title="켜면 모든 도구를 화면 폭에 맞춰 넓게 봅니다. 끄면 표·이미지·비교 도구만 넓게 봅니다."
	onclick={toggle}
>
	<MoveHorizontal class="size-4" aria-hidden="true" />
	<span class="flex-1 text-left">넓게 보기</span>
	<span class="text-xs opacity-70">{pref === 'wide' ? '모든 도구' : '도구별'}</span>
</button>
