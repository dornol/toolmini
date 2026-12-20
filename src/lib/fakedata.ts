/**
 * 테스트 데이터 만들기: 컬럼 정의(직접 또는 CREATE TABLE 에서)로 가짜 행을 만들고 JSON·CSV·SQL INSERT 로 낸다.
 *
 * - 시드가 같으면 같은 데이터가 나온다 (sfc32 PRNG)
 * - 실제 사람·회사와 겹치지 않게: 이메일은 example.com 등 예약 도메인(RFC 2606), 휴대폰은 가운데 자리를 0 으로 시작
 *   (가입자 번호 체계에서 쓰지 않는 형태), 이름·회사명은 음절 조합. 사업자등록번호는 체크섬만 맞춘 무작위 값
 */
import { uuidString, ulidFromBytes } from './ids.js';

// ── 난수 ──

export type Rng = () => number;

/** 문자열 시드 → 128비트 (cyrb128) → sfc32 */
export function makeRng(seed: string): Rng {
	let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
	for (let i = 0; i < seed.length; i++) {
		const k = seed.charCodeAt(i);
		h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
		h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
		h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
		h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
	}
	h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
	h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
	h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
	h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
	let a = (h1 ^ h2 ^ h3 ^ h4) >>> 0, b = (h2 ^ h1) >>> 0, c = (h3 ^ h1) >>> 0, d = (h4 ^ h1) >>> 0;
	return () => {
		a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
		let t = (a + b) | 0;
		a = b ^ (b >>> 9);
		b = (c + (c << 3)) | 0;
		c = (c << 21) | (c >>> 11);
		d = (d + 1) | 0;
		t = (t + d) | 0;
		c = (c + t) | 0;
		return (t >>> 0) / 4294967296;
	};
}

const int = (r: Rng, min: number, max: number) => Math.floor(r() * (max - min + 1)) + min;
const pick = <T>(r: Rng, arr: readonly T[]): T => arr[Math.floor(r() * arr.length)];
function weighted<T>(r: Rng, items: readonly (readonly [T, number])[]): T {
	const total = items.reduce((s, [, w]) => s + w, 0);
	let x = r() * total;
	for (const [v, w] of items) if ((x -= w) < 0) return v;
	return items[items.length - 1][0];
}
const bytes = (r: Rng, n: number) => Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

// ── 재료 ──

/** 성씨 (통계청 2015 인구 비율에 가깝게) */
const SURNAMES: [string, number][] = [['김', 21.5], ['이', 14.7], ['박', 8.4], ['최', 4.7], ['정', 4.3], ['강', 2.3], ['조', 2.1], ['윤', 2.1], ['장', 2.0], ['임', 1.7], ['한', 1.5], ['오', 1.5], ['서', 1.5], ['신', 1.5], ['권', 1.4], ['황', 1.4], ['안', 1.4], ['송', 1.3], ['전', 1.1], ['홍', 1.1], ['유', 1.1], ['고', 0.9], ['문', 0.9], ['양', 0.9], ['손', 0.9], ['배', 0.8], ['백', 0.7], ['허', 0.6], ['남', 0.5], ['심', 0.5], ['노', 0.4], ['하', 0.4], ['곽', 0.4], ['성', 0.4], ['차', 0.4], ['주', 0.4], ['우', 0.4], ['구', 0.4], ['민', 0.3], ['류', 0.3], ['나', 0.3], ['진', 0.3], ['지', 0.3], ['엄', 0.3], ['채', 0.3], ['원', 0.3], ['천', 0.2], ['방', 0.2], ['공', 0.2], ['현', 0.2]];
const GIVEN_M1 = '민준서도예시주하지현우건은유승태정동재성영진상경시윤';
const GIVEN_M2 = '준우호윤원혁민현진훈빈성수석재희찬율후환';
const GIVEN_F1 = '서지하수민유채예윤소다은나가주세연혜미아';
const GIVEN_F2 = '연윤은아원진현희빈린서영경주나민율슬정';
const EN_FIRST = ['James', 'Olivia', 'Liam', 'Emma', 'Noah', 'Ava', 'Ethan', 'Mia', 'Lucas', 'Sophia', 'Mason', 'Isabella', 'Logan', 'Amelia', 'Leo', 'Harper', 'Owen', 'Ella', 'Daniel', 'Grace'];
const EN_LAST = ['Smith', 'Johnson', 'Brown', 'Taylor', 'Miller', 'Davis', 'Wilson', 'Moore', 'Clark', 'Lewis', 'Walker', 'Hall', 'Young', 'King', 'Wright', 'Scott', 'Green', 'Baker', 'Adams', 'Nelson'];
const ROMAN = ['min', 'jun', 'seo', 'ji', 'ha', 'yun', 'woo', 'hyun', 'jin', 'su', 'eun', 'young', 'ho', 'jae', 'sung', 'hee', 'kyung', 'dong', 'tae', 'na', 'ye', 'won', 'bin', 'chan'];
const ROMAN_SUR = ['kim', 'lee', 'park', 'choi', 'jung', 'kang', 'cho', 'yoon', 'jang', 'lim', 'han', 'oh', 'shin', 'kwon', 'hwang', 'song'];
const EMAIL_DOMAINS = ['example.com', 'example.net', 'example.org'];

