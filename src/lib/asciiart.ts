/**
 * ASCII 아트 (/ascii 의 「ASCII 아트」 탭)
 *  - 글자 배너: 직접 그린 5줄 글꼴 (A-Z 0-9 와 자주 쓰는 기호). Spring Boot banner.txt·주석 머리말용
 *  - 그림 → 글자: 투명한 곳은 흰 배경에 합성, 밝기는 ITU-R 601 (Pillow alpha_composite → convert('L')), Pillow Image.BOX 와 같은 셈으로 줄여 글자 단계로.
 *    점자(⣿) 모드는 칸 하나에 2×4 점. tests/fixtures/asciiart 에서 Pillow 결과와 맞춘다
 */

// ── 글자 배너 ──

const G = (s: string) => s.split('|');
/** 5줄 글꼴: # 은 칠하는 곳 */
export const FONT: Record<string, string[]> = {
	A: G(' ### |#   #|#####|#   #|#   #'),
	B: G('#### |#   #|#### |#   #|#### '),
	C: G(' ####|#    |#    |#    | ####'),
	D: G('#### |#   #|#   #|#   #|#### '),
	E: G('#####|#    |#### |#    |#####'),
	F: G('#####|#    |#### |#    |#    '),
	G: G(' ####|#    |#  ##|#   #| ### '),
	H: G('#   #|#   #|#####|#   #|#   #'),
	I: G('###| # | # | # |###'),
	J: G('  ###|   # |   # |#  # | ##  '),
	K: G('#   #|#  # |###  |#  # |#   #'),
	L: G('#    |#    |#    |#    |#####'),
	M: G('#   #|## ##|# # #|#   #|#   #'),
	N: G('#   #|##  #|# # #|#  ##|#   #'),
	O: G(' ### |#   #|#   #|#   #| ### '),
	P: G('#### |#   #|#### |#    |#    '),
	Q: G(' ### |#   #|# # #|#  # | ## #'),
	R: G('#### |#   #|#### |#  # |#   #'),
	S: G(' ####|#    | ### |    #|#### '),
	T: G('#####|  #  |  #  |  #  |  #  '),
	U: G('#   #|#   #|#   #|#   #| ### '),
	V: G('#   #|#   #|#   #| # # |  #  '),
	W: G('#   #|#   #|# # #|## ##|#   #'),
	X: G('#   #| # # |  #  | # # |#   #'),
	Y: G('#   #| # # |  #  |  #  |  #  '),
	Z: G('#####|   # |  #  | #   |#####'),
	'0': G(' ### |#  ##|# # #|##  #| ### '),
	'1': G(' # |## | # | # |###'),
	'2': G(' ### |#   #|  ## | #   |#####'),
	'3': G('#### |    #| ### |    #|#### '),
	'4': G('#   #|#   #|#####|    #|    #'),
	'5': G('#####|#    |#### |    #|#### '),
	'6': G(' ### |#    |#### |#   #| ### '),
	'7': G('#####|    #|   # |  #  |  #  '),
	'8': G(' ### |#   #| ### |#   #| ### '),
	'9': G(' ### |#   #| ####|    #| ### '),
	' ': G('   |   |   |   |   '),
	'.': G(' | | | |#'),
	',': G('  |  |  | #|# '),
	'!': G('#|#|#| |#'),
	'?': G(' ### |#   #|  ## |     |  #  '),
	'-': G('    |    |####|    |    '),
	_: G('    |    |    |    |####'),
	':': G(' |#| |#| '),
	';': G('  | #|  | #|# '),
	'/': G('    #|   # |  #  | #   |#    '),
	'\\': G('#    | #   |  #  |   # |    #'),
	'(': G(' #|# |# |# | #'),
	')': G('# | #| #| #|# '),
	'[': G('##|# |# |# |##'),
	']': G('##| #| #| #|##'),
	'+': G('     |  #  |#####|  #  |     '),
	'=': G('    |####|    |####|    '),
	'<': G('  #| # |#  | # |  #'),
	'>': G('#  | # |  #| # |#  '),
	"'": G('#|#|#| | '),
	'"': G('# #|# #|   |   |   '),
	'#': G(' # # |#####| # # |#####| # # '),
	'*': G('     |# # #| ### |# # #|     '),
	'%': G('##  #|## # |  #  | # ##|#  ##'),
	'$': G(' ####|# #  | ### |  # #|#### '),
	'&': G(' ##  |#  # | ## #|#  # | ## #'),
	'@': G(' ### |# ###|# # #|# ###| ### '),
	'^': G('  #  | # # |#   #|     |     '),
	'~': G('     | #   |# # #|   # |     '),
	'|': G('#|#|#|#|#'),
	'`': G('# | #|  |  |  ')
};
export const FONT_HEIGHT = 5;

