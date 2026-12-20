/**
 * CSS 색 파싱·변환 (CSS Color 4) 과 WCAG 대비 계산.
 * 내부 표현은 sRGB 채널(0~1, 범위 밖 값 허용) + 알파. 변환 행렬은 CSS Color 4 명세의 예제 코드 값.
 */

export type Rgb = { r: number; g: number; b: number; alpha: number };
type V3 = [number, number, number];

export class ColorError extends Error {}

// ── 행렬 ──
const mul = (m: number[][], v: V3): V3 => [
	m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
	m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
	m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]
];
const SRGB_TO_XYZ = [
	[0.41239079926595934, 0.357584339383878, 0.1804807884018343],
	[0.21263900587151027, 0.715168678767756, 0.07219231536073371],
	[0.01933081871559182, 0.11919477979462598, 0.9505321522496607]
];
const XYZ_TO_SRGB = [
	[3.2409699419045226, -1.537383177570094, -0.4986107602930034],
	[-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
	[0.05563007969699366, -0.20397695888897652, 1.0569715142428786]
];
const P3_TO_XYZ = [
	[0.4865709486482162, 0.26566769316909306, 0.1982172852343625],
	[0.2289745640697488, 0.6917385218365064, 0.079286914093745],
	[0, 0.04511338185890264, 1.043944368900976]
];
const XYZ_TO_P3 = [
	[2.493496911941425, -0.9313836179191239, -0.40271078445071684],
	[-0.8294889695615747, 1.7626640603183463, 0.023624685841943577],
	[0.03584583024378447, -0.07617238926804182, 0.9568845240076872]
];
const D65_TO_D50 = [
	[1.0479297925449969, 0.022946870601609652, -0.05019226628920524],
	[0.02962780877005599, 0.9904344267538799, -0.017073799063418826],
	[-0.009243040646204504, 0.015055191490298152, 0.7518742814281371]
];
const D50_TO_D65 = [
	[0.955473421488075, -0.02309845494876471, 0.06325924320057072],
	[-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
	[0.012314014864481998, -0.020507649298898964, 1.330365926242124]
];
const XYZ_TO_LMS = [
	[0.819022437996703, 0.3619062600528904, -0.1288737815209879],
	[0.0329836539323885, 0.9292868615863434, 0.0361446663506424],
	[0.0481771893596242, 0.2642395317527308, 0.6335478284694309]
];
const LMS_TO_OKLAB = [
	[0.210454268309314, 0.7936177747023054, -0.0040720430116193],
	[1.9779985324311684, -2.42859224204858, 0.450593709617411],
	[0.0259040424655478, 0.7827717124575296, -0.8086757549230774]
];
const OKLAB_TO_LMS = [
	[1, 0.3963377773761749, 0.2158037573099136],
	[1, -0.1055613458156586, -0.0638541728258133],
	[1, -0.0894841775298119, -1.2914855480194092]
];
const LMS_TO_XYZ = [
	[1.2268798758459243, -0.5578149944602171, 0.2813910456659647],
	[-0.0405757452148008, 1.112286803280317, -0.0717110580655164],
	[-0.0763729366746601, -0.4214933324022432, 1.5869240198367816]
];
const D50: V3 = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

// ── 전달 함수 ──
const toLinear = (c: number) => {
	const a = Math.abs(c);
	return a <= 0.04045 ? c / 12.92 : Math.sign(c) * ((a + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (c: number) => {
	const a = Math.abs(c);
	return a > 0.0031308 ? Math.sign(c) * (1.055 * a ** (1 / 2.4) - 0.055) : 12.92 * c;
};

const rgbV = (c: Rgb): V3 => [c.r, c.g, c.b];
const fromV = (v: V3, alpha = 1): Rgb => ({ r: v[0], g: v[1], b: v[2], alpha });

export const toXyz = (c: Rgb): V3 => mul(SRGB_TO_XYZ, rgbV(c).map(toLinear) as V3);
export const fromXyz = (xyz: V3, alpha = 1): Rgb => fromV(mul(XYZ_TO_SRGB, xyz).map(fromLinear) as V3, alpha);

export function toOklab(c: Rgb): V3 {
	const lms = mul(XYZ_TO_LMS, toXyz(c)).map(Math.cbrt) as V3;
	return mul(LMS_TO_OKLAB, lms);
}
export function fromOklab(lab: V3, alpha = 1): Rgb {
	const lms = mul(OKLAB_TO_LMS, lab).map((x) => x ** 3) as V3;
	return fromXyz(mul(LMS_TO_XYZ, lms), alpha);
}

const E = 216 / 24389,
	K = 24389 / 27;
export function toLab(c: Rgb): V3 {
	const xyz = mul(D65_TO_D50, toXyz(c));
	const f = xyz.map((v, i) => {
		const x = v / D50[i];
		return x > E ? Math.cbrt(x) : (K * x + 16) / 116;
	});
	return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
}
export function fromLab(lab: V3, alpha = 1): Rgb {
	const [L, a, b] = lab;
	const f1 = (L + 16) / 116,
		f0 = a / 500 + f1,
		f2 = f1 - b / 200;
	const xyz: V3 = [
		(f0 ** 3 > E ? f0 ** 3 : (116 * f0 - 16) / K) * D50[0],
		(L > K * E ? ((L + 16) / 116) ** 3 : L / K) * D50[1],
		(f2 ** 3 > E ? f2 ** 3 : (116 * f2 - 16) / K) * D50[2]
	];
	return fromXyz(mul(D50_TO_D65, xyz), alpha);
}

const toPolar = ([l, a, b]: V3): V3 => {
	const c = Math.hypot(a, b);
	let h = (Math.atan2(b, a) * 180) / Math.PI;
	if (h < 0) h += 360;
	return [l, c, h];
};
const fromPolar = ([l, c, h]: V3): V3 => [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
export const toOklch = (c: Rgb) => toPolar(toOklab(c));
export const fromOklch = (v: V3, alpha = 1) => fromOklab(fromPolar(v), alpha);
export const toLch = (c: Rgb) => toPolar(toLab(c));
export const fromLch = (v: V3, alpha = 1) => fromLab(fromPolar(v), alpha);

export function toP3(c: Rgb): V3 {
	return mul(XYZ_TO_P3, toXyz(c)).map(fromLinear) as V3;
}
export function fromP3(v: V3, alpha = 1): Rgb {
	return fromXyz(mul(P3_TO_XYZ, v.map(toLinear) as V3), alpha);
}

export function toHsl(c: Rgb): V3 {
	const { r, g, b } = c;
	const max = Math.max(r, g, b),
		min = Math.min(r, g, b);
	const l = (max + min) / 2;
	const d = max - min;
	let h = 0,
		s = 0;
	if (d !== 0) {
		s = l === 0 || l === 1 ? 0 : (max - l) / Math.min(l, 1 - l);
		if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
		h *= 60;
	}
	return [h, s * 100, l * 100];
}
export function fromHsl([h, s, l]: V3, alpha = 1): Rgb {
	// 음수 각도(-90deg = 270deg): JS 의 % 는 음수를 남기므로 CSS 명세 예제처럼 먼저 0~360 으로
	h = ((h % 360) + 360) % 360;
	s /= 100;
	l /= 100;
	const f = (n: number) => {
		const k = (n + h / 30) % 12;
		return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
	};
	return { r: f(0), g: f(8), b: f(4), alpha };
}
export function toHwb(c: Rgb): V3 {
	const h = toHsl(c)[0];
	return [h, Math.min(c.r, c.g, c.b) * 100, (1 - Math.max(c.r, c.g, c.b)) * 100];
}
export function fromHwb([h, w, bl]: V3, alpha = 1): Rgb {
	w /= 100;
	bl /= 100;
	if (w + bl >= 1) {
		const g = w / (w + bl);
		return { r: g, g, b: g, alpha };
	}
	const base = fromHsl([h, 100, 50]);
	const f = (x: number) => x * (1 - w - bl) + w;
	return { r: f(base.r), g: f(base.g), b: f(base.b), alpha };
}

// ── 이름 있는 색 (CSS Color 4, 148개) ──
const NAMED_RAW =
	'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32';
export const NAMED: Record<string, string> = {};
{
	const t = NAMED_RAW.split(' ');
	for (let i = 0; i < t.length; i += 2) NAMED[t[i]] = t[i + 1];
}

// ── 파싱 ──

function hexToRgb(h: string): Rgb {
	let s = h;
	if (s.length === 3 || s.length === 4) s = [...s].map((c) => c + c).join('');
	if (s.length !== 6 && s.length !== 8) throw new ColorError(`HEX는 3·4·6·8자리입니다: #${h}`);
	const n = (i: number) => parseInt(s.slice(i, i + 2), 16) / 255;
	return { r: n(0), g: n(2), b: n(4), alpha: s.length === 8 ? n(6) : 1 };
}

/** 인자 하나: 숫자, 퍼센트, 각도(deg/rad/grad/turn), none */
type Arg = { v: number; unit: '' | '%' | 'deg' | 'none' };
function parseArg(t: string): Arg {
	if (t === 'none') return { v: 0, unit: 'none' };
	const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|rad|grad|turn)?$/i.exec(t);
	if (!m) throw new ColorError(`알 수 없는 값 "${t}"`);
	const v = parseFloat(m[1]);
	const u = (m[2] ?? '').toLowerCase();
	if (u === 'rad') return { v: (v * 180) / Math.PI, unit: 'deg' };
	if (u === 'grad') return { v: v * 0.9, unit: 'deg' };
	if (u === 'turn') return { v: v * 360, unit: 'deg' };
	return { v, unit: u as Arg['unit'] };
}

function splitArgs(body: string): { args: Arg[]; alpha: number } {
	let main = body.trim();
	let alpha = 1;
	let slash = main.lastIndexOf('/');
	let parts: string[];
	if (main.includes(',')) {
		// 옛 문법: rgb(1, 2, 3) / rgba(1, 2, 3, .5)
		parts = main.split(',').map((s) => s.trim());
		if (parts.length === 4) {
			const a = parseArg(parts.pop()!);
			alpha = a.unit === '%' ? a.v / 100 : a.v;
		}
		slash = -1;
	} else {
		if (slash >= 0) {
			const a = parseArg(main.slice(slash + 1).trim());
			alpha = a.unit === '%' ? a.v / 100 : a.unit === 'none' ? 0 : a.v;
			main = main.slice(0, slash);
		}
		parts = main.trim().split(/\s+/);
	}
	if (parts.length !== 3) throw new ColorError(`값이 세 개여야 합니다 (지금 ${parts.length}개)`);
	return { args: parts.map(parseArg), alpha: Math.max(0, Math.min(1, alpha)) };
}

/** 퍼센트를 지정한 기준값으로 */
const pct = (a: Arg, ref: number) => (a.unit === '%' ? (a.v / 100) * ref : a.v);

export type Parsed = { rgb: Rgb; from: string };

export function parse(input: string): Parsed {
	const s = input.trim().toLowerCase().replace(/;$/, '');
	if (!s) throw new ColorError('색이 비어 있습니다');
	if (s === 'transparent') return { rgb: { r: 0, g: 0, b: 0, alpha: 0 }, from: 'named' };
	if (NAMED[s]) return { rgb: hexToRgb(NAMED[s]), from: 'named' };
	let m = /^#?([0-9a-f]{3,8})$/.exec(s);
	if (m) return { rgb: hexToRgb(m[1]), from: 'hex' };
	// 0xAARRGGBB (Android·Flutter)
	m = /^0x([0-9a-f]{8})$/.exec(s);
	if (m) {
		const h = m[1];
		return { rgb: hexToRgb(h.slice(2) + h.slice(0, 2)), from: 'argb' };
	}
	m = /^([a-z-]+)\((.*)\)$/.exec(s);
	if (!m) {
		// "12, 34, 56" 처럼 숫자 세 개만
		if (/^\d+\s*[,\s]\s*\d+\s*[,\s]\s*\d+$/.test(s)) return parse(`rgb(${s.includes(',') ? s : s.split(/\s+/).join(' ')})`);
		throw new ColorError(`알 수 없는 색 형식입니다: ${input.trim()}`);
	}
	const fn = m[1];
	if (fn === 'color') {
		const t = m[2].trim().split(/\s+/);
		const space = t.shift();
		const { args, alpha } = splitArgs(t.join(' '));
		const v = args.map((a) => pct(a, 1)) as V3;
		if (space === 'srgb') return { rgb: fromV(v, alpha), from: 'color' };
		if (space === 'srgb-linear') return { rgb: fromV(v.map(fromLinear) as V3, alpha), from: 'color' };
		if (space === 'display-p3') return { rgb: fromP3(v, alpha), from: 'p3' };
		throw new ColorError(`지원하지 않는 색 공간 ${space} (srgb, srgb-linear, display-p3)`);
	}
	const { args, alpha } = splitArgs(m[2]);
	const [a, b, c] = args;
	switch (fn) {
		case 'rgb':
		case 'rgba':
			return { rgb: fromV([pct(a, 255) / 255, pct(b, 255) / 255, pct(c, 255) / 255], alpha), from: 'rgb' };
		case 'hsl':
		case 'hsla':
			return { rgb: fromHsl([a.v, b.v, c.v], alpha), from: 'hsl' };
		case 'hwb':
			return { rgb: fromHwb([a.v, b.v, c.v], alpha), from: 'hwb' };
		case 'lab':
			return { rgb: fromLab([pct(a, 100), pct(b, 125), pct(c, 125)], alpha), from: 'lab' };
		case 'lch':
			return { rgb: fromLch([pct(a, 100), pct(b, 150), c.v], alpha), from: 'lch' };
		case 'oklab':
			return { rgb: fromOklab([pct(a, 1), pct(b, 0.4), pct(c, 0.4)], alpha), from: 'oklab' };
		case 'oklch':
			return { rgb: fromOklch([pct(a, 1), pct(b, 0.4), c.v], alpha), from: 'oklch' };
	}
	throw new ColorError(`알 수 없는 함수 ${fn}()`);
}

// ── 색역 ──

const EPS = 1e-6;
export const inGamut = (c: Rgb) => [c.r, c.g, c.b].every((x) => x >= -EPS && x <= 1 + EPS);
export const inP3 = (c: Rgb) => toP3(c).every((x) => x >= -EPS && x <= 1 + EPS);
const clip = (c: Rgb): Rgb => ({ r: clamp01(c.r), g: clamp01(c.g), b: clamp01(c.b), alpha: c.alpha });
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function deltaEOK(a: Rgb, b: Rgb) {
	const x = toOklab(a),
		y = toOklab(b);
	return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** CSS Color 4 §13.2 gamut mapping: OKLCH 채도를 줄여 sRGB 안으로 (명도·색상 유지) */
export function toGamut(c: Rgb): Rgb {
	if (inGamut(c)) return clip(c);
	const [L, C, H] = toOklch(c);
	if (L >= 1) return { r: 1, g: 1, b: 1, alpha: c.alpha };
	if (L <= 0) return { r: 0, g: 0, b: 0, alpha: c.alpha };
	const JND = 0.02;
	let lo = 0,
		hi = C,
		minInGamut = true;
	let current = fromOklch([L, C, H], c.alpha);
	let clipped = clip(current);
	if (deltaEOK(clipped, current) < JND) return clipped;
	while (hi - lo > 0.0001) {
		const chroma = (lo + hi) / 2;
		current = fromOklch([L, chroma, H], c.alpha);
		if (minInGamut && inGamut(current)) {
			lo = chroma;
			continue;
		}
		clipped = clip(current);
		const e = deltaEOK(clipped, current);
		if (e < JND) {
			if (JND - e < 0.0001) return clipped;
			minInGamut = false;
			lo = chroma;
		} else hi = chroma;
	}
	return clipped;
}

// ── 출력 ──

const r = (x: number, d: number) => {
	const v = Number(x.toFixed(d));
	return Object.is(v, -0) ? 0 : v;
};
const to255 = (x: number) => Math.round(clamp01(x) * 255);
const hex2 = (x: number) => to255(x).toString(16).padStart(2, '0');
const alphaPart = (a: number) => (a < 1 ? ` / ${r(a * 100, 1)}%` : '');
const hue = (h: number, c: number) => (c < 1e-4 ? 0 : r(h, 2));

export function toHex(c: Rgb, alpha = true): string {
	const g = toGamut(c);
	return '#' + hex2(g.r) + hex2(g.g) + hex2(g.b) + (alpha && c.alpha < 1 ? hex2(c.alpha) : '');
}

export type Format = { key: string; label: string; value: string; note?: string };

export function formats(c: Rgb): Format[] {
	const g = toGamut(c);
	const [h, s, l] = toHsl(g);
	const [hh, w, bl] = toHwb(g);
	const ok = toOklch(c);
	const oklab = toOklab(c);
	const lab = toLab(c);
	const lch = toLch(c);
	const p3 = toP3(c);
	const R = to255(g.r),
		G = to255(g.g),
		B = to255(g.b),
		A = to255(c.alpha);
	const argb = (A.toString(16).padStart(2, '0') + toHex(g, false).slice(1)).toUpperCase();
	const sat = s < 1e-4 ? 0 : s;
	return [
		{ key: 'hex', label: 'HEX', value: toHex(c) },
		{ key: 'rgb', label: 'RGB', value: `rgb(${R} ${G} ${B}${alphaPart(c.alpha)})` },
		{ key: 'rgb-legacy', label: 'RGB (쉼표)', value: c.alpha < 1 ? `rgba(${R}, ${G}, ${B}, ${r(c.alpha, 3)})` : `rgb(${R}, ${G}, ${B})` },
		{ key: 'hsl', label: 'HSL', value: `hsl(${hue(h, sat)} ${r(sat, 1)}% ${r(l, 1)}%${alphaPart(c.alpha)})` },
		{ key: 'hwb', label: 'HWB', value: `hwb(${hue(hh, sat)} ${r(w, 1)}% ${r(bl, 1)}%${alphaPart(c.alpha)})` },
		{ key: 'oklch', label: 'OKLCH', value: `oklch(${r(ok[0] * 100, 2)}% ${r(ok[1], 4)} ${hue(ok[2], ok[1])}${alphaPart(c.alpha)})`, note: '명도가 사람 눈에 고르게 느껴지는 공간 — 팔레트·테마 작업에 좋습니다' },
		{ key: 'oklab', label: 'OKLab', value: `oklab(${r(oklab[0] * 100, 2)}% ${r(oklab[1], 4)} ${r(oklab[2], 4)}${alphaPart(c.alpha)})` },
		{ key: 'lab', label: 'CIE Lab', value: `lab(${r(lab[0], 2)}% ${r(lab[1], 2)} ${r(lab[2], 2)}${alphaPart(c.alpha)})` },
		{ key: 'lch', label: 'CIE LCH', value: `lch(${r(lch[0], 2)}% ${r(lch[1], 2)} ${hue(lch[2], lch[1])}${alphaPart(c.alpha)})` },
		{ key: 'p3', label: 'Display P3', value: `color(display-p3 ${r(p3[0], 4)} ${r(p3[1], 4)} ${r(p3[2], 4)}${alphaPart(c.alpha)})` },
		{ key: 'java', label: 'Java (AWT)', value: c.alpha < 1 ? `new Color(${R}, ${G}, ${B}, ${A})` : `new Color(${R}, ${G}, ${B})` },
		{ key: 'argb', label: 'Android · Flutter', value: `0x${argb}`, note: 'ARGB 순서 (알파가 맨 앞)' },
		{ key: 'swift', label: 'SwiftUI', value: `Color(red: ${r(g.r, 3)}, green: ${r(g.g, 3)}, blue: ${r(g.b, 3)}${c.alpha < 1 ? `, opacity: ${r(c.alpha, 3)}` : ''})` }
	];
}

export function nearestNamed(c: Rgb): { name: string; distance: number } {
	let best = { name: '', distance: Infinity };
	for (const [name, hex] of Object.entries(NAMED)) {
		const d = deltaEOK(c, hexToRgb(hex));
		if (d < best.distance) best = { name, distance: d };
	}
	return best;
}

// ── WCAG 대비 ──

/** 앞 색을 뒤 색 위에 알파 합성 (뒤 색이 반투명이면 흰 배경 위에 먼저 합성) */
export function composite(fg: Rgb, bg: Rgb): Rgb {
	const base = bg.alpha < 1 ? composite(bg, { r: 1, g: 1, b: 1, alpha: 1 }) : bg;
	const a = fg.alpha;
	return { r: fg.r * a + base.r * (1 - a), g: fg.g * a + base.g * (1 - a), b: fg.b * a + base.b * (1 - a), alpha: 1 };
}

export function luminance(c: Rgb): number {
	const g = toGamut(c);
	// WCAG는 8비트 sRGB 값으로 계산한다
	const lin = (x: number) => toLinear(to255(x) / 255);
	return 0.2126 * lin(g.r) + 0.7152 * lin(g.g) + 0.0722 * lin(g.b);
}

export function contrast(fg: Rgb, bg: Rgb): number {
	const base = bg.alpha < 1 ? composite(bg, { r: 1, g: 1, b: 1, alpha: 1 }) : bg;
	const f = luminance(composite(fg, base));
	const b = luminance(base);
	const [hi, lo] = f > b ? [f, b] : [b, f];
	return (hi + 0.05) / (lo + 0.05);
}

/** 대비 기준을 넘는 가장 가까운 앞 색 (OKLCH 명도만 바꿔서, 어둡게/밝게 각각) */
export function suggest(fg: Rgb, bg: Rgb, target: number): { darker: Rgb | null; lighter: Rgb | null } {
	const [, C, H] = toOklch(fg);
	const at = (L: number) => toGamut(fromOklch([L, C, H], fg.alpha));
	const L0 = toOklch(fg)[0];
	const search = (towards: 0 | 1): Rgb | null => {
		if (contrast(at(towards), bg) < target) return null;
		let lo = L0,
			hi: number = towards; // lo: 기준 미달 쪽, hi: 통과 쪽
		for (let i = 0; i < 30; i++) {
			const mid = (lo + hi) / 2;
			if (contrast(at(mid), bg) >= target) hi = mid;
			else lo = mid;
		}
		// 8비트 반올림 뒤에도 통과하도록 HEX로 고정해 확인
		let c = parse(toHex(at(hi))).rgb;
		for (let step = 0; contrast(c, bg) < target && step < 20; step++) {
			hi += towards === 0 ? -0.002 : 0.002;
			c = parse(toHex(at(hi))).rgb;
		}
		return c;
	};
	return { darker: search(0), lighter: search(1) };
}

/** OKLCH 명도 단계로 만든 팔레트 (50~950) */
export function scale(c: Rgb): { step: number; color: Rgb }[] {
	const [, C, H] = toOklch(c);
	const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
	const L = [0.97, 0.93, 0.87, 0.79, 0.7, 0.62, 0.54, 0.46, 0.38, 0.3, 0.22];
	// 아주 밝거나 어두운 단계는 채도를 줄여야 자연스럽다
	const k = [0.25, 0.4, 0.6, 0.8, 0.95, 1, 1, 0.95, 0.85, 0.75, 0.6];
	return steps.map((step, i) => ({ step, color: toGamut(fromOklch([L[i], C * k[i], H])) }));
}
