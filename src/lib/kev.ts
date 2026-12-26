// 실제 공격 취약점 목록: CISA KEV (Known Exploited Vulnerabilities) 를 GitHub 미러에서 받아 최근 추가 순으로.
// 「내 제품」(이름, 버전은 있어도 되고 없어도 됨)을 이 브라우저에 저장해 두고 이름이 맞는 항목을 강조한다. 버전이 있으면 /vuln 의 검사로 그 버전에 걸리는 KEV 를 따로 본다
import { KEV_URL, PRODUCTS, parseLine, type Fetch } from './vuln';

export type KevItem = {
	cve: string;
	vendor: string;
	product: string;
	name: string;
	added: string;
	description: string;
	action: string;
	due?: string;
	ransomware: boolean;
	notes: string;
	cwes: string[];
};
export type KevCatalog = { version: string; released: string; items: KevItem[] };

type Raw = {
	cveID: string;
	vendorProject?: string;
	product?: string;
	vulnerabilityName?: string;
	dateAdded: string;
	shortDescription?: string;
	requiredAction?: string;
	dueDate?: string;
	knownRansomwareCampaignUse?: string;
	notes?: string;
	cwes?: string[];
};

/** 최근 추가된 것부터 (같은 날이면 CVE 번호 큰 것부터) */
export function parseCatalog(json: unknown): KevCatalog {
	const j = json as { catalogVersion?: string; dateReleased?: string; vulnerabilities?: Raw[] };
	if (!Array.isArray(j?.vulnerabilities)) throw new Error('KEV 형식이 바뀌었습니다');
	const items = j.vulnerabilities
		.filter((v) => v && typeof v.cveID === 'string' && typeof v.dateAdded === 'string')
		.map((v) => ({
			cve: v.cveID,
			vendor: v.vendorProject ?? '',
			product: v.product ?? '',
			name: v.vulnerabilityName ?? '',
			added: v.dateAdded,
			description: v.shortDescription ?? '',
			action: v.requiredAction ?? '',
			due: v.dueDate || undefined,
			ransomware: v.knownRansomwareCampaignUse === 'Known',
			notes: v.notes ?? '',
			cwes: Array.isArray(v.cwes) ? v.cwes : []
		}));
	const num = (c: string) => {
		const m = /^CVE-(\d+)-(\d+)$/.exec(c);
		return m ? +m[1] * 1e7 + +m[2] : 0;
	};
	items.sort((a, b) => b.added.localeCompare(a.added) || num(b.cve) - num(a.cve));
	return { version: j.catalogVersion ?? '', released: (j.dateReleased ?? '').slice(0, 10), items };
}

export async function fetchCatalog(f: Fetch): Promise<KevCatalog> {
	let r: Response;
	try {
		r = await f(KEV_URL);
	} catch {
		// 브라우저마다 문구가 다르다(Failed to fetch·NetworkError …): 같은 안내로
		throw new Error('CISA KEV 목록(raw.githubusercontent.com)에 연결하지 못했습니다. 인터넷 연결이나 회사 방화벽·확장 프로그램의 차단을 확인하세요');
	}
	if (!r.ok) throw new Error(`CISA KEV 응답 ${r.status}`);
	return parseCatalog(await r.json());
}

// ── 내 제품 ──

export type Watch = {
	/** 적은 줄 그대로 */
	raw: string;
	/** 이름이 맞는지 볼 낱말 (소문자, 글자·숫자만) */
	terms: string[];
	/** 버전까지 적었으면 /vuln 으로 검사할 수 있다 */
	version?: string;
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9가-힣]+/g, '');

/** 정규화한 이름·label → 제품 (PRODUCTS 순서로 먼저 나온 것). 줄마다 PRODUCTS 를 다 훑으면 수만 줄에서 느려 한 번만 만든다 */
let byName: Map<string, (typeof PRODUCTS)[number]> | undefined;
function productByName() {
	if (!byName) {
		byName = new Map();
		for (const x of PRODUCTS) for (const n of [...x.names, x.label]) if (!byName.has(norm(n))) byName.set(norm(n), x);
	}
	return byName;
}

/**
 * 한 줄에 하나: "tomcat 9.0.80"·"Fortinet"·"Microsoft Exchange"·"톰캣". 알아듣는 제품(PRODUCTS)이면 그 영문 이름들로도 맞춘다.
 * 세 글자보다 짧은 낱말은 아무 데나 맞으므로 쓰지 않는다
 */
export function parseWatch(text: string): Watch[] {
	const out: Watch[] = [];
	for (const line of text.split(/\r?\n/)) {
		const raw = line.trim();
		if (!raw || raw.startsWith('#')) continue;
		const m = /^(.*?)(?:\s*(?:버전)?\s*[:=]?\s+v?(\d+(?:\.\d+)+[\w.+-]*))?$/.exec(raw)!;
		const name = m[1].trim();
		const terms = new Set<string>();
		const t = norm(name);
		if (t.length >= 3) terms.add(t);
		const p = productByName().get(t);
		if (p) for (const n of [p.label, ...p.names]) if (/^[\x20-\x7e]+$/.test(n) && norm(n).length >= 3 && !/[:-]/.test(n)) terms.add(norm(n));
		if (terms.size) out.push({ raw, terms: [...terms], version: m[2] });
	}
	return out;
}

