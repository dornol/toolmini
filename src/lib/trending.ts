/**
 * 트렌딩: GitHub 검색 API 와 Hugging Face Hub API 를 브라우저에서 바로 부른다 (둘 다 CORS 허용).
 *
 * - GitHub trending(github.com/trending)은 공개 API 가 없고 CORS 도 막혀 있어 그대로는 못 가져온다.
 *   대신 「기간 안에 새로 만들어진 저장소를 별 순으로」 검색한다. 오래된 저장소가 다시 뜬 것은 빠진다.
 *   로그인 없이 검색 API 는 분당 10번이라 결과를 이 브라우저에 30분 저장해 둔다.
 * - Hugging Face 의 trendingScore 는 최근 좋아요 기준 점수로, 기간을 고르는 옵션은 없다.
 */

export type Period = 'day' | 'week' | 'month' | 'year';
export const PERIODS: { id: Period; label: string; days: number; gh?: string }[] = [
	{ id: 'day', label: '1일', days: 1, gh: 'daily' },
	{ id: 'week', label: '7일', days: 7, gh: 'weekly' },
	{ id: 'month', label: '30일', days: 30, gh: 'monthly' },
	{ id: 'year', label: '1년', days: 365 }
];

export const GH_LANGUAGES = ['Python', 'TypeScript', 'JavaScript', 'Go', 'Rust', 'Java', 'Kotlin', 'C++', 'C', 'C#', 'Swift', 'Ruby', 'PHP', 'Shell', 'Zig', 'Dart', 'Svelte', 'Vue', 'HTML', 'Jupyter Notebook'];

const DAY = 24 * 60 * 60 * 1000;

/** 기간 안에 만들어진 저장소를 별 순으로 (UTC 날짜 기준) */
export function githubSearchUrl(period: Period, language = '', now = Date.now()): string {
	const days = PERIODS.find((p) => p.id === period)!.days;
	const since = new Date(now - days * DAY).toISOString().slice(0, 10);
	const q = `created:>=${since}` + (language ? ` language:"${language}"` : '');
	return `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30`;
}

/** 같은 조건의 GitHub 공식 trending 페이지 (1년은 없다) */
export function githubTrendingPage(period: Period, language = ''): string | null {
	const gh = PERIODS.find((p) => p.id === period)?.gh;
	if (!gh) return null;
	const lang = language ? '/' + encodeURIComponent(language.toLowerCase().replace(/ /g, '-')) : '';
	return `https://github.com/trending${lang}?since=${gh}`;
}

export type Repo = { name: string; url: string; desc: string; language: string | null; stars: number; forks: number; created: string; topics: string[]; perDay: number };

type GhRepo = { full_name?: unknown; html_url?: unknown; description?: unknown; language?: unknown; stargazers_count?: unknown; forks_count?: unknown; created_at?: unknown; topics?: unknown };

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function parseGithub(json: unknown, now = Date.now()): Repo[] {
	const items = (json as { items?: unknown })?.items;
	if (!Array.isArray(items)) throw new Error('GitHub 응답 형식이 예상과 다릅니다');
	return items
		.filter((r): r is GhRepo => !!r && typeof r === 'object' && typeof (r as GhRepo).full_name === 'string')
		.map((r) => {
			const created = str(r.created_at);
			const age = Math.max(1, (now - Date.parse(created)) / DAY);
			const stars = num(r.stargazers_count);
			const url = str(r.html_url);
			return {
				name: str(r.full_name),
				url: /^https:\/\/github\.com\//.test(url) ? url : `https://github.com/${str(r.full_name)}`,
				desc: str(r.description),
				language: str(r.language) || null,
				stars,
				forks: num(r.forks_count),
				created,
				topics: Array.isArray(r.topics) ? r.topics.filter((t): t is string => typeof t === 'string').slice(0, 5) : [],
				perDay: Math.round(stars / age)
			};
		});
}

/** 검색 API 가 실패했을 때 보여 줄 말 (한도 초과면 언제 풀리는지) */
export function githubError(status: number, headers: { get(name: string): string | null }, now = Date.now()): string {
	const remaining = headers.get('x-ratelimit-remaining');
	const reset = Number(headers.get('x-ratelimit-reset'));
	if (status === 429 || (status === 403 && remaining === '0')) {
		const wait = reset ? Math.max(1, Math.ceil((reset * 1000 - now) / 1000)) : 60;
		return `GitHub 검색 한도(로그인 없이 분당 10번)를 넘었습니다. ${wait}초 뒤에 다시 해 보세요.`;
	}
	return `GitHub 응답 ${status}`;
}

// ── Hugging Face ──

