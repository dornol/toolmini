<script lang="ts">
	// 파서가 낸 알림 하나 (gclog·heapinfo·jstat·nmt·linuxmem·linuxdisk·ulimit·vmstat 의 Hint). class: 위젯 시험이 고르는 이름
	import type { Hint } from '#lib/gclog.js';
	let { hint, class: cls = '' }: { hint: Hint; class?: string } = $props();
	const ALERT = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' } as const;
</script>

<div role="note" class={['alert alert-soft text-sm', ALERT[hint.level], cls]}>
	<div class="text-left"><strong class="block">{hint.title}</strong><span>{hint.body}</span></div>
</div>