/** 그 항목의 업체·제품에 맞는 내 제품들 */
// 항목마다 정규화한 업체·제품 (목록 걸러내기·「내 제품」 수 세기에서 같은 항목을 여러 번 본다)
const normed = new WeakMap<KevItem, { hay: string; vendor: string; prod: string }>();
export function matches(item: KevItem, watch: Watch[]): Watch[] {
	let n = normed.get(item);
	if (!n) normed.set(item, (n = { hay: norm(`${item.vendor} ${item.product}`), vendor: norm(item.vendor), prod: norm(item.product) }));
	const { hay, vendor, prod } = n;
	// 내 낱말이 업체·제품 안에 있거나("fortinet" ⊂ fortinetfortios), 업체와 제품이 모두 내 낱말 안에 있을 때("microsoftexchangeserver2019" ⊃ microsoft·exchangeserver)
	const inside = (t: string) => prod.length >= 4 && vendor.length >= 3 && prod !== vendor && t.includes(prod) && t.includes(vendor);
	return watch.filter((w) => w.terms.some((t) => hay.includes(t) || inside(t)));
}

/** 버전까지 적은 줄 중 /vuln 이 알아듣는 것 (검사로 넘길 줄) */
export function versionLines(watch: Watch[]): string[] {
	return watch
		.filter(
			(w) =>
				w.version &&
				(() => {
					const r = parseLine(w.raw);
					return !!r && !('error' in r) && !('id' in r);
				})()
		)
		.map((w) => w.raw);
}

// ── 내 제품 목록 파일: 다른 브라우저·PC 로 옮기기 ──

/** 파일로 저장할 글: 맨 위에 무엇인지 적은 # 줄 (읽을 때 건너뛴다) */
export function watchFile(text: string, date: string): string {
	return `# toolmini 실제 공격 취약점(KEV) 내 제품 목록 · ${date}\n${text.replace(/\r\n?/g, '\n').trim()}\n`;
}

/** 파일에서 불러온 줄을 지금 목록 뒤에 붙인다. 같은 줄(대소문자·앞뒤 공백 무시)은 한 번, # 줄·빈 줄은 건너뜀 */
export function mergeWatch(cur: string, incoming: string): { text: string; added: number; dup: number } {
	const have = new Set(cur.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean));
	const add: string[] = [];
	let dup = 0;
	for (const line of incoming.replace(/^\uFEFF/, '').split(/\r?\n/)) {
		const t = line.trim();
		if (!t || t.startsWith('#')) continue;
		if (have.has(t.toLowerCase())) dup++;
		else {
			have.add(t.toLowerCase());
			add.push(t);
		}
	}
	const base = cur.trimEnd();
	return { text: add.length ? (base ? `${base}\n` : '') + add.join('\n') : cur, added: add.length, dup };
}

// ── 이 브라우저에 저장: 내 제품, 이미 본 항목 ──

const WATCH_KEY = 'kev-watch';
const SEEN_KEY = 'kev-seen';

export function loadWatch(): string {
	try {
		return localStorage.getItem(WATCH_KEY) ?? '';
	} catch {
		return '';
	}
}
export function saveWatch(text: string) {
	try {
		if (text.trim()) localStorage.setItem(WATCH_KEY, text);
		else localStorage.removeItem(WATCH_KEY);
	} catch {
		/* 저장소 없음 */
	}
}

/** 지난번 「확인함」 때의 CVE 들. 처음이면 null (그때는 새 것 없음으로) */
export function loadSeen(): Set<string> | null {
	try {
		const s = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null') as { ids?: string[] } | null;
		return s && Array.isArray(s.ids) ? new Set(s.ids) : null;
	} catch {
		return null;
	}
}
export function saveSeen(items: KevItem[]) {
	try {
		localStorage.setItem(SEEN_KEY, JSON.stringify({ at: new Date().toISOString().slice(0, 10), ids: items.map((x) => x.cve) }));
	} catch {
		/* 용량 초과 */
	}
}

export const PERIODS = [
	{ days: 7, label: '7일' },
	{ days: 30, label: '30일' },
	{ days: 90, label: '90일' },
	{ days: 365, label: '1년' },
	{ days: 0, label: '전체' }
] as const;

export type Filter = { days: number; query: string; mine: boolean; ransomware: boolean; fresh: boolean };

/** 기간(추가일 기준, now 의 날짜에서 거꾸로)·검색(업체·제품·이름·CVE·설명)·내 제품·랜섬웨어·새 것 */
export function filterItems(items: KevItem[], f: Filter, watch: Watch[], seen: Set<string> | null, now = Date.now()): KevItem[] {
	const from = f.days ? new Date(now - f.days * 86400000).toISOString().slice(0, 10) : '';
	const q = f.query.trim().toLowerCase();
	return items.filter(
		(x) =>
			(!from || x.added > from) &&
			(!q || `${x.cve} ${x.vendor} ${x.product} ${x.name} ${x.description}`.toLowerCase().includes(q)) &&
			(!f.mine || matches(x, watch).length > 0) &&
			(!f.ransomware || x.ransomware) &&
			(!f.fresh || (seen != null && !seen.has(x.cve)))
	);
}

export function itemsText(items: KevItem[]): string {
	return items.map((x) => `- ${x.added} ${x.cve} [${x.vendor} ${x.product}]${x.ransomware ? ' (랜섬웨어)' : ''} ${x.name}${x.due ? ` — 조치 기한 ${x.due}` : ''}`).join('\n') + '\n';
}

export const WATCH_SAMPLE = ['tomcat 9.0.80', 'Fortinet', 'Ivanti', 'Microsoft Exchange', 'Citrix NetScaler'].join('\n');
