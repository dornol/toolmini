<script lang="ts">
	import { onMount } from 'svelte';

	const THEMES: [string, string][] = [
		['system', '시스템 설정'],
		['light', 'Light'],
		['dark', 'Dark'],
		['cupcake', 'Cupcake'],
		['nord', 'Nord'],
		['corporate', 'Corporate'],
		['dracula', 'Dracula'],
		['night', 'Night'],
		['business', 'Business']
	];

	let theme = $state('system');

	onMount(() => {
		theme = localStorage.getItem('theme') ?? 'system';
	});

	function apply() {
		if (theme === 'system') {
			delete document.documentElement.dataset.theme;
			localStorage.removeItem('theme');
		} else {
			document.documentElement.dataset.theme = theme;
			localStorage.setItem('theme', theme);
		}
	}
</script>

<select class="select select-sm w-full" bind:value={theme} onchange={apply} aria-label="테마">
	{#each THEMES as [value, label] (value)}
		<option {value}>🎨 {label}</option>
	{/each}
</select>
