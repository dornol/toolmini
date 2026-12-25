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
	const type = downloadType(name, blob.type);
	const url = URL.createObjectURL(type === blob.type ? blob : new Blob([blob], { type }));
	saveUrl(url, name);
	setTimeout(() => URL.revokeObjectURL(url), REVOKE_MS);
}

/**
 * 내려받을 때 쓸 형식. 확장자 없는 이름(id_rsa·.htpasswd·.env, 앞 점은 확장자로 치지 않음)을 text/* 로 받으면
 * Chromium 이 .txt 를 붙인다 (htpasswd.txt·env.txt, Firefox·WebKit 은 안 붙임). 그런 이름은 형식을 넘겨도 octet-stream 으로.
 * 세 브라우저 모두 앞 점은 뗀다 (.htpasswd → htpasswd): 피할 수 없어 화면이 이름을 바꾸라고 알린다 (HIDDEN_NOTE)
 */
export function downloadType(name: string, type: string): string {
	const bare = !/\.[A-Za-z0-9]+$/.test(name.replace(/^\.+/, ''));
	return bare && /^text\//i.test(type) ? 'application/octet-stream' : type;
}

/** 앞에 점이 있는 파일(.htpasswd·.env)을 받을 때 알릴 말 */
export const hiddenNote = (name: string) => (name.startsWith('.') ? `브라우저가 앞의 점을 떼고 받습니다: 받은 파일 이름을 ${name} 로 바꾸세요` : '');

/** 글·바이트를 파일로 (형식은 saveBlob 이 downloadType 으로 고친다) */
export function saveFile(data: BlobPart, name: string, type = 'application/octet-stream'): void {
	saveBlob(new Blob([data], { type }), name);
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob | null> {
	return new Promise((res) => c.toBlob(res, type, quality));
}
