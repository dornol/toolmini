<script lang="ts">
	// static/favicon.svg 와 같은 모양. 색은 테마의 primary 를 따른다.
	let { class: cls = 'size-7' }: { class?: string } = $props();
</script>

<svg class={cls} viewBox="0 0 64 64" aria-hidden="true">
	<rect width="64" height="64" rx="14" fill="var(--color-primary)" />
	<path d="M17 21l12 11-12 11" fill="none" stroke="var(--color-primary-content)" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" />
	<path d="M34 44h14" fill="none" stroke="var(--color-primary-content)" stroke-width="6.5" stroke-linecap="round" />
</svg>
