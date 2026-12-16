<script lang="ts">
	let {
		onfiles,
		accept = '',
		multiple = false,
		folders = false,
		label = '파일을 끌어다 놓거나 클릭해서 선택'
	}: {
		/** paths: folders 일 때 파일마다 끌어다 놓은 기준 상대 경로 ('docs/images/a.png') */
		onfiles: (files: File[], paths?: string[]) => void;
		accept?: string;
		multiple?: boolean;
		/** 폴더를 끌어다 놓으면 안의 파일까지 모두 (multiple 일 때만) */
		folders?: boolean;
		label?: string;
	} = $props();

	let over = $state(false);
	let input: HTMLInputElement;

	/** 끌어다 놓은 폴더를 펼친다 (webkitGetAsEntry: Chrome·Edge·Firefox·Safari) */
	async function walk(items: DataTransferItemList): Promise<[File[], string[]] | null> {
		const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
		if (!entries.some((e) => e.isDirectory)) return null;
		const files: File[] = [];
		const paths: string[] = [];
		const visit = async (e: FileSystemEntry, prefix: string): Promise<void> => {
			if (e.isFile) {
				const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
				files.push(f);
				paths.push(prefix + e.name);
			} else if (e.isDirectory) {
				const reader = (e as FileSystemDirectoryEntry).createReader();
				// readEntries 는 한 번에 일부(100개 정도)만 주므로 빈 배열이 올 때까지 부른다
				for (;;) {
					const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
					if (!batch.length) break;
					for (const c of batch) await visit(c, prefix + e.name + '/');
				}
			}
		};
		for (const e of entries) await visit(e, '');
		return [files, paths];
	}

	async function onDrop(dt: DataTransfer | null) {
		if (!dt) return;
		const list = [...dt.files]; // await 뒤에는 비어 있을 수 있어 먼저 복사
		if (folders && multiple) {
			const walked = await walk(dt.items).catch(() => null);
			if (walked) {
				if (walked[0].length) onfiles(...walked);
				return;
			}
		}
		handle(list);
	}

	function handle(list: FileList | File[] | null | undefined) {
		if (!list || list.length === 0) return;
		const files = multiple ? [...list] : [list[0]];
		// <input webkitdirectory> 로 고른 경우엔 webkitRelativePath 가 있다
		if (folders && files.some((f) => f.webkitRelativePath)) onfiles(files, files.map((f) => f.webkitRelativePath || f.name));
		else onfiles(files);
	}
</script>

<button
	type="button"
	class="rounded-box w-full cursor-pointer border-2 border-dashed px-4 py-6 text-sm transition
		{over ? 'border-primary bg-primary/10 text-base-content' : 'border-base-300 text-base-content/70 hover:border-primary hover:text-base-content'}"
	onclick={() => input.click()}
	ondragover={(e) => {
		e.preventDefault();
		over = true;
	}}
	ondragleave={() => (over = false)}
	ondrop={(e) => {
		e.preventDefault();
		over = false;
		// DataTransfer 는 이벤트가 끝나면 비므로 await 전에 넘긴다
		onDrop(e.dataTransfer);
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