export type HfKind = 'models' | 'datasets' | 'spaces';
export type HfSort = 'trendingScore' | 'likes' | 'downloads';
export const HF_KINDS: { id: HfKind; label: string }[] = [
	{ id: 'models', label: '모델' },
	{ id: 'datasets', label: '데이터셋' },
	{ id: 'spaces', label: 'Spaces' }
];
export const HF_SORTS: { id: HfSort; label: string }[] = [
	{ id: 'trendingScore', label: '트렌딩' },
	{ id: 'likes', label: '좋아요' },
	{ id: 'downloads', label: '다운로드 (30일)' }
];
/** 주제: 모델은 pipeline_tag, 데이터셋은 task_categories 로 거른다 */
export const HF_TASKS: [string, string][] = [
	['text-generation', '텍스트 생성 (LLM)'],
	['image-text-to-text', '이미지+텍스트 → 텍스트 (VLM)'],
	['any-to-any', '멀티모달 (any-to-any)'],
	['text-to-image', '텍스트 → 이미지'],
	['image-to-image', '이미지 → 이미지'],
	['text-to-video', '텍스트 → 영상'],
	['image-to-video', '이미지 → 영상'],
	['text-to-speech', '음성 합성 (TTS)'],
	['automatic-speech-recognition', '음성 인식 (ASR)'],
	['feature-extraction', '임베딩 (feature extraction)'],
	['sentence-similarity', '문장 유사도'],
	['text-classification', '텍스트 분류'],
	['token-classification', '개체명 인식 (NER)'],
	['translation', '번역'],
	['summarization', '요약'],
	['question-answering', '질의응답'],
	['image-classification', '이미지 분류'],
	['object-detection', '객체 탐지'],
	['image-segmentation', '이미지 분할'],
	['depth-estimation', '깊이 추정'],
	['robotics', '로보틱스']
];

/** 다운로드 수가 없는 종류(Spaces)는 다운로드 정렬을 못 한다 */
export const hfSortable = (kind: HfKind, sort: HfSort) => !(kind === 'spaces' && sort === 'downloads');
/** Spaces 는 주제로 거를 수 없다 */
export const hfTaskFilter = (kind: HfKind) => kind !== 'spaces';

export function hfUrl(kind: HfKind, sort: HfSort, task = ''): string {
	const s = hfSortable(kind, sort) ? sort : 'trendingScore';
	let url = `https://huggingface.co/api/${kind}?sort=${s}&direction=-1&limit=30`;
	if (task && kind === 'models') url += `&pipeline_tag=${encodeURIComponent(task)}`;
	if (task && kind === 'datasets') url += `&filter=${encodeURIComponent('task_categories:' + task)}`;
	return url;
}

export type HfItem = { id: string; url: string; likes: number; downloads: number | null; trending: number | null; task: string | null; sdk: string | null; created: string; desc: string };

type HfRaw = { id?: unknown; likes?: unknown; downloads?: unknown; trendingScore?: unknown; pipeline_tag?: unknown; sdk?: unknown; createdAt?: unknown; description?: unknown };

const HF_BASE: Record<HfKind, string> = { models: 'https://huggingface.co/', datasets: 'https://huggingface.co/datasets/', spaces: 'https://huggingface.co/spaces/' };

/** 데이터셋 설명은 README 앞부분이라 공백·줄바꿈이 많다: 한 줄로 줄이고 자른다 */
export function shortDesc(s: string, max = 180): string {
	const t = s.replace(/\s+/g, ' ').trim();
	return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

export function parseHf(kind: HfKind, json: unknown): HfItem[] {
	if (!Array.isArray(json)) throw new Error('Hugging Face 응답 형식이 예상과 다릅니다');
	return json
		.filter((r): r is HfRaw => !!r && typeof r === 'object' && typeof (r as HfRaw).id === 'string' && /^[\w.-]+\/[\w.-]+$/.test((r as HfRaw).id as string))
		.map((r) => ({
			id: r.id as string,
			url: HF_BASE[kind] + (r.id as string),
			likes: num(r.likes),
			downloads: typeof r.downloads === 'number' ? r.downloads : null,
			trending: typeof r.trendingScore === 'number' ? r.trendingScore : null,
			task: str(r.pipeline_tag) || null,
			sdk: str(r.sdk) || null,
			created: str(r.createdAt),
			desc: shortDesc(str(r.description))
		}));
}

// ── 저장 (이 브라우저의 localStorage, 30분) ──

const CACHE_KEY = 'trending-cache';
export const CACHE_TTL = 30 * 60 * 1000;
const CACHE_MAX = 30;

type Entry = { at: number; data: unknown };

function readCache(): Record<string, Entry> {
	try {
		const v = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
		return v && typeof v === 'object' ? v : {};
	} catch {
		return {};
	}
}

/** 같은 주소는 30분 동안 저장해 둔 결과를 쓴다. 오래된 것부터 지워 30개까지만 */
export async function cachedFetch<T>(url: string, parse: (json: unknown) => T, onError: (res: Response) => string, fresh = false): Promise<{ data: T; at: number }> {
	const all = readCache();
	const hit = all[url];
	if (!fresh && hit && Date.now() - hit.at < CACHE_TTL) return { data: hit.data as T, at: hit.at };
	const res = await fetch(url, { headers: { accept: 'application/json' } });
	if (!res.ok) throw new Error(onError(res));
	const data = parse(await res.json());
	const at = Date.now();
	all[url] = { at, data };
	const keep = Object.entries(all)
		.sort((a, b) => b[1].at - a[1].at)
		.slice(0, CACHE_MAX);
	try {
		localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(keep)));
	} catch {
		/* 저장 못 해도 결과는 보여 준다 */
	}
	return { data, at };
}

/** 1234 → 1.2천, 56789 → 5.7만 */
export function compact(n: number): string {
	if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, '') + '억';
	if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, '') + '만';
	if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + '천';
	return String(n);
}