const SIDO: [string, string[]][] = [
	['서울특별시', ['강남구', '서초구', '송파구', '마포구', '종로구', '중구', '영등포구', '용산구', '성동구', '관악구', '노원구', '강서구']],
	['부산광역시', ['해운대구', '수영구', '부산진구', '동래구', '남구', '사하구']],
	['대구광역시', ['수성구', '중구', '달서구', '북구']],
	['인천광역시', ['연수구', '남동구', '부평구', '서구']],
	['광주광역시', ['서구', '북구', '광산구']],
	['대전광역시', ['유성구', '서구', '중구']],
	['울산광역시', ['남구', '중구', '울주군']],
	['세종특별자치시', ['']],
	['경기도', ['성남시 분당구', '수원시 영통구', '용인시 수지구', '고양시 일산동구', '화성시', '부천시', '안양시 동안구', '파주시']],
	['강원특별자치도', ['춘천시', '원주시', '강릉시']],
	['충청북도', ['청주시 흥덕구', '충주시']],
	['충청남도', ['천안시 서북구', '아산시']],
	['전북특별자치도', ['전주시 완산구', '군산시']],
	['전라남도', ['여수시', '순천시', '목포시']],
	['경상북도', ['포항시 남구', '구미시', '경주시']],
	['경상남도', ['창원시 성산구', '김해시', '진주시']],
	['제주특별자치도', ['제주시', '서귀포시']]
];
const ROADS = ['중앙로', '시청로', '번영로', '대학로', '공원로', '역전로', '문화로', '희망로', '푸른로', '새마을로', '산업로', '평화로', '은행나무길', '햇살로', '강변로', '테헤란로', '세종대로', '해맞이로'];
const CO_PREFIX = ['한빛', '새솔', '미래', '누리', '다온', '가람', '온새', '해솔', '푸름', '하늘', '바른', '나래', '소담', '이음', '라온'];
const CO_SUFFIX = ['테크', '소프트', '시스템즈', '네트웍스', '물산', '푸드', '랩스', '솔루션', '디자인', '로지스', '에너지', '바이오'];
const DEPTS = ['개발팀', '기획팀', '디자인팀', '영업팀', '마케팅팀', '인사팀', '재무팀', '운영팀', '고객지원팀', '품질관리팀', '데이터팀', '보안팀'];
const POSITIONS: [string, number][] = [['사원', 30], ['주임', 15], ['대리', 20], ['과장', 15], ['차장', 8], ['부장', 6], ['이사', 3], ['상무', 2], ['대표', 1]];
const NOUNS = ['고객', '주문', '배송', '상품', '회원', '결제', '서비스', '시스템', '데이터', '일정', '회의', '보고서', '화면', '기능', '요청', '문의', '이벤트', '쿠폰', '리뷰', '공지'];
const VERBS = ['확인했습니다', '처리했습니다', '등록했습니다', '수정했습니다', '검토 중입니다', '완료했습니다', '요청드립니다', '변경되었습니다', '접수되었습니다', '안내드립니다'];
const PASSIVE = ['처리되었습니다', '등록되었습니다', '변경되었습니다', '접수되었습니다', '완료되었습니다', '취소되었습니다', '예정되어 있습니다'];
const ADVS = ['빠르게', '오늘', '다시', '정상적으로', '곧', '모두', '먼저', '추가로', '자세히', '함께'];
const ADJS = ['새로운', '중요한', '간단한', '긴급한', '정기', '추가', '기존', '전체', '개별', '최근'];
const PRODUCT_ADJ = ['프리미엄', '무선', '휴대용', '대용량', '친환경', '초경량', '스마트', '클래식', '미니', '접이식', '방수', '고급'];
const PRODUCT_NOUN = ['텀블러', '키보드', '백팩', '노트', '머그컵', '이어폰', '마우스', '보조배터리', '우산', '물병', '스피커', '조명', '의자', '책상', '파우치'];
const CATEGORIES = ['전자기기', '생활용품', '도서', '식품', '패션', '스포츠', '뷰티', '가구', '문구', '여행'];
const COLORS = ['빨강', '주황', '노랑', '초록', '파랑', '남색', '보라', '검정', '흰색', '회색', '베이지', '민트'];
const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat'.split(' ');

/** 받침이 있으면 a, 없으면 b (을/를, 이/가) */
function josa(word: string, a: string, b: string): string {
	const c = word.charCodeAt(word.length - 1);
	if (c < 0xac00 || c > 0xd7a3) return b;
	return (c - 0xac00) % 28 ? a : b;
}

function sentenceKo(r: Rng): string {
	const n = pick(r, NOUNS);
	switch (int(r, 0, 2)) {
		case 0:
			return `${pick(r, ADJS)} ${n}${josa(n, '을', '를')} ${pick(r, ADVS)} ${pick(r, VERBS)}.`;
		case 1: {
			const m = pick(r, NOUNS);
			return `${n} ${m}${josa(m, '이', '가')} ${pick(r, PASSIVE)}.`;
		}
		default: {
			const m = pick(r, NOUNS);
			return `${n} 관련 ${m}${josa(m, '은', '는')} ${pick(r, ADVS)} ${pick(r, VERBS)}.`;
		}
	}
}

/** 사업자등록번호 체크섬 (마지막 자리) */
export function bizCheckDigit(d: number[]): number {
	const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
	let s = 0;
	for (let i = 0; i < 9; i++) s += d[i] * w[i];
	s += Math.floor((d[8] * 5) / 10);
	return (10 - (s % 10)) % 10;
}

// ── 생성기 ──

/** SQL·JSON 에서 값을 어떻게 쓸지 */
export type Kind = 'int' | 'decimal' | 'text' | 'bool' | 'date' | 'datetime' | 'time';
export type Value = string | number | boolean | null;

export type ParamDef = { key: string; label: string; type: 'number' | 'text' | 'date' | 'select'; default: string; options?: [string, string][] };
export type GenDef = {
	id: string;
	label: string;
	group: string;
	kind: Kind;
	params?: ParamDef[];
	/** p: 문자열 파라미터, i: 행 번호(0부터) */
	gen: (r: Rng, p: Record<string, string>, i: number) => Value;
};

const num = (p: Record<string, string>, k: string, d: number) => {
	const v = Number(p[k]);
	return Number.isFinite(v) && p[k]?.trim() !== '' ? v : d;
};
/** YYYY-MM-DD[ HH:MM[:SS]] → UTC ms (벽시계 시각으로 다룬다) */
function parseDay(s: string | undefined, d: string): number {
	const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?/.exec((s ?? '').trim() || d) ?? /^(\d{4})-(\d\d)-(\d\d)/.exec(d)!;
	return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}
