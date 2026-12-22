// 탭을 주소에 적어 두기 (?tab=…): 링크를 공유하거나 새로 고쳐도 같은 탭. 첫 탭이면 주소에서 뺀다
/** 주소의 ?tab= 이 고를 수 있는 탭이면 그 탭 */
export function tabFromUrl<T extends string>(tabs: readonly T[]): T | null {
	const t = new URLSearchParams(location.search).get('tab');
	return tabs.includes(t as T) ? (t as T) : null;
}

/** 탭을 바꿀 때 주소도 (방문 기록은 늘리지 않음) */
export function writeTabUrl(tab: string, first: string): void {
	const u = new URL(location.href);
	if (tab === first) u.searchParams.delete('tab');
	else u.searchParams.set('tab', tab);
	history.replaceState(history.state, '', u);
}
