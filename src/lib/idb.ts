/**
 * IndexedDB 의 저장소(object store) 하나를 키-값처럼 쓰는 얇은 감싸개.
 * 부를 때마다 열고 거래가 끝나면 닫는다 (탭이 여러 개여도 버전 올리기를 막지 않게).
 */
export function idbStore(dbName: string, storeName: string) {
	const open = (): Promise<IDBDatabase> =>
		new Promise((res, rej) => {
			const req = indexedDB.open(dbName, 1);
			req.onupgradeneeded = () => req.result.createObjectStore(storeName);
			req.onsuccess = () => res(req.result);
			req.onerror = () => rej(req.error);
		});

	const tx = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
		open().then(
			(db) =>
				new Promise<T>((res, rej) => {
					const t = db.transaction(storeName, mode);
					const req = fn(t.objectStore(storeName));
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

	return {
		get: <T>(key: IDBValidKey) => tx<T | undefined>('readonly', (s) => s.get(key)),
		put: (key: IDBValidKey, value: unknown) => tx('readwrite', (s) => s.put(value, key)).then(() => undefined),
		delete: (key: IDBValidKey) => tx('readwrite', (s) => s.delete(key)),
		keys: () => tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys())
	};
}
