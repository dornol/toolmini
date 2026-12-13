/**
 * 파일로 내려받기 · canvas → Blob.
 * 객체 URL 을 click() 직후에 해제하면 일부 브라우저(Firefox·Safari)는 내려받기를 시작하기 전에 URL 이 사라져 실패한다.
 * 그래서 조금 기다렸다가 해제한다.
 */
const REVOKE_MS = 10_000;

/** 이미 있는 주소(data: URL, 미리보기에 쓰는 blob: URL 등)를 파일로 받기. 주소는 해제하지 않는다 */
export function saveUrl(href: string, name: string): void {
	const a = document.createElement('a');
	a.href = href;
	a.download = name;
	a.click();
}

export function saveBlob(blob: Blob, name: string): void {
	const url = URL.createObjectURL(blob);
	saveUrl(url, name);
	setTimeout(() => URL.revokeObjectURL(url), REVOKE_MS);
}

/**
 * 글·바이트를 파일로. 기본 형식이 octet-stream 인 까닭: text/plain 으로 받으면
 * 확장자 없는 id_rsa 같은 파일 이름에 브라우저가 .txt 를 붙인다.
 */
export function saveFile(data: BlobPart, name: string, type = 'application/octet-stream'): void {
	saveBlob(new Blob([data], { type }), name);
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob | null> {
	return new Promise((res) => c.toBlob(res, type, quality));
}
