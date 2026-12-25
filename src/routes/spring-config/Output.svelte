<script lang="ts">
	// 탭 오른쪽 공통: 설정 출력(형식별)·경고·알림·의존성
	import CopyButton from '#lib/CopyButton.svelte';
	import { saveFile, hiddenNote } from '#lib/download.js';
	import type { Entry } from '#lib/config.js';
	import { render, type OutFormat, type Deps, type Finding } from '#lib/springconf.js';

	let { entries, fmt, notes = [], warnings = [], deps, id }: { entries: Entry[]; fmt: OutFormat; notes?: string[]; warnings?: Finding[]; deps?: Deps; id: string } = $props();
	const out = $derived(render(entries, fmt));
	const name = $derived(fmt === 'yaml' ? 'application.yml' : fmt === 'properties' ? 'application.properties' : fmt === 'env' ? '.env' : fmt === 'compose' ? 'compose.override.yml' : 'env.yaml');
	let depView = $state<'gradle' | 'maven'>('gradle');
	const LEVEL = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info' } as const;
</script>

<div class="flex items-center gap-2">
	<span class="font-mono text-sm font-medium">{name}</span>
	<div class="ml-auto flex gap-2"><CopyButton text={out.text} /><button class="btn btn-sm" onclick={() => saveFile(out.text, name, 'text/plain;charset=utf-8')}>다운로드</button></div>
</div>
{#if hiddenNote(name)}<p class="text-base-content/70 text-xs hidden-note">{hiddenNote(name)}</p>{/if}
<pre {id} class="output overflow-x-auto text-xs">{out.text}</pre>
{#if out.skipped.length}<div class="alert alert-warning alert-soft py-2 text-sm">환경변수로 옮기면 맵 키 이름이 바뀌어(_ → ., 대문자 → 소문자) 뺐습니다. application.yml 에 두세요: <code class="font-mono text-xs">{out.skipped.join(', ')}</code></div>{/if}
{#if fmt === 'k8s'}<div class="alert alert-info alert-soft py-2 text-sm">비밀 값은 value 대신 valueFrom.secretKeyRef 로 Secret 에서 읽으세요.</div>{/if}
{#each warnings as w (w.text)}<div class="alert {LEVEL[w.level]} alert-soft py-2 text-sm">{w.text}</div>{/each}
{#each notes as n (n)}<div class="alert alert-info alert-soft py-2 text-sm">{n}</div>{/each}
{#if deps && deps.gradle !== 'dependencies {\n\n}'}
	<div class="flex items-center gap-2">
		<span class="text-sm font-medium">의존성</span>
		<div class="join">
			<button class="btn btn-xs join-item {depView === 'gradle' ? 'btn-neutral' : ''}" onclick={() => (depView = 'gradle')}>build.gradle.kts</button>
			<button class="btn btn-xs join-item {depView === 'maven' ? 'btn-neutral' : ''}" onclick={() => (depView = 'maven')}>pom.xml</button>
		</div>
		<div class="ml-auto"><CopyButton text={depView === 'gradle' ? deps.gradle : deps.maven} /></div>
	</div>
	<pre class="output overflow-x-auto text-xs">{depView === 'gradle' ? deps.gradle : deps.maven}</pre>
	{#each deps.notes as n (n)}<p class="text-base-content/70 text-xs">{n}</p>{/each}
{/if}
