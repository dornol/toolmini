<script lang="ts">
	// 분석 도구 공통 진단 카드: 확인한 사실 / 추정 원인 / 확인해 볼 것 / 관련 도구 링크
	import { resolve } from '$app/paths';
	import CopyButton from '#lib/CopyButton.svelte';

	export type Item = {
		level: 'error' | 'warning' | 'info' | 'success';
		title: string;
		facts: string[];
		causes: string[];
		checks: { label: string; cmd: string }[];
		lines?: number[];
		link?: { slug: string; label: string };
	};
	let { findings, mk = (s: string) => s, goLine, factsLabel = '로그에서 확인됨', empty = '짚을 것이 없습니다.' }: { findings: Item[]; mk?: (s: string) => string; goLine?: (n: number) => void; factsLabel?: string; empty?: string } = $props();

	const home = resolve('/');
	const LEVEL: Record<Item['level'], string> = { error: 'alert-error', warning: 'alert-warning', info: 'alert-info', success: 'alert-success' };
	const LEVEL_LABEL: Record<Item['level'], string> = { error: '문제', warning: '주의', info: '참고', success: '정상' };
</script>

{#each findings as f, i (i)}
	<div class="rounded-box border-base-300 border">
		<div role="note" class="alert {LEVEL[f.level]} alert-soft text-sm {f.facts.length || f.causes.length || f.checks.length || f.link ? 'rounded-b-none' : ''}">
			<div class="flex w-full flex-wrap items-baseline gap-2">
				<span class="badge badge-sm">{LEVEL_LABEL[f.level]}</span>
				<strong class="break-all">{mk(f.title)}</strong>
			</div>
		</div>
		{#if f.facts.length || f.causes.length || f.checks.length || f.link}
			<div class="grid gap-3 p-3 text-sm md:grid-cols-2">
				{#if f.facts.length}
					<div class="min-w-0">
						<h3 class="mb-1 text-xs font-semibold">{factsLabel}</h3>
						<ul class="list-disc space-y-0.5 pl-5">
							{#each f.facts as x, j (j)}<li class="break-words whitespace-pre-wrap">{mk(x)}</li>{/each}
						</ul>
						{#if goLine && f.lines?.length}
							<div class="mt-1 flex flex-wrap gap-1">
								{#each [...new Set(f.lines)].slice(0, 12) as n (n)}<button class="link link-hover text-xs" onclick={() => goLine(n)}>{n}번 줄</button>{/each}
							</div>
						{/if}
					</div>
				{/if}
				{#if f.causes.length}
					<div class="min-w-0">
						<h3 class="mb-1 text-xs font-semibold">가능한 원인 <span class="text-base-content/60 font-normal">(추정, 가능성 높은 순)</span></h3>
						<ul class="list-disc space-y-0.5 pl-5">
							{#each f.causes as x, j (j)}<li class="break-words">{mk(x)}</li>{/each}
						</ul>
					</div>
				{/if}
				{#if f.checks.length || f.link}
					<div class="md:col-span-2">
						{#if f.checks.length}
							<h3 class="mb-1 text-xs font-semibold">확인해 볼 것</h3>
							<ul class="space-y-1.5">
								{#each f.checks as c, j (j)}
									<li>
										<div class="text-base-content/70 text-xs">{c.label}</div>
										<div class="flex items-start gap-2">
											<code class="bg-base-200 rounded-box min-w-0 flex-1 px-2 py-1 text-xs break-all">{mk(c.cmd)}</code>
											<CopyButton text={mk(c.cmd)} />
										</div>
									</li>
								{/each}
							</ul>
						{/if}
						{#if f.link}<a class="link link-primary mt-2 inline-block text-xs" href="{home}{f.link.slug}/">{f.link.label} →</a>{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>
{:else}
	<p class="text-base-content/70 text-sm">{empty}</p>
{/each}
