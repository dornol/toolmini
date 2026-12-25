/**
 * 알림 본문이 말하는 /server-tools 진단 탭 이름 → 탭 열쇠 (HintBox 가 링크로 바꾼다).
 * 서버 도구 페이지 안에서는 그 페이지가 setContext(TAB_GOTO) 로 준 함수로 탭만 바꾸고, 다른 페이지(/docker 등)에서는 /server-tools/?tab=<열쇠> 로 간다.
 * 겹치는 이름(「한도 탭」 ⊂ 「컨테이너 한도 탭」)이 있어 긴 것부터 찾는다
 */
export const TAB_GOTO = Symbol('server-tools-tab');

export const TAB_NAMES: [string, string][] = [
	['컨테이너 한도 탭', 'cgroup'],
	['프로세스 상세 탭', 'procstatus'],
	['서비스 상태 탭', 'svc'],
	['디스크 I/O 탭', 'iostat'],
	['커널 설정 탭', 'sysctl'],
	['TCP 통계 탭', 'tcpstat'],
	['열린 파일 탭', 'lsof'],
	['CPU·I/O 탭', 'vmstat'],
	['iostat 탭', 'iostat'],
	['프로세스 탭', 'top'],
	['메모리 탭', 'mem'],
	['디스크 탭', 'disk'],
	['소켓 탭', 'sockets'],
	['OOM 탭', 'oom'],
	['한도 탭', 'limits']
];

const KEY = new Map(TAB_NAMES);
const RE = new RegExp(
	`(${[...TAB_NAMES]
		.sort((a, b) => b[0].length - a[0].length)
		.map(([n]) => n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
		.join('|')})`
);

export type Part = string | { text: string; tab: string };

/** 본문을 글과 탭 링크로 나눈다 (탭 이름이 없으면 [본문]) */
export function splitTabLinks(body: string): Part[] {
	return body
		.split(RE)
		.map((s, i) => (i % 2 ? { text: s, tab: KEY.get(s)! } : s))
		.filter((p) => p !== '');
}
