<script lang="ts">
	let { text, label = '복사' }: { text: string; label?: string } = $props();
	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout>;

	async function copy() {
		if (!text) return;
		if (navigator.clipboard && window.isSecureContext) {
			await navigator.clipboard.writeText(text);
		} else {
			// http(비보안 컨텍스트)에서는 Clipboard API가 없으므로 구식 방법 사용
			const ta = document.createElement('textarea');
			ta.value = text;
			ta.style.cssText = 'position:fixed;opacity:0';
			document.body.appendChild(ta);
			ta.select();
			document.execCommand('copy');
			ta.remove();
		}
		copied = true;
		clearTimeout(timer);
		timer = setTimeout(() => (copied = false), 1200);
	}
</script>

<button
	type="button"
	class="btn btn-xs whitespace-nowrap {copied ? 'btn-success btn-soft' : 'btn-ghost border-base-300'}"
	onclick={copy}
	disabled={!text}
>
	{copied ? '복사됨 ✓' : label}
</button>
