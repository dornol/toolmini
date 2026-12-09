/**
 * 큰 모델 파일을 IndexedDB에 보관한다.
 * (Cache API는 http 같은 비보안 컨텍스트에서 막혀 있지만 IndexedDB는 동작한다)
 */
import { sha256 } from '@noble/hashes/sha2.js';

const DB = 'toolmini-models';
const STORE = 'files';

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

export const getModel = (key: string) => tx<ArrayBuffer | undefined>('readonly', (s) => s.get(key));
export const putModel = (key: string, data: ArrayBuffer) => tx('readwrite', (s) => s.put(data, key));
export const deleteModel = (key: string) => tx('readwrite', (s) => s.delete(key));
export const listModels = () => tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys()).then((k) => k.map(String));

export const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

export type Progress = { loaded: number; total: number };

/** 진행률을 알리며 내려받고, SHA-256이 다르면 거부한다 (CDN 변조·손상 방지) */
export async function download(url: string, expectedSha256: string, expectedSize: number, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
	// 일정 시간 데이터가 안 들어오면(네트워크 멈춤) 스스로 중단한다
	const STALL_MS = 30_000;
	const inner = new AbortController();
	let stalled = false;
	let timer = setTimeout(() => ((stalled = true), inner.abort()), STALL_MS);
	const kick = () => {
		clearTimeout(timer);
		timer = setTimeout(() => ((stalled = true), inner.abort()), STALL_MS);
	};
	signal?.addEventListener('abort', () => inner.abort(signal.reason));
	try {
		return await fetchAll(url, expectedSha256, expectedSize, onProgress, inner.signal, kick);
	} catch (e) {
		if (stalled) throw new Error('다운로드가 30초 동안 멈춰 중단했습니다. 네트워크를 확인하고 다시 시도하세요.');
		throw e;
	} finally {
		clearTimeout(timer);
	}
}

async function fetchAll(url: string, expectedSha256: string, expectedSize: number, onProgress: (p: Progress) => void, signal: AbortSignal, kick: () => void): Promise<ArrayBuffer> {
	const res = await fetch(url, { signal });
	if (!res.ok || !res.body) throw new Error(`다운로드 실패 (HTTP ${res.status})`);
	const total = Number(res.headers.get('content-length')) || expectedSize;
	const buf = new Uint8Array(total);
	let loaded = 0;
	const reader = res.body.getReader();
	let chunks: Uint8Array[] | null = null; // 크기를 넘으면(예상 밖) 이어 붙이기로 전환
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (!chunks && loaded + value.length <= total) buf.set(value, loaded);
		else {
			chunks ??= [buf.slice(0, loaded)];
			chunks.push(value);
		}
		loaded += value.length;
		kick();
		onProgress({ loaded, total });
	}
	let data = chunks ? new Uint8Array(loaded) : buf.subarray(0, loaded);
	if (chunks) {
		let off = 0;
		for (const c of chunks) {
			data.set(c, off);
			off += c.length;
		}
	}
	const digest = toHex(sha256(data));
	if (digest !== expectedSha256) throw new Error('파일 무결성 검사 실패 — 받은 모델이 예상과 다릅니다. 다시 시도하세요.');
	if (data.byteOffset !== 0 || data.byteLength !== data.buffer.byteLength) data = data.slice();
	return data.buffer as ArrayBuffer;
}