export type BannerOptions = {
	/** 칠할 글자: █, #, 또는 'self' (그 글자 자체로) */
	fill: string;
	/** 글자 사이 빈칸 수 */
	gap: number;
	/** 줄마다 앞에 붙일 것: '', '// ', '# ', '-- ', ' * ' */
	prefix: string;
};
export const DEFAULT_BANNER: BannerOptions = { fill: '█', gap: 1, prefix: '' };

/** 글자 배너. 글꼴에 없는 글자(한글 등)는 ? 로 그리고 unsupported 에 모은다 */
export function banner(text: string, o: BannerOptions = DEFAULT_BANNER): { text: string; unsupported: string[]; width: number } {
	const unsupported = new Set<string>();
	const blocks: string[] = [];
	let width = 0;
	if (!text) return { text: '', unsupported: [], width: 0 };
	for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
		// 빈 줄은 빈 줄 하나로
		if (!line) {
			blocks.push(o.prefix.replace(/\s+$/, ''));
			continue;
		}
		const rows = Array.from({ length: FONT_HEIGHT }, () => '');
		[...line].forEach((ch, i) => {
			const key = ch.toUpperCase();
			let g = FONT[key];
			if (!g) {
				unsupported.add(ch);
				g = FONT['?'];
			}
			const fill = o.fill === 'self' ? (FONT[key] && ch !== ' ' ? key : '?') : o.fill || '#';
			for (let r = 0; r < FONT_HEIGHT; r++) rows[r] += (i ? ' '.repeat(Math.max(0, o.gap)) : '') + g[r].replace(/#/g, fill);
		});
		const trimmed = rows.map((r) => r.replace(/\s+$/, ''));
		width = Math.max(width, ...trimmed.map((r) => [...r].length));
		blocks.push(trimmed.map((r) => (o.prefix + r).replace(/\s+$/, '')).join('\n'));
	}
	return { text: blocks.join('\n' + o.prefix.replace(/\s+$/, '') + '\n'), unsupported: [...unsupported], width };
}

/** 배너를 다시 글자로 읽는다 (fill 이 한 글자이고 gap ≥ 1 일 때). 시험·되읽기용 */
export function readBanner(art: string, fill = '█', gap = 1): string {
	const rows = art.split('\n');
	if (rows.length !== FONT_HEIGHT) throw new Error(`배너는 ${FONT_HEIGHT}줄이어야 합니다`);
	const grid = rows.map((r) => [...r].map((c) => (c === fill ? '#' : ' ')));
	const width = Math.max(...grid.map((r) => r.length));
	const col = (x: number) => grid.map((r) => r[x] ?? ' ').join('');
	const glyphs = Object.entries(FONT).filter(([k]) => k !== ' ');
	let out = '';
	let x = 0;
	while (x < width) {
		// 글자 사이 간격, 공백 글자(3칸 + 앞뒤 간격)
		let blank = 0;
		while (x < width && col(x).trim() === '') blank++, x++;
		if (x >= width) break;
		if (out && blank >= 3 + 2 * gap) out += ' ';
		const found = glyphs
			.map(([k, g]) => [k, g] as const)
			.filter(([, g]) => g.every((row, r) => [...row].every((c, i) => c === (grid[r][x + i] ?? ' '))) && (x + g[0].length >= width || col(x + g[0].length).trim() === ''))
			.sort((a, b) => b[1][0].length - a[1][0].length)[0];
		if (!found) throw new Error(`${x}번째 칸을 읽지 못했습니다`);
		out += found[0];
		x += found[1][0].length;
	}
	return out;
}

