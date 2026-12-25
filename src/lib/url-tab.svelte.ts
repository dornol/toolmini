import { onMount } from 'svelte';
import { tabFromUrl, writeTabUrl } from './tab-url.js';

/**
 * 탭을 주소(?tab=…)와 맞춘다. 컴포넌트를 처음 만들 때 부른다:
 * 주소에 고를 수 있는 탭이 있으면 그 탭으로 열고, 그 뒤 탭이 바뀌면(누름·다른 도구에서 넘겨받음) 주소에 적는다 (처음 탭이면 뺀다)
 */
export function urlTab<T extends string>(tabs: readonly T[], get: () => T, set: (t: T) => void): void {
	const first = get();
	let ready = false;
	$effect(() => {
		const t = get();
		if (ready) writeTabUrl(t, first);
	});
	onMount(() => {
		const t = tabFromUrl(tabs);
		if (t) set(t);
		ready = true;
	});
}
