/**
 * 이미지 편집기 자동 저장: 원본 파일과 편집 문서(기하 연산·객체)·보정 값을 이 브라우저의 IndexedDB 에 하나만 둔다.
 * 서버로 보내지 않는다. 탭을 닫거나 새로 고친 뒤 "이어서 편집"으로 되살린다.
 */
import type { Doc, Obj } from './image-doc.js';
import type { Adjust } from './image-ops.js';

export type Session = { v: 1; blob: Blob; name: string; doc: Doc; adjust: Adjust; savedAt: number };

const DB = 'toolmini-image-edit';
const STORE = 'session';
const KEY = 'last';
export const AUTOSAVE_PREF = 'toolmini:image-edit:autosave';

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isPt = (p: unknown) => !!p && isNum((p as { x: unknown }).x) && isNum((p as { y: unknown }).y);
const isRect = (r: unknown) => isPt(r) && isNum((r as { w: unknown }).w) && isNum((r as { h: unknown }).h);
const OBJ_TYPES = new Set(['mosaic', 'blur', 'redact', 'spotlight', 'rect', 'ellipse', 'arrow', 'line', 'pen', 'highlight', 'text', 'step', 'zoom']);

function validObj(o: unknown): o is Obj {
	if (!o || typeof o !== 'object') return false;
	const x = o as Record<string, unknown>;
	if (!isNum(x.id) || typeof x.t !== 'string' || !OBJ_TYPES.has(x.t)) return false;
	if ('r' in x && !isRect(x.r)) return false;
	if (x.t === 'arrow' || x.t === 'line') return isPt(x.a) && isPt(x.b);
	if (x.t === 'pen' || x.t === 'highlight') return Array.isArray(x.pts) && x.pts.length > 0 && x.pts.every(isPt);
	if (x.t === 'text') return isPt(x.at) && typeof x.text === 'string';
	if (x.t === 'step') return isPt(x.at) && isNum(x.n);
	if (x.t === 'zoom') return isRect(x.r) && isPt(x.c) && isNum(x.k) && x.k > 0;
	return isRect(x.r);
}

function validGeo(g: unknown): boolean {
	if (!g || typeof g !== 'object') return false;
	const x = g as Record<string, unknown>;
	if (x.t === 'crop') return isRect(x.r);
	if (x.t === 'rotate') return x.dir === 1 || x.dir === -1;
	if (x.t === 'flip') return x.axis === 'h' || x.axis === 'v';
	if (x.t === 'resize') return isNum(x.w) && isNum(x.h) && x.w >= 1 && x.h >= 1;
	return false;
}

/** IndexedDB 에서 꺼낸 값을 믿기 전에 모양을 확인한다 (예전 형식·깨진 값이면 null) */
export function checkSession(s: unknown): Session | null {
	if (!s || typeof s !== 'object') return null;
	const x = s as Record<string, unknown>;
	if (x.v !== 1 || !(x.blob instanceof Blob) || typeof x.name !== 'string' || !isNum(x.savedAt)) return null;
	const doc = x.doc as Record<string, unknown> | undefined;
	if (!doc || !Array.isArray(doc.geo) || !Array.isArray(doc.objs) || !doc.geo.every(validGeo) || !doc.objs.every(validObj)) return null;
	const a = x.adjust as Record<string, unknown> | undefined;
	if (!a || !isNum(a.brightness) || !isNum(a.contrast) || !isNum(a.saturate) || typeof a.grayscale !== 'boolean') return null;
	return s as Session;
}

/** 되살린 문서 다음에 쓸 객체 번호 (겹치면 선택·지우기가 엉킨다) */
export function nextObjId(doc: Doc): number {
	return doc.objs.reduce((m, o) => Math.max(m, o.id), 0) + 1;
}

/** "3분 전" 같은 짧은 시각 */
export function ago(t: number, now = Date.now()): string {
	const s = Math.max(0, Math.round((now - t) / 1000));
	if (s < 60) return '방금';
	if (s < 3600) return `${Math.floor(s / 60)}분 전`;
	if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
	return `${Math.floor(s / 86400)}일 전`;
}

function open(): Promise<IDBDatabase> {
	return new Promise((res, rej) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE);
		req.onsuccess = () => res(req.result);
		req.onerror = () => rej(req.error);
	});
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return open().then(
		(db) =>
			new Promise<T>((res, rej) => {
				const t = db.transaction(STORE, mode);
				const req = fn(t.objectStore(STORE));
				t.oncomplete = () => {
					db.close();
					res(req.result);
				};
				t.onerror = t.onabort = () => {
					db.close();
					rej(t.error ?? req.error);
				};
			})
	);
}

export const loadSession = () => tx<unknown>('readonly', (s) => s.get(KEY)).then(checkSession);
export const saveSession = (v: Omit<Session, 'v' | 'savedAt'>) => tx('readwrite', (s) => s.put({ ...v, v: 1, savedAt: Date.now() } satisfies Session, KEY));
export const clearSession = () => tx('readwrite', (s) => s.delete(KEY));

export function autosaveOn(): boolean {
	try {
		return localStorage.getItem(AUTOSAVE_PREF) !== '0';
	} catch {
		return true;
	}
}
export function setAutosave(on: boolean) {
	try {
		localStorage.setItem(AUTOSAVE_PREF, on ? '1' : '0');
	} catch {
		/* 사생활 보호 모드 등 */
	}
}
