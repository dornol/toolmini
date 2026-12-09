<script lang="ts">
	let {
		onfiles,
		accept = '',
		multiple = false,
		label = '파일을 끌어다 놓거나 클릭해서 선택'
	}: {
		onfiles: (files: File[]) => void;
		accept?: string;
		multiple?: boolean;
		label?: string;
	} = $props();

	let over = $state(false);
	let input: HTMLInputElement;

	function handle(list: FileList | null | undefined) {
		if (!list || list.length === 0) return;
		onfiles(multiple ? [...list] : [list[0]]);
	}
</script>

<button
	type="button"
	class="dropzone"
	class:over
	onclick={() => input.click()}
	ondragover={(e) => {
		e.preventDefault();
		over = true;
	}}
	ondragleave={() => (over = false)}
	ondrop={(e) => {
		e.preventDefault();
		over = false;
		handle(e.dataTransfer?.files);
	}}
>
	{label}
</button>
<input
	bind:this={input}
	type="file"
	{accept}
	{multiple}
	hidden
	onchange={(e) => {
		handle(e.currentTarget.files);
		e.currentTarget.value = '';
	}}
/>

<style>
	.dropzone {
		display: block;
		width: 100%;
		padding: 1.5rem 1rem;
		border: 2px dashed var(--border);
		border-radius: var(--radius);
		background: transparent;
		color: var(--muted);
		font-weight: 400;
		cursor: pointer;
		white-space: normal;
		transition: 0.15s;
	}
	.dropzone:hover,
	.dropzone.over {
		border-color: var(--accent);
		color: var(--fg);
		background: var(--accent-soft);
	}
</style>