export const fmtDate = (ms: number) => {
	const d = new Date(ms);
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
export const fmtDateTime = (ms: number) => {
	const d = new Date(ms);
	return `${fmtDate(ms)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};
const DAY = 86400000;

function choices(spec: string): [string, number][] {
	return spec
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => {
			const m = /^(.*?):(\d+(?:\.\d+)?)$/.exec(s);
			return m ? [m[1], Number(m[2])] : [s, 1];
		});
}

function koName(r: Rng, female?: boolean): [string, string] {
	const f = female ?? r() < 0.5;
	const g = f ? pick(r, [...GIVEN_F1]) + pick(r, [...GIVEN_F2]) : pick(r, [...GIVEN_M1]) + pick(r, [...GIVEN_M2]);
	return [weighted(r, SURNAMES), g];
}

const dtFormat: ParamDef = { key: 'format', label: '형식', type: 'select', default: 'sql', options: [['sql', '2026-12-10 09:30:00'], ['iso', '2026-12-10T09:30:00'], ['isoz', '2026-12-10T09:30:00Z'], ['epoch', '밀리초 (epoch)']] };

export const GENERATORS: GenDef[] = [
	// ID
	{ id: 'seq', label: '순번', group: 'ID', kind: 'int', params: [{ key: 'start', label: '시작', type: 'number', default: '1' }, { key: 'step', label: '간격', type: 'number', default: '1' }], gen: (_r, p, i) => num(p, 'start', 1) + i * num(p, 'step', 1) },
	{ id: 'uuid4', label: 'UUID v4', group: 'ID', kind: 'text', gen: (r) => { const b = bytes(r, 16); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80; return uuidString(b); } },
	{ id: 'uuid7', label: 'UUID v7 (시간순)', group: 'ID', kind: 'text', gen: (r, _p, i) => { const b = bytes(r, 16); const ms = Date.UTC(2026, 0, 1) + i * 1000; for (let k = 0; k < 6; k++) b[k] = Math.floor(ms / 2 ** (8 * (5 - k))) & 0xff; b[6] = (b[6] & 0x0f) | 0x70; b[8] = (b[8] & 0x3f) | 0x80; return uuidString(b); } },
	{ id: 'ulid', label: 'ULID (시간순)', group: 'ID', kind: 'text', gen: (r, _p, i) => { const b = bytes(r, 16); const ms = Date.UTC(2026, 0, 1) + i * 1000; for (let k = 0; k < 6; k++) b[k] = Math.floor(ms / 2 ** (8 * (5 - k))) & 0xff; return ulidFromBytes(b); } },
	{ id: 'pattern', label: '패턴 (# 숫자 ? 영문 * 영숫자)', group: 'ID', kind: 'text', params: [{ key: 'pattern', label: '패턴', type: 'text', default: 'ORD-####-??' }], gen: (r, p) => (p.pattern || '####').replace(/[#?*]/g, (c) => (c === '#' ? String(int(r, 0, 9)) : c === '?' ? String.fromCharCode(65 + int(r, 0, 25)) : pick(r, [...'ABCDEFGHJKLMNPQRSTUVWXYZ23456789']))) },
	// 사람
	{ id: 'name_ko', label: '이름 (한글)', group: '사람', kind: 'text', gen: (r) => koName(r).join('') },
	{ id: 'surname_ko', label: '성', group: '사람', kind: 'text', gen: (r) => weighted(r, SURNAMES) },
	{ id: 'given_ko', label: '이름 (성 빼고)', group: '사람', kind: 'text', gen: (r) => koName(r)[1] },
	{ id: 'name_en', label: '이름 (영문)', group: '사람', kind: 'text', gen: (r) => `${pick(r, EN_FIRST)} ${pick(r, EN_LAST)}` },
	{ id: 'gender', label: '성별', group: '사람', kind: 'text', params: [{ key: 'values', label: '값', type: 'text', default: 'M,F' }], gen: (r, p) => pick(r, (p.values || 'M,F').split(',').map((s) => s.trim())) },
	{ id: 'birth', label: '생년월일', group: '사람', kind: 'date', params: [{ key: 'from', label: '부터', type: 'date', default: '1960-01-01' }, { key: 'to', label: '까지', type: 'date', default: '2005-12-31' }], gen: (r, p) => { const a = parseDay(p.from, '1960-01-01'), b = parseDay(p.to, '2005-12-31'); return fmtDate(a + Math.floor(r() * ((b - a) / DAY + 1)) * DAY); } },
	{ id: 'age', label: '나이', group: '사람', kind: 'int', params: [{ key: 'min', label: '최소', type: 'number', default: '20' }, { key: 'max', label: '최대', type: 'number', default: '65' }], gen: (r, p) => int(r, num(p, 'min', 20), num(p, 'max', 65)) },
	{ id: 'email', label: '이메일 (example.com 등)', group: '사람', kind: 'text', gen: (r) => `${pick(r, ROMAN)}${pick(r, ROMAN)}${pick(r, ['.', '_', ''])}${pick(r, ROMAN_SUR)}${int(r, 1, 999)}@${pick(r, EMAIL_DOMAINS)}` },
	{ id: 'username', label: '아이디', group: '사람', kind: 'text', gen: (r) => `${pick(r, ROMAN)}${pick(r, ROMAN)}${int(r, 10, 9999)}` },
	{ id: 'mobile', label: '휴대폰 (010-0xxx-xxxx)', group: '사람', kind: 'text', params: [{ key: 'sep', label: '구분자', type: 'select', default: '-', options: [['-', '010-0123-4567'], ['', '01001234567']] }], gen: (r, p) => { const s = p.sep ?? '-'; return `010${s}0${int(r, 0, 9)}${int(r, 0, 9)}${int(r, 0, 9)}${s}${pad(int(r, 0, 9999), 4)}`; } },
	// 주소·회사
	{ id: 'address', label: '주소 (도로명)', group: '주소·회사', kind: 'text', params: [{ key: 'detail', label: '상세 주소', type: 'select', default: 'yes', options: [['yes', '붙임'], ['no', '안 붙임']] }], gen: (r, p) => { const [sd, gus] = pick(r, SIDO); const gu = pick(r, gus); const base = `${sd}${gu ? ' ' + gu : ''} ${pick(r, ROADS)} ${int(r, 1, 300)}`; return p.detail === 'no' ? base : `${base}, ${int(r, 101, 115)}동 ${int(r, 1, 25)}${pad(int(r, 1, 6))}호`; } },
	{ id: 'sido', label: '시·도', group: '주소·회사', kind: 'text', gen: (r) => pick(r, SIDO)[0] },
	{ id: 'zip', label: '우편번호 (5자리)', group: '주소·회사', kind: 'text', gen: (r) => pad(int(r, 1000, 63644), 5) },
	{ id: 'company', label: '회사명', group: '주소·회사', kind: 'text', gen: (r) => `${pick(r, ['(주)', '주식회사 ', ''])}${pick(r, CO_PREFIX)}${pick(r, CO_SUFFIX)}` },
	{ id: 'dept', label: '부서', group: '주소·회사', kind: 'text', gen: (r) => pick(r, DEPTS) },
	{ id: 'position', label: '직급', group: '주소·회사', kind: 'text', gen: (r) => weighted(r, POSITIONS) },
	{ id: 'bizno', label: '사업자등록번호 (체크섬 맞춤)', group: '주소·회사', kind: 'text', gen: (r) => { const d = Array.from({ length: 9 }, () => int(r, 0, 9)); d[0] = int(r, 1, 9); d[3] = int(r, 0, 8); d[4] = d[3] === 0 ? int(r, 1, 9) : d[4]; d.push(bizCheckDigit(d)); const s = d.join(''); return `${s.slice(0, 3)}-${s.slice(3, 5)}-${s.slice(5)}`; } },
	// 숫자
	{ id: 'int', label: '정수', group: '숫자', kind: 'int', params: [{ key: 'min', label: '최소', type: 'number', default: '1' }, { key: 'max', label: '최대', type: 'number', default: '1000' }], gen: (r, p) => int(r, num(p, 'min', 1), num(p, 'max', 1000)) },
	{ id: 'decimal', label: '소수', group: '숫자', kind: 'decimal', params: [{ key: 'min', label: '최소', type: 'number', default: '0' }, { key: 'max', label: '최대', type: 'number', default: '100' }, { key: 'scale', label: '소수 자리', type: 'number', default: '2' }], gen: (r, p) => { const s = Math.max(0, Math.min(10, num(p, 'scale', 2))); return (num(p, 'min', 0) + r() * (num(p, 'max', 100) - num(p, 'min', 0))).toFixed(s); } },
	{ id: 'price', label: '금액 (단위 맞춤)', group: '숫자', kind: 'int', params: [{ key: 'min', label: '최소', type: 'number', default: '1000' }, { key: 'max', label: '최대', type: 'number', default: '100000' }, { key: 'unit', label: '단위', type: 'number', default: '100' }], gen: (r, p) => { const u = Math.max(1, num(p, 'unit', 100)); return Math.round(int(r, num(p, 'min', 1000), num(p, 'max', 100000)) / u) * u; } },
	{ id: 'bool', label: '참·거짓', group: '숫자', kind: 'bool', params: [{ key: 'ratio', label: '참 비율 %', type: 'number', default: '50' }], gen: (r, p) => r() * 100 < num(p, 'ratio', 50) },
	// 날짜
	{ id: 'date', label: '날짜', group: '날짜', kind: 'date', params: [{ key: 'from', label: '부터', type: 'date', default: '2025-01-01' }, { key: 'to', label: '까지', type: 'date', default: '2026-12-31' }], gen: (r, p) => { const a = parseDay(p.from, '2025-01-01'), b = parseDay(p.to, '2026-12-31'); return fmtDate(a + Math.floor(r() * ((b - a) / DAY + 1)) * DAY); } },
	{ id: 'datetime', label: '날짜·시각', group: '날짜', kind: 'datetime', params: [{ key: 'from', label: '부터', type: 'date', default: '2025-01-01' }, { key: 'to', label: '까지', type: 'date', default: '2026-12-31' }, dtFormat], gen: (r, p) => { const a = parseDay(p.from, '2025-01-01'), b = parseDay(p.to, '2026-12-31') + DAY - 1000; return a + Math.floor(r() * ((b - a) / 1000 + 1)) * 1000; } },
	{ id: 'time', label: '시각', group: '날짜', kind: 'time', gen: (r) => `${pad(int(r, 0, 23))}:${pad(int(r, 0, 59))}:${pad(int(r, 0, 59))}` },
	// 텍스트
	{ id: 'sentence_ko', label: '문장 (한글)', group: '텍스트', kind: 'text', gen: (r) => sentenceKo(r) },
	{ id: 'paragraph_ko', label: '문단 (한글)', group: '텍스트', kind: 'text', params: [{ key: 'min', label: '최소 문장', type: 'number', default: '2' }, { key: 'max', label: '최대 문장', type: 'number', default: '5' }], gen: (r, p) => Array.from({ length: int(r, num(p, 'min', 2), num(p, 'max', 5)) }, () => sentenceKo(r)).join(' ') },
	{ id: 'title_ko', label: '제목 (한글)', group: '텍스트', kind: 'text', gen: (r) => `${pick(r, ADJS)} ${pick(r, NOUNS)} ${pick(r, ['안내', '요청', '공지', '문의', '보고', '변경'])}` },
	{ id: 'lorem', label: 'Lorem ipsum', group: '텍스트', kind: 'text', params: [{ key: 'words', label: '단어 수', type: 'number', default: '8' }], gen: (r, p) => { const s = Array.from({ length: Math.max(1, num(p, 'words', 8)) }, () => pick(r, LOREM)).join(' '); return s[0].toUpperCase() + s.slice(1) + '.'; } },
	{ id: 'product', label: '상품명', group: '텍스트', kind: 'text', gen: (r) => `${pick(r, PRODUCT_ADJ)} ${pick(r, PRODUCT_NOUN)}${r() < 0.4 ? ` ${String.fromCharCode(65 + int(r, 0, 25))}-${int(r, 1, 9)}00` : ''}` },
	{ id: 'category', label: '카테고리', group: '텍스트', kind: 'text', gen: (r) => pick(r, CATEGORIES) },
	{ id: 'color', label: '색상 이름', group: '텍스트', kind: 'text', gen: (r) => pick(r, COLORS) },
	// 기타
	{ id: 'choice', label: '고르기 (값:가중치)', group: '기타', kind: 'text', params: [{ key: 'values', label: '값', type: 'text', default: 'ACTIVE:8,INACTIVE:1,DELETED:1' }], gen: (r, p) => { const c = choices(p.values || 'A,B'); return c.length ? weighted(r, c) : ''; } },
	{ id: 'constant', label: '고정값', group: '기타', kind: 'text', params: [{ key: 'value', label: '값', type: 'text', default: '' }], gen: (_r, p) => p.value ?? '' },
	{ id: 'ipv4', label: 'IPv4', group: '기타', kind: 'text', params: [{ key: 'range', label: '대역', type: 'select', default: 'private', options: [['private', '사설 (10.x)'], ['doc', '문서용 (192.0.2.x 등)']] }], gen: (r, p) => (p.range === 'doc' ? `${pick(r, ['192.0.2', '198.51.100', '203.0.113'])}.${int(r, 1, 254)}` : `10.${int(r, 0, 255)}.${int(r, 0, 255)}.${int(r, 1, 254)}`) },
	{ id: 'url', label: 'URL (example.com)', group: '기타', kind: 'text', gen: (r) => `https://${pick(r, EMAIL_DOMAINS)}/${pick(r, ['products', 'posts', 'users', 'docs'])}/${int(r, 1, 99999)}` }
];
export const GEN_BY_ID = new Map(GENERATORS.map((g) => [g.id, g]));

// ── 컬럼 · 생성 ──

export type Column = {
	name: string;
	gen: string;
	params: Record<string, string>;
	/** null 비율 % */
	nullPct: number;
	unique: boolean;
	/** VARCHAR(n) 처럼 글자 수 제한 (DDL 에서) */
	maxLen?: number;
	/** Oracle VARCHAR2(n) 처럼 바이트 제한 (UTF-8 로 센다) */
	maxBytes?: number;
	/** DDL 의 원래 타입 (참고용) */
	sqlType?: string;
	/** DDL 에서 따옴표로 감싼 이름: 대소문자 그대로 감싸서 쓴다 */
	quoted?: boolean;
};

export const column = (name: string, gen: string, params: Record<string, string> = {}, extra: Partial<Column> = {}): Column => ({ name, gen, params, nullPct: 0, unique: false, ...extra });

export class GenError extends Error {}

const enc = new TextEncoder();
const tooLong = (c: Column, v: string) => (!!c.maxLen && [...v].length > c.maxLen) || (!!c.maxBytes && enc.encode(v).length > c.maxBytes);
/** UTF-8 로 n 바이트 안에 들도록 글자 단위로 자른다 */
export function cutBytes(s: string, n: number): string {
	if (enc.encode(s).length <= n) return s;
	let out = '', used = 0;
	for (const ch of s) {
		const b = enc.encode(ch).length;
		if (used + b > n) break;
		out += ch;
		used += b;
	}
	return out;
}

/** 행 만들기. 같은 시드면 같은 결과 */
export function generate(cols: Column[], count: number, seed: string): Value[][] {
	const r = makeRng(seed);
	const seen = cols.map(() => new Set<string>());
	const rows: Value[][] = [];
	for (let i = 0; i < count; i++) {
		const row: Value[] = [];
		cols.forEach((c, k) => {
			const g = GEN_BY_ID.get(c.gen);
			if (!g) throw new GenError(`${c.name}: 모르는 생성기 ${c.gen}`);
			if (c.nullPct > 0 && r() * 100 < c.nullPct) {
				row.push(null);
				return;
			}
			let v: Value = null;
			for (let attempt = 0; attempt < 200; attempt++) {
				v = g.gen(r, c.params, i);
				// 길이를 넘으면 몇 번 다시 뽑아 보고, 그래도 길면 자른다
				for (let k = 0; k < 8 && typeof v === 'string' && tooLong(c, v); k++) v = g.gen(r, c.params, i);
				if (typeof v === 'string' && tooLong(c, v)) {
					if (c.maxLen) v = [...v].slice(0, c.maxLen).join('');
					if (c.maxBytes) v = cutBytes(v, c.maxBytes);
					v = v.replace(/[\s,.·-]+$/, '') || v;
				}
				if (!c.unique) break;
				const key = String(v);
				if (!seen[k].has(key)) {
					seen[k].add(key);
					break;
				}
				if (attempt === 199) throw new GenError(`${c.name}: ${i + 1}번째 행에서 겹치지 않는 값을 만들지 못했습니다. 값의 범위를 넓히거나 '고유' 를 끄세요.`);
			}
			row.push(v);
		});
		rows.push(row);
	}
	return rows;
}

// ── 출력 ──

const kindOf = (c: Column): Kind => GEN_BY_ID.get(c.gen)?.kind ?? 'text';

/** JSON·CSV 에 쓸 값 (날짜·시각은 컬럼의 형식대로) */
function plain(c: Column, v: Value): Value {
	if (v == null) return null;
	const k = kindOf(c);
	if (k === 'datetime' && typeof v === 'number') {
		const f = c.params.format || 'sql';
		if (f === 'epoch') return v;
		const s = fmtDateTime(v);
		return f === 'iso' ? s.replace(' ', 'T') : f === 'isoz' ? s.replace(' ', 'T') + 'Z' : s;
	}
	if (k === 'decimal' && typeof v === 'string') return Number(v);
	return v;
}

export function toJson(cols: Column[], rows: Value[][], lines = false): string {
	const objs = rows.map((r) => Object.fromEntries(cols.map((c, k) => [c.name, plain(c, r[k])])));
	if (lines) return objs.map((o) => JSON.stringify(o)).join('\n');
	return JSON.stringify(objs, null, 2);
}

export function toCsv(cols: Column[], rows: Value[][], opts: { bom?: boolean; sep?: string; header?: boolean } = {}): string {
	const sep = opts.sep ?? ',';
	const q = (v: Value) => {
		if (v == null) return '';
		const s = String(v);
		return /["\r\n]/.test(s) || s.includes(sep) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};
	const out: string[] = [];
	if (opts.header !== false) out.push(cols.map((c) => q(c.name)).join(sep));
	for (const r of rows) out.push(cols.map((c, k) => q(plain(c, r[k]))).join(sep));
	return (opts.bom ? '﻿' : '') + out.join('\r\n') + '\r\n';
}

export type Dialect = 'mysql' | 'postgresql' | 'oracle' | 'sqlserver';
export const DIALECTS: [Dialect, string][] = [['mysql', 'MySQL·MariaDB'], ['postgresql', 'PostgreSQL'], ['oracle', 'Oracle'], ['sqlserver', 'SQL Server']];

export function quoteIdent(name: string, d: Dialect, exact = false): string {
	const simple = /^[a-z_][a-z0-9_]*$/i.test(name) && !exact;
	if (simple && !RESERVED.has(name.toUpperCase())) return name;
	if (d === 'mysql') return '`' + name.replace(/`/g, '``') + '`';
	if (d === 'sqlserver') return '[' + name.replace(/]/g, ']]') + ']';
	// 따옴표로 감싸면 대소문자를 가린다: 따옴표 없이 만든 테이블과 맞도록 Oracle 은 대문자, PostgreSQL 은 소문자로
	const n = simple ? (d === 'oracle' ? name.toUpperCase() : name.toLowerCase()) : name;
	return '"' + n.replace(/"/g, '""') + '"';
}
/** 네 DB 중 어디서든 예약어라 컬럼 이름으로 쓰면 따옴표가 필요한 단어 */
const RESERVED = new Set('ACCESS ADD ALL ALTER AND ANY AS ASC BETWEEN BY CASE CHECK COLUMN COMMENT CREATE CROSS CURRENT DATE DEFAULT DELETE DESC DISTINCT DROP ELSE END EXISTS FETCH FILE FOR FOREIGN FROM FULL GRANT GROUP HAVING IN INDEX INNER INSERT INTO IS JOIN KEY LEFT LEVEL LIKE LIMIT MODE NOT NULL NUMBER OF OFFSET ON OPTION OR ORDER OUTER PERCENT PRIMARY PUBLIC RANK REFERENCES RESOURCE RIGHT ROW ROWS SELECT SESSION SET SHARE SIZE TABLE THEN TO UID UNION UNIQUE UPDATE USER VALUES WHEN WHERE WITH'.split(' '));

function sqlValue(c: Column, v: Value, d: Dialect): string {
	if (v == null) return 'NULL';
	const k = kindOf(c);
	const str = (s: string) => {
		// Oracle: SQL*Plus·SQL Developer 는 & 를 치환 변수로 읽어 값을 물어보고, 문장 안 빈 줄에서 문장을 끊는다 → & 와 줄바꿈은 CHR() 로 잇는다
		if (d === 'oracle' && /[&\r\n]/.test(s))
			return s
				.split(/([&\r\n])/)
				.filter((p) => p !== '')
				.map((p) => (p === '&' || p === '\r' || p === '\n' ? `CHR(${p.charCodeAt(0)})` : "'" + p.replace(/'/g, "''") + "'"))
				.join(' || ');
		const body = "'" + s.replace(/'/g, "''") + "'";
		// MySQL 은 기본 설정(NO_BACKSLASH_ESCAPES 꺼짐)에서 \ 를 이스케이프로 읽는다
		const escaped = d === 'mysql' ? body.replace(/\\/g, '\\\\') : body;
		return d === 'sqlserver' && /[^\x00-\x7f]/.test(s) ? 'N' + escaped : escaped;
	};
	switch (k) {
		case 'int':
			return String(v);
		case 'decimal':
			return String(v);
		case 'bool':
			return d === 'postgresql' ? (v ? 'TRUE' : 'FALSE') : v ? '1' : '0';
		case 'date':
			return d === 'oracle' ? `DATE '${v}'` : `'${v}'`;
		case 'time':
			return `'${v}'`;
		case 'datetime': {
			if (typeof v !== 'number') return str(String(v));
			if (c.params.format === 'epoch') return String(v);
			const s = fmtDateTime(v);
			return d === 'oracle' ? `TIMESTAMP '${s}'` : `'${s}'`;
		}
		default:
			return str(String(v));
	}
}

export type SqlOptions = { dialect: Dialect; table: string; batch: number };

/** INSERT 문. batch 행씩 한 문장으로 (Oracle 은 한 행씩) */
export function toSql(cols: Column[], rows: Value[][], o: SqlOptions): string {
	const d = o.dialect;
	const table = o.table
		.split('.')
		.map((p) => quoteIdent(p.trim() || 'sample', d))
		.join('.');
	const head = `INSERT INTO ${table} (${cols.map((c) => quoteIdent(c.name, d, c.quoted)).join(', ')}) VALUES`;
	const vals = rows.map((r) => `(${cols.map((c, k) => sqlValue(c, r[k], d)).join(', ')})`);
	// SQL Server 는 VALUES 한 문장에 1000행까지
	const batch = d === 'oracle' ? 1 : Math.max(1, Math.min(d === 'sqlserver' ? 1000 : 100000, o.batch || 1));
	const out: string[] = [];
	for (let i = 0; i < vals.length; i += batch) {
		const chunk = vals.slice(i, i + batch);
		out.push(chunk.length === 1 ? `${head} ${chunk[0]};` : `${head}\n  ${chunk.join(',\n  ')};`);
	}
	return out.join('\n') + (out.length ? '\n' : '');
}

// ── CREATE TABLE 읽기 ──

export type DdlTable = { table: string; columns: Column[]; notes: string[] };

/** 괄호 깊이를 보며 쉼표로 나눈다 */
function splitTop(s: string): string[] {
	const out: string[] = [];
	let depth = 0, cur = '', q = '';
	for (const ch of s) {
		if (q) {
			cur += ch;
			if (ch === q) q = '';
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') q = ch;
		if (ch === '(') depth++;
		if (ch === ')') depth--;
		if (ch === ',' && depth === 0) {
			out.push(cur);
			cur = '';
		} else cur += ch;
	}
	if (cur.trim()) out.push(cur);
	return out;
}
const unq = (s: string) => s.trim().replace(/^[`"[]|[`"\]]$/g, '');

export function parseDdl(sql: string): DdlTable {
	const clean = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
	const m = /create\s+(?:or\s+replace\s+)?(?:(?:global\s+)?temporary\s+)?table\s+(?:if\s+not\s+exists\s+)?((?:[`"[]?[\w$가-힣]+[`"\]]?\.)?[`"[]?[\w$가-힣]+[`"\]]?)\s*\(/i.exec(clean);
	if (!m) throw new GenError('CREATE TABLE 문을 찾지 못했습니다');
	let depth = 1, i = m.index + m[0].length;
	const start = i;
	for (; i < clean.length && depth; i++) {
		if (clean[i] === '(') depth++;
		else if (clean[i] === ')') depth--;
	}
	const body = clean.slice(start, i - 1);
	const table = m[1].split('.').map(unq).join('.');
	const columns: Column[] = [];
	const notes: string[] = [];
	const pk = new Set<string>();
	const uniques = new Set<string>();
	// Oracle: DATE 에 시각이 있고, VARCHAR2(n) 은 기본이 바이트 길이
	const oracle = /\b(varchar2|nvarchar2|number\s*\(|clob)\b/i.test(body);
	for (const part of splitTop(body)) {
		const p = part.trim();
		if (!p) continue;
		const cons = /^(?:constraint\s+\S+\s+)?(primary\s+key|unique|key|index|foreign\s+key|check|fulltext|spatial)(?![\w$])(?:\s+(?:key|index)(?![\w$]))?(?:\s+[`"[]?[\w$]+[`"\]]?)?\s*(?:\(([^)]*)\))?/i.exec(p);
		if (cons) {
			const names = (cons[2] ?? '').split(',').map((s) => unq(s.replace(/\(\d+\)/, '')).trim());
			if (/^primary/i.test(cons[1])) names.forEach((n) => pk.add(n));
			if (/^unique/i.test(cons[1]) && names.length === 1) uniques.add(names[0]);
			continue;
		}
		const cm = /^([`"[]?[^\s`"\]]+[`"\]]?)\s+([a-zA-Z][\w ]*?(?:\([^)]*\))?(?:\s+unsigned)?(?:\s+varying(?:\([^)]*\))?)?)(?=\s|$)(.*)$/is.exec(p);
		if (!cm) continue;
		const name = unq(cm[1]);
		const quoted = /^[`"[]/.test(cm[1]);
		const type = cm[2].trim();
		const rest = cm[3] ?? '';
		const comment = /comment\s+'((?:[^']|'')*)'/i.exec(rest)?.[1] ?? '';
		const col = inferColumn(name, type, comment, oracle);
		if (/primary\s+key/i.test(rest)) pk.add(name);
		if (/\bunique\b/i.test(rest)) col.unique = true;
		// 대소문자를 가리는 건 Oracle·PostgreSQL 의 큰따옴표뿐
		if (quoted && cm[1].startsWith('"')) col.quoted = true;
		columns.push(col);
	}
	for (const c of columns) {
		if (pk.has(c.name) || uniques.has(c.name)) c.unique = true;
		// 기본 키인 정수는 순번
		if (pk.has(c.name) && GEN_BY_ID.get(c.gen)?.kind === 'int' && c.gen !== 'seq' && pk.size === 1) c.gen = 'seq';
	}
	if (/GENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY|auto_increment|serial|identity\s*\(/i.test(body)) notes.push('자동 증가 컬럼에도 값을 넣습니다. 빼고 싶으면 그 컬럼을 지우세요 (GENERATED ALWAYS 는 값을 넣으면 오류).');
	if (oracle && columns.some((c) => c.maxBytes)) notes.push('Oracle VARCHAR2(n) 은 기본이 바이트 길이라 한글(3바이트)이 들어가도록 바이트 기준으로 자릅니다.');
	if (!columns.length) throw new GenError('컬럼을 찾지 못했습니다');
	return { table, columns, notes };
}

/** 컬럼 이름·타입·주석으로 생성기를 고른다 */
export function inferColumn(name: string, type: string, comment = '', oracle = false): Column {
	const n = name.toLowerCase();
	const t = type.toLowerCase();
	/** 이름이나 주석(COMMENT '이메일')이 맞는지 */
	const has = (re: RegExp) => re.test(n) || (!!comment && re.test(comment));
	const len = /\((\d+)(?:\s*(?:char|byte))?\)/.exec(t)?.[1];
	const byteSemantics = oracle && /^(varchar2|varchar|char)\b/.test(t) && !/\bchar\)/.test(t);
	const maxLen = /char|text|clob/.test(t) && len && !byteSemantics ? Number(len) : undefined;
	const maxBytes = byteSemantics && len ? Number(len) : undefined;
	const isInt = /^(tiny|small|medium|big)?int|^integer|^(big|small)?serial|^number\(\d+\)$|^number$|^long/.test(t) && !/^tinyint\(1\)/.test(t);
	const isDec = /^(decimal|numeric|number\(\d+,\s*\d+\)|float|double|real|money)/.test(t);
	const isBool = /^(bool|boolean|bit|tinyint\(1\))/.test(t);
	const isDate = /^date$/.test(t) && !oracle;
	const isDateTime = /^(datetime|timestamp|smalldatetime|datetime2|datetimeoffset)/.test(t) || (/^date$/.test(t) && oracle);
	const isTime = /^time\b/.test(t) && !/timestamp/.test(t);
	const isText = /char|text|clob|string|varchar|nvarchar/.test(t);
	const enumVals = /^(?:enum|set)\s*\(([^)]*)\)/i.exec(type)?.[1];
	// NUMBER(3)·DECIMAL(5,2)·SMALLINT 처럼 담을 수 있는 크기
	const ps = /\((\d+)(?:\s*,\s*(\d+))?\)/.exec(t);
	const numLimit = /^(number|numeric|decimal)/.test(t) && ps ? 10 ** (Number(ps[1]) - Number(ps[2] ?? 0)) - 1 : /^tinyint/.test(t) ? 127 : /^smallint/.test(t) ? 32767 : /^int|^integer|^mediumint/.test(t) ? 2147483647 : undefined;
	const col = (gen: string, params: Record<string, string> = {}) => {
		if (numLimit !== undefined && ['int', 'decimal', 'price', 'age', 'seq'].includes(gen)) {
			const def = Object.fromEntries((GEN_BY_ID.get(gen)?.params ?? []).map((q) => [q.key, q.default]));
			const max = Number(params.max ?? def.max);
			if (Number.isFinite(max) && max > numLimit) params = { ...params, max: String(numLimit) };
			const min = Number(params.min ?? def.min);
			if (Number.isFinite(min) && min > Number(params.max ?? def.max)) params = { ...params, min: '0' };
		}
		return column(name, gen, params, { maxLen, maxBytes, sqlType: type });
	};

	if (isTime) return col('time');
	if (isDate) return /(^|_)(birth|dob|brthdy)/.test(n) || /생년|생일/.test(comment) ? col('birth') : col('date');
	// Oracle DATE 는 시각까지 담지만 생년월일 이름이면 날짜만 (DATE '1990-01-01' 로 넣는다)
	if (isDateTime && oracle && /^date$/.test(t) && (/(^|_)(birth|dob|brthdy)/.test(n) || /생년|생일/.test(comment))) return col('birth');
	if (isDateTime) return col('datetime');
	if (enumVals) return col('choice', { values: enumVals.split(',').map((s) => unq(s).replace(/^'|'$/g, '')).join(',') });
	if (/uuid|uniqueidentifier/.test(t) || /(^|_)uuid$/.test(n)) return col('uuid4');
	if (isBool || /^(is|has|can|use)_|_(yn|flag)$|^(enabled|active|deleted|visible|verified)$/.test(n)) {
		if (/char/.test(t)) return col('choice', { values: 'Y,N' });
		return col('bool');
	}
	if (has(/(^|_)(e?mail)(_|$)|이메일/)) return col('email');
	if (has(/(^|_)(phone|mobile|tel|hp|cell)(_|$)|전화|휴대/)) return col('mobile', { sep: (maxLen ?? maxBytes ?? 99) < 13 ? '' : '-' });
	if (has(/(^|_)(user_?name|login(_id)?|account|nickname|nick)(_|$)|아이디|닉네임/)) return col('username');
	if (/(^|_)first_?name$/.test(n)) return col('given_ko');
	if (/(^|_)last_?name$/.test(n)) return col('surname_ko');
	if (has(/(^|_)(company|corp|vendor|seller|store)(_name|_nm)?$|회사|업체/)) return col('company');
	if (has(/(^|_)(dept|department)(_name|_nm)?$|부서/)) return col('dept');
	if (has(/(^|_)(position|job_title|grade)(_name|_nm)?$|직급/)) return col('position');
	if (has(/(^|_)(product|item|goods)(_name|_nm)?$|상품명/)) return col('product');
	if (has(/(^|_)(name|nm|full_name|user_nm|member_nm|writer|author)$|이름|성명/)) return col('name_ko');
	if (has(/(^|_)(gender|sex)$|성별/)) return col('gender', { values: /char\(1\)/.test(t) || !maxLen || maxLen < 4 ? 'M,F' : 'MALE,FEMALE' });
	if (has(/(^|_)(birth|birthday|birth_date|dob|brthdy)$|생년|생일/)) return col('birth');
	if (has(/(^|_)age$|나이/)) return col('age');
	if (has(/(^|_)(zip|zipcode|zip_code|postal|post_no|postcode)$|우편/)) return col('zip');
	if (has(/(^|_)(addr|address|address1|road_addr)$|주소/)) return col('address');
	if (/(^|_)(city|sido|region)$/.test(n)) return col('sido');
	if (has(/(^|_)(biz_?no|business_?(no|number)|brno|corp_no)$|사업자/)) return col('bizno');
	if (/(^|_)(ip|ip_addr|ip_address|client_ip|remote_addr)$/.test(n)) return col('ipv4');
	if (/(^|_)(url|link|homepage|website|image_url|img_url|thumbnail)$/.test(n)) return col('url');
	if (has(/(^|_)(color|colour)$|색상/)) return col('color');
	if (has(/(^|_)(category|cate|ctgry)(_name|_nm)?$|분류|카테고리/) && isText) return col('category');
	if (has(/(^|_)(status|state|stts)(_cd|_code)?$|상태/) && isText) return col('choice', { values: 'ACTIVE:8,INACTIVE:1,DELETED:1' });
	if (/(^|_)(type|kind|role)(_cd|_code)?$/.test(n) && isText) return col('choice', { values: n.includes('role') ? 'USER:9,ADMIN:1' : 'A,B,C' });
	if (has(/(^|_)(title|subject|sj)$|제목/) && isText) return col('title_ko');
	if (has(/(^|_)(content|contents|description|desc|memo|body|note|remark|comment|cn|message|msg)$|내용|설명|메모/) && isText) return col(maxLen && maxLen < 60 ? 'sentence_ko' : 'paragraph_ko');
	if (/(^|_)(code|cd|no|number|sn)$/.test(n) && isText) return col('pattern', { pattern: maxLen && maxLen < 8 ? '#'.repeat(maxLen) : 'C-#####' });
	if (has(/(^|_)(price|amount|amt|cost|fee|total|salary|pay|balance|point|money)$|금액|가격|급여/) && (isInt || isDec)) return isDec ? col('decimal', { min: '1000', max: '100000', scale: /,\s*(\d+)/.exec(t)?.[1] ?? '2' }) : col('price');
	if (has(/(^|_)(qty|quantity|count|cnt|stock|amount_cnt|views|view_count|hit)$|수량|개수|조회/) && isInt) return col('int', { min: '0', max: '100' });
	if (has(/(^|_)(rate|ratio|percent|pct|score)$|비율|점수/) && (isInt || isDec)) return isDec ? col('decimal', { min: '0', max: '100', scale: /,\s*(\d+)/.exec(t)?.[1] ?? '2' }) : col('int', { min: '0', max: '100' });
	if (/(^|_)(lat|latitude)$/.test(n)) return col('decimal', { min: '33.1', max: '38.6', scale: '6' });
	if (/(^|_)(lng|lon|longitude)$/.test(n)) return col('decimal', { min: '124.6', max: '131.9', scale: '6' });
	if (/(_at|_dt|_dttm|_date|_time)$|^(created|updated|modified|deleted|reg|mod)_?(at|date|time|dt)?$/.test(n)) {
		if (isText) return col('datetime', { format: 'sql' });
		if (isInt) return col('datetime', { format: 'epoch' });
	}
	if (isInt) {
		if (/^id$/.test(n)) return col('seq');
		if (/_id$|_no$|_seq$|_sn$/.test(n)) return col('int', { min: '1', max: '100' });
		const max = /^tinyint/.test(t) ? '127' : /^smallint/.test(t) ? '1000' : '10000';
		return col('int', { min: '0', max });
	}
	if (isDec) {
		const ps = /\((\d+)\s*,\s*(\d+)\)/.exec(t);
		const scale = ps ? ps[2] : '2';
		const max = ps ? String(Math.min(1e6, 10 ** (Number(ps[1]) - Number(ps[2])) - 1)) : '1000';
		return col('decimal', { min: '0', max, scale });
	}
	if (/json/.test(t)) return col('constant', { value: '{}' });
	if (isText) {
		const lim = maxLen ?? maxBytes;
		if (lim && lim <= 10) return col('pattern', { pattern: '?'.repeat(Math.min(lim, 6)) });
		return col(lim && lim < 100 ? 'title_ko' : 'sentence_ko');
	}
	return col('sentence_ko');
}

// ── 예시 묶음 ──

export const PRESETS: { id: string; label: string; table: string; columns: Column[] }[] = [
	{
		id: 'member',
		label: '회원',
		table: 'member',
		columns: [column('id', 'seq', {}, { unique: true }), column('name', 'name_ko'), column('email', 'email', {}, { unique: true }), column('phone', 'mobile', { sep: '-' }), column('gender', 'gender', { values: 'M,F' }), column('birth_date', 'birth'), column('address', 'address', { detail: 'yes' }), column('status', 'choice', { values: 'ACTIVE:8,DORMANT:1,WITHDRAWN:1' }), column('created_at', 'datetime', { format: 'sql' })]
	},
	{
		id: 'order',
		label: '주문',
		table: 'orders',
		columns: [column('id', 'seq', {}, { unique: true }), column('order_no', 'pattern', { pattern: 'ORD-######' }, { unique: true }), column('member_id', 'int', { min: '1', max: '100' }), column('product_name', 'product'), column('quantity', 'int', { min: '1', max: '5' }), column('price', 'price', { min: '5000', max: '200000', unit: '100' }), column('status', 'choice', { values: 'PAID:5,SHIPPED:3,DELIVERED:6,CANCELLED:1' }), column('ordered_at', 'datetime', { format: 'sql' })]
	},
	{
		id: 'employee',
		label: '직원',
		table: 'employee',
		columns: [column('emp_no', 'pattern', { pattern: 'E####' }, { unique: true }), column('name', 'name_ko'), column('dept', 'dept'), column('position', 'position'), column('company', 'company'), column('salary', 'price', { min: '30000000', max: '120000000', unit: '1000000' }), column('hired_on', 'date', { from: '2010-01-01', to: '2026-12-31' }), column('email', 'email', {}, { unique: true })]
	},
	{
		id: 'post',
		label: '게시글',
		table: 'post',
		columns: [column('id', 'uuid7', {}, { unique: true }), column('title', 'title_ko'), column('content', 'paragraph_ko'), column('author', 'name_ko'), column('view_count', 'int', { min: '0', max: '5000' }), column('is_pinned', 'bool', { ratio: '5' }), column('created_at', 'datetime', { format: 'iso' })]
	}
];
