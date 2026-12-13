/**
 * 큰 모델 파일을 IndexedDB에 보관한다.
 * (Cache API는 http 같은 비보안 컨텍스트에서 막혀 있지만 IndexedDB는 동작한다)
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { idbStore } from './idb.js';

const store = idbStore('toolmini-models', 'files');

export const getModel = (key: string) => store.get<ArrayBuffer>(key);
export const putModel = (key: string, data: ArrayBuffer) => store.put(key, data);
export const deleteModel = (key: string) => store.delete(key);
export const listModels = () => store.keys().then((k) => k.map(String));

export const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

export type Progress = { loaded: number; total: number };

/** 커밋을 고정한 주소와 SHA-256 으로 받는 모델 파일 하나 */
export type ModelFile = { id: string; url: string; sha256: string; size: number };
export type EnsureHooks = {
	/** 저장본이 없어 받기 시작할 때 */
	downloading?: () => void;
	progress?: (p: Progress) => void;
	/** 받았지만 저장하지 못했을 때 (다음에 다시 받아야 함). 받은 모델은 그대로 돌려준다 */
	saveFailed?: (message: string) => void;
	signal?: AbortSignal;
};

/** 저장해 둔 모델을 꺼내고, 없으면 받아서(SHA-256 확인) 저장한다 */
export async function ensureModel(m: ModelFile, h: EnsureHooks = {}): Promise<ArrayBuffer> {
	const saved = await getModel(m.id).catch(() => undefined);
	if (saved) return saved;
	h.downloading?.();
	const data = await download(m.url, m.sha256, m.size, (p) => h.progress?.(p), h.signal);
	await putModel(m.id, data).catch(() => h.saveFailed?.('모델을 저장하지 못했습니다 (저장 공간 부족 등). 다음에 다시 받아야 합니다.'));
	return data;
}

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
