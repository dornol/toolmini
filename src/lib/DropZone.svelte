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
	class="rounded-box w-full cursor-pointer border-2 border-dashed px-4 py-6 text-sm transition
		{over ? 'border-primary bg-primary/10 text-base-content' : 'border-base-300 text-base-content/60 hover:border-primary hover:text-base-content'}"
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