// ── 그림 → 글자 ──

export type Ramp = 'standard' | 'blocks' | 'detailed' | 'braille';
/** 어두운 → 밝은 순 */
export const RAMPS: Record<Exclude<Ramp, 'braille'>, string> = {
	standard: '@%#*+=-:. ',
	blocks: '█▓▒░ ',
	// Paul Bourke 의 70단계
	detailed: '$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,"^`\'. '
};

/** Pillow convert('L') 과 같은 밝기 (L = R·299/1000 + G·587/1000 + B·114/1000, 16비트 고정소수점 반올림) */
export const luma = (r: number, g: number, b: number) => (r * 19595 + g * 38470 + b * 7471 + 0x8000) >> 16;

/** Pillow Image.alpha_composite(흰 배경 등 불투명 bg, 그림) 의 정수 셈 (AlphaComposite.c, PRECISION_BITS 7) */
function over(src: number, a: number, dst: number): number {
	if (a === 0) return dst;
	const outa255 = a * 255 + 255 * (255 - a);
	const coef1 = Math.floor((a * 255 * 255 * 128) / outa255);
	const coef2 = 255 * 128 - coef1;
	const t = src * coef1 + dst * coef2 + (0x80 << 7);
	return (((t >> 8) + t) >> 8) >> 7;
}

/** RGBA → 밝기. 투명한 곳은 배경색(bg)에 합성한 뒤 (Pillow alpha_composite → convert('L') 과 같은 값) */
export function grayscale(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, bg = 255): Uint8Array {
	const out = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) {
		const a = rgba[i * 4 + 3];
		out[i] = a === 255 ? luma(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) : luma(over(rgba[i * 4], a, bg), over(rgba[i * 4 + 1], a, bg), over(rgba[i * 4 + 2], a, bg));
	}
	return out;
}

// Pillow Image.resize(…, Image.BOX) 의 8비트 셈 (Resample.c): 칸 중심 ± 반 칸 안에 중심이 든 픽셀을 같은 무게로,
// 무게는 22비트 고정소수점, 가로를 먼저 줄여 8비트로 반올림한 뒤 세로
const PRECISION_BITS = 32 - 8 - 2;
const box = (x: number) => (x > -0.5 && x <= 0.5 ? 1 : 0);
function coeffs(inSize: number, outSize: number): { bounds: [number, number][]; k: number[][] } {
	const scale = inSize / outSize;
	const filterscale = Math.max(scale, 1);
	const support = 0.5 * filterscale;
	const bounds: [number, number][] = [];
	const k: number[][] = [];
	for (let xx = 0; xx < outSize; xx++) {
		const center = (xx + 0.5) * scale;
		const ss = 1 / filterscale;
		let xmin = Math.trunc(center - support + 0.5);
		if (xmin < 0) xmin = 0;
		let xmax = Math.trunc(center + support + 0.5);
		if (xmax > inSize) xmax = inSize;
		xmax -= xmin;
		const w: number[] = [];
		let ww = 0;
		for (let x = 0; x < xmax; x++) ww += w[x] = box((x + xmin - center + 0.5) * ss);
		k.push(w.map((v) => {
			const n = ww ? v / ww : v;
			return Math.trunc(n < 0 ? -0.5 + n * 2 ** PRECISION_BITS : 0.5 + n * 2 ** PRECISION_BITS);
		}));
		bounds.push([xmin, xmax]);
	}
	return { bounds, k };
}
const clip8 = (v: number) => {
	const x = Math.floor(v / 2 ** PRECISION_BITS);
	return x < 0 ? 0 : x > 255 ? 255 : x;
};

