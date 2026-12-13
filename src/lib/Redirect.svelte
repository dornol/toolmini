<script lang="ts">
	// 합쳐진 도구의 예전 주소 → 새 주소. 북마크·검색 유입용.
	// 정적 빌드라 head 의 인라인 스크립트로 바로 옮기고(#jq=… 같은 해시 유지), JS 가 꺼져 있으면 meta refresh.
	import { onMount } from 'svelte';
	let { to, name }: { to: string; name: string } = $props();
	// 앱 안에서 링크로 왔을 때는 head 스크립트가 돌지 않으므로
	onMount(() => location.replace(new URL(to, location.href).href + location.hash));
	const go = $derived(`<script>location.replace(new URL(${JSON.stringify(to)}, location.href).href + location.hash)</` + `script>`);
</script>

<svelte:head>
	<!-- eslint-disable-next-line svelte/no-at-html-tags : 고정 문자열 -->
	{@html go}
	<noscript><meta http-equiv="refresh" content="0; url={to}" /></noscript>
	<meta name="robots" content="noindex" />
</svelte:head>

<p class="text-sm">이 도구는 <a class="link" href={to}>{name}</a> 로 옮겼습니다. 이동 중…</p>
