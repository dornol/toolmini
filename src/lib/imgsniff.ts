// 그림 파일 종류를 앞부분 바이트로 (확장자를 믿지 않는다). 홈 화면도 쓰므로 인코더와 따로 둔다
export function sniffImage(b: Uint8Array): string | null {
	const s = (i: number, t: string) => [...t].every((c, k) => b[i + k] === c.charCodeAt(0));
	if (b.length >= 8 && b[0] === 0x89 && s(1, 'PNG')) return 'png';
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
	if (s(0, 'GIF8')) return 'gif';
	if (s(0, 'BM')) return 'bmp';
	if (s(0, 'RIFF') && s(8, 'WEBP')) return 'webp';
	if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'ico';
	if (s(4, 'ftyp') && (s(8, 'avif') || s(8, 'avis'))) return 'avif';
	if (s(4, 'ftyp') && /^(heic|heix|mif1|msf1)$/.test(String.fromCharCode(...b.subarray(8, 12)))) return 'heic';
	if (s(0, 'II*\0') || s(0, 'MM\0*')) return 'tiff';
	return null;
}