/** 밝기 그림을 W×H 로 (Pillow Image.BOX 와 같은 정수 결과) */
export function boxResize(gray: ArrayLike<number>, w: number, h: number, W: number, H: number): Uint8Array {
	let src = Uint8Array.from(gray);
	let cw = w;
	if (W !== w) {
		const { bounds, k } = coeffs(w, W);
		const tmp = new Uint8Array(W * h);
		for (let y = 0; y < h; y++)
			for (let X = 0; X < W; X++) {
				const [x0, n] = bounds[X];
				let ss = 2 ** (PRECISION_BITS - 1);
				for (let x = 0; x < n; x++) ss += src[y * w + x0 + x] * k[X][x];
				tmp[y * W + X] = clip8(ss);
			}
		src = tmp;
		cw = W;
	}
	if (H !== h) {
		const { bounds, k } = coeffs(h, H);
		const tmp = new Uint8Array(cw * H);
		for (let Y = 0; Y < H; Y++) {
			const [y0, n] = bounds[Y];
			for (let X = 0; X < cw; X++) {
				let ss = 2 ** (PRECISION_BITS - 1);
				for (let y = 0; y < n; y++) ss += src[(y0 + y) * cw + X] * k[Y][y];
				tmp[Y * cw + X] = clip8(ss);
			}
		}
		src = tmp;
	}
	return src;
}

export type ArtOptions = { cols: number; ramp: Ramp; invert: boolean; /** 글자 칸 너비 ÷ 높이 (고정폭 글꼴은 약 0.5) */ aspect: number; /** 점자: 이 밝기보다 어두우면 점 */ threshold: number };
export const DEFAULT_ART: ArtOptions = { cols: 80, ramp: 'standard', invert: false, aspect: 0.5, threshold: 128 };

/** 글자 칸 수 (그림 비율을 지키고, 글자 칸이 세로로 긴 만큼 줄 수를 줄인다) */
export function gridSize(w: number, h: number, o: Pick<ArtOptions, 'cols' | 'ramp' | 'aspect'>): { cols: number; rows: number; W: number; H: number } {
	const cols = Math.max(1, Math.min(400, Math.round(o.cols)));
	if (o.ramp === 'braille') {
		// 점 하나는 거의 정사각형: 칸(가로 2점·세로 4점)이 글자 칸(1:2)과 같은 비율
		const rows = Math.max(1, Math.round((h * cols * 2) / w / 4));
		return { cols, rows, W: cols * 2, H: rows * 4 };
	}
	const rows = Math.max(1, Math.round((h * cols * o.aspect) / w));
	return { cols, rows, W: cols, H: rows };
}

/** 밝기(0 검정 ~ 255 흰색) → 단계 글자 */
export function rampChar(v: number, ramp: string, invert: boolean): string {
	const chars = [...ramp];
	const i = Math.min(chars.length - 1, Math.floor((v / 256) * chars.length));
	return chars[invert ? chars.length - 1 - i : i];
}

// 점자 점 번호 → 비트 (⠁=1 ⠂=2 ⠄=4 ⡀=64 / ⠈=8 ⠐=16 ⠠=32 ⢀=128)
const BRAILLE_BITS = [
	[0x01, 0x08],
	[0x02, 0x10],
	[0x04, 0x20],
	[0x40, 0x80]
];

export function imageToAscii(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, o: ArtOptions = DEFAULT_ART): { text: string; cols: number; rows: number; cells: Uint8Array } {
	const { cols, rows, W, H } = gridSize(w, h, o);
	const cells = boxResize(grayscale(rgba, w, h), w, h, W, H);
	const lines: string[] = [];
	for (let r = 0; r < rows; r++) {
		let line = '';
		for (let c = 0; c < cols; c++) {
			if (o.ramp === 'braille') {
				let bits = 0;
				for (let dy = 0; dy < 4; dy++)
					for (let dx = 0; dx < 2; dx++) {
						const v = cells[(r * 4 + dy) * W + c * 2 + dx];
						if (o.invert ? v >= o.threshold : v < o.threshold) bits |= BRAILLE_BITS[dy][dx];
					}
				line += String.fromCharCode(0x2800 + bits);
			} else line += rampChar(cells[r * W + c], RAMPS[o.ramp], o.invert);
		}
		lines.push(o.ramp === 'braille' ? line : line.replace(/\s+$/, ''));
	}
	return { text: lines.join('\n'), cols, rows, cells };
}
