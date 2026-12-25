<script lang="ts">
	import type { KV, FormField } from '#lib/reqbook.js';
	import X from '@lucide/svelte/icons/x';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';

	let {
		rows = $bindable(),
		label,
		keyPh = '이름',
		valuePh = '값',
		files = false,
		secrets = false,
		known
	}: {
		rows: (KV | FormField)[];
		label: string;
		keyPh?: string;
		valuePh?: string;
		/** form-data: 값을 파일 경로로 */
		files?: boolean;
		/** 환경·모음 변수: 비밀 값 표시 */
		secrets?: boolean;
		/** 값이 정의된 변수 이름 — {{x}} 가 없으면 표시 */
		known?: Set<string>;
	} = $props();

	let bulk = $state(false);
	let bulkText = $state('');
	let reveal = $state<Record<number, boolean>>({});

	function openBulk() {
		bulkText = rows.map((r) => `${r.on ? '' : '// '}${r.key}${files && (r as FormField).file ? ' @' : ''}: ${r.value}`).join('\n');
		bulk = true;
	}
	function applyBulk() {
		const out: (KV | FormField)[] = [];
		for (const l of bulkText.split('\n')) {
			if (!l.trim()) continue;
			const off = /^\s*\/\/\s?/.test(l);
			const s = l.replace(/^\s*\/\/\s?/, '');
			const i = s.indexOf(':');
			let key = (i < 0 ? s : s.slice(0, i)).trim();
			const value = i < 0 ? '' : s.slice(i + 1).replace(/^ /, '');
			const file = files && / @$/.test(key);
			if (file) key = key.replace(/ @$/, '');
			const prev = rows.find((r) => r.key === key);
			out.push({ key, value, on: !off, ...(prev?.desc ? { desc: prev.desc } : {}), ...(prev?.secret ? { secret: true } : {}), ...(file ? { file: true } : {}) });
		}
		rows = out;
		bulk = false;
	}
	const missingVars = (s: string) => (known ? [...s.matchAll(/\{\{\s*([^{}\s]+?)\s*\}\}/g)].map((m) => m[1]).filter((v) => !known.has(v) && !v.startsWith('$')) : []);
</script>

<div class="flex flex-col gap-1">
	<div class="flex items-center gap-2">
		<span class="text-base-content/70 text-xs">{label}</span>
		<button class="btn btn-ghost btn-xs ml-auto" onclick={() => (bulk ? applyBulk() : openBulk())}>{bulk ? '표로 돌아가기' : '일괄 편집'}</button>
	</div>
	{#if bulk}
		<textarea class="textarea h-40 w-full font-mono text-xs" bind:value={bulkText} spellcheck="false" aria-label="{label} 일괄 편집" placeholder={'이름: 값\n// 꺼 둔 줄은 앞에 //'}></textarea>
		<p class="text-base-content/60 text-xs">한 줄에 <code>이름: 값</code>. 앞에 <code>//</code> 를 붙이면 꺼 둡니다.{files ? ' 파일은 이름 뒤에 " @".' : ''} 브라우저 개발자 도구에서 복사한 헤더를 그대로 붙여 넣어도 됩니다.</p>
	{:else}
		<div class="flex flex-col gap-1">
			{#each rows as r, i (i)}
				{const miss = $derived(missingVars(r.key + ' ' + r.value))}
				<div class="flex items-center gap-1">
					<input type="checkbox" class="checkbox checkbox-xs" bind:checked={r.on} aria-label="{r.key || '빈 줄'} 사용" />
					<input class="input input-xs min-w-0 flex-[2] font-mono {r.on ? '' : 'opacity-70'}" bind:value={r.key} placeholder={keyPh} aria-label="{label} {i + 1} 이름" spellcheck="false" />
					<input
						class="input input-xs min-w-0 flex-[3] font-mono {r.on ? '' : 'opacity-70'} {miss.length ? 'input-warning' : ''}"
						type={secrets && r.secret && !reveal[i] ? 'password' : 'text'}
						bind:value={r.value}
						placeholder={files && (r as FormField).file ? '파일 경로' : valuePh}
						aria-label="{label} {i + 1} 값"
						title={miss.length ? `값이 없는 변수: ${miss.join(', ')}` : ''}
						spellcheck="false"
						autocomplete="off"
					/>
					{#if files}
						<label class="flex shrink-0 cursor-pointer items-center gap-1 text-xs" title="값을 파일 경로로 (curl -F name=@경로)">
							<input type="checkbox" class="checkbox checkbox-xs" checked={!!(r as FormField).file} onchange={(e) => ((r as FormField).file = e.currentTarget.checked || undefined)} />파일
						</label>
					{/if}
					{#if secrets}
						<label class="flex shrink-0 cursor-pointer items-center gap-1 text-xs" title="비밀 값: 화면에서 가리고, 내보낼 때 기본으로 뺌">
							<input type="checkbox" class="checkbox checkbox-xs" checked={!!r.secret} onchange={(e) => (r.secret = e.currentTarget.checked || undefined)} />비밀
						</label>
						{#if r.secret}
							<button class="btn btn-ghost btn-xs btn-square" onclick={() => (reveal[i] = !reveal[i])} aria-label={reveal[i] ? '값 가리기' : '값 보기'}>{#if reveal[i]}<EyeOff size={12} />{:else}<Eye size={12} />{/if}</button>
						{/if}
					{/if}
					<button class="btn btn-ghost btn-xs btn-square" onclick={() => rows.splice(i, 1)} aria-label="{r.key || '빈 줄'} 지우기"><X size={12} /></button>
				</div>
			{/each}
			<div>
				<button class="btn btn-ghost btn-xs border-base-300" onclick={() => rows.push({ key: '', value: '', on: true })}>+ 추가</button>
			</div>
		</div>
	{/if}
</div>
