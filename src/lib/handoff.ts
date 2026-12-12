// 도구 사이에 붙여 넣은 글 넘기기. 홈 화면의 "아무거나 붙여 넣기"가 고른 도구로 이동할 때 쓴다.
// sessionStorage 에만 두고(주소·기록에 남지 않음), 받는 쪽이 읽으면 바로 지운다. 5분 넘은 것은 버린다.
import { onMount } from 'svelte';

const KEY = 'toolmini-handoff';
const TTL = 5 * 60 * 1000;

export type Handoff = { slug: string; text: string; target?: string };

/** 넘기지 못하면(용량 초과·저장소 막힘) false */
export function sendTo(slug: string, text: string, target?: string): boolean {
	try {
		sessionStorage.setItem(KEY, JSON.stringify({ slug, text, target, at: Date.now() }));
		return true;
	} catch {
		return false;
	}
}

export function takeHandoff(slug: string): Handoff | undefined {
	try {
		const raw = sessionStorage.getItem(KEY);
		if (!raw) return;
		const h = JSON.parse(raw) as Handoff & { at: number };
		if (h.slug !== slug) return;
		sessionStorage.removeItem(KEY);
		if (Date.now() - h.at > TTL || typeof h.text !== 'string') return;
		return { slug: h.slug, text: h.text, target: h.target };
	} catch {
		return;
	}
}

/** 컴포넌트 초기화 중에 부른다. 페이지의 다른 onMount(저장된 설정 읽기 등)보다 뒤에 부르면 넘겨받은 글이 이긴다 */
export function onHandoff(slug: string, apply: (h: Handoff) => void) {
	onMount(() => {
		const h = takeHandoff(slug);
		if (h) apply(h);
	});
}
