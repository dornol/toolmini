// 견고성 시험 (diag-robust·paste-robust) 이 함께 쓰는 변형 만들기: 사람이 덜 붙이거나 망가뜨린 꼴.
// 고정 씨앗이라 실패하면 같은 변형이 다시 나온다
export function makeVariants(seed = 12345) {
	const rnd = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
	return function variants(t) {
		const lines = t.split('\n');
		const out = ['', ' ', '\n\n', t.slice(0, 1), t.trim()];
		for (let i = 0; i < 25; i++) out.push(t.slice(0, rnd(t.length + 1)));
		for (let i = 0; i < 10; i++) out.push(t.slice(rnd(t.length)));
		for (let i = 0; i < 10; i++) out.push(lines.filter(() => rnd(4) !== 0).join('\n'));
		for (let i = 0; i < 5; i++) out.push([...lines].sort(() => rnd(3) - 1).join('\n'));
		for (let i = 0; i < 5; i++) out.push(lines.map((l) => (rnd(5) === 0 ? l.slice(0, rnd(l.length + 1)) : l)).join('\n'));
		out.push(t.replace(/\n/g, '\r\n'), t.replace(/ +/g, '\t'), t.replace(/\d/g, '9'), t.replace(/\d+/g, ''), t.toUpperCase());
		return out;
	};
}
export const ODD = ['\u0000\u0001\u0002', '�'.repeat(50), '{"a":', '[[[[', '{}', '[]', 'null', 'x'.repeat(100000), '가나다 라마바\n'.repeat(100), '-'.repeat(500), '\t\t\t\n\t\t'];
