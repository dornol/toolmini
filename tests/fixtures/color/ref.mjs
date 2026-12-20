// colorjs.io(CSS Color 명세 편집자들의 구현)로 cases.json 을 해석해 /out/ref-colorjs.json 에 쓴다
import fs from 'node:fs';
const { default: Color } = await import('/c/node_modules/colorjs.io/dist/color.js');
const C = JSON.parse(fs.readFileSync('/fx/cases.json', 'utf8'));
const out = { inputs: {}, contrast: [] };
// NaN(정해지지 않은 색상 등)은 null 로 남긴다
const fin = (v) => (Number.isNaN(v) ? null : v);
for (const s of C.inputs) {
	try {
		const c = new Color(s);
		// toGamut 은 그 객체를 바꾸므로 따로 만든다
		const srgb = c.to('srgb');
		const mapped = c.to('srgb').toGamut({ method: 'css' });
		out.inputs[s] = {
			srgb: srgb.coords.map(fin),
			alpha: fin(c.alpha),
			hex: mapped.toString({ format: 'hex', collapse: false }),
			hsl: mapped.to('hsl').coords.map(fin),
			hwb: mapped.to('hwb').coords.map(fin),
			oklch: c.to('oklch').coords.map(fin),
			oklab: c.to('oklab').coords.map(fin),
			lab: c.to('lab').coords.map(fin),
			lch: c.to('lch').coords.map(fin),
			p3: c.to('p3').coords.map(fin),
			inGamut: srgb.inGamut()
		};
	} catch (e) {
		out.inputs[s] = { error: e.message };
	}
}
for (const [f, b] of C.contrast) out.contrast.push(new Color(b).contrast(new Color(f).to('srgb').toGamut({ method: 'css' }).mix(new Color(b), 1 - new Color(f).alpha, { space: 'srgb' }), 'WCAG21'));
fs.writeFileSync('/out/ref-colorjs.json', JSON.stringify(out, null, 1) + '\n');
console.log('colorjs.io ' + JSON.parse(fs.readFileSync('/c/node_modules/colorjs.io/package.json', 'utf8')).version);
