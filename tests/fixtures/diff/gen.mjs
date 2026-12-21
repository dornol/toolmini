// diff.ts 시험 사례: 옛·새 글 쌍을 만들고 unifiedPatch 로 패치를 써 둔다 (vitest 안에서 부름)
// <dir>/<id>.a, <id>.b, <id>.patch(우리 것), cases.txt(id 목록)
import fs from 'node:fs';
import path from 'node:path';
import { unifiedPatch } from '../../../src/lib/diff.ts';

const WORDS = 'alpha beta gamma delta 서버 포트 설정 user id name value return if else for while { } ( ) ; = == 0 1 2 42 "str" // 주석 😀'.split(' ');

function rng(seed) {
	let s = seed >>> 0;
	return () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

function randomPair(seed, n) {
	const r = rng(seed);
	const line = () => {
		const indent = ' '.repeat(Math.floor(r() * 3) * 2);
		return indent + Array.from({ length: 1 + Math.floor(r() * 6) }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ');
	};
	// 같은 줄이 자주 되풀이되도록 (diff 가 헷갈리기 쉬운 경우) 작은 줄 모음에서도 뽑는다
	const pool = Array.from({ length: 8 }, line);
	const pick = () => (r() < 0.3 ? pool[Math.floor(r() * pool.length)] : line());
	const a = Array.from({ length: n }, pick);
	const b = [];
	for (const l of a) {
		const x = r();
		if (x < 0.08) continue; // 지움
		if (x < 0.16) b.push(pick()); // 바꿈
		else if (x < 0.22) b.push(l, pick()); // 넣음
		else if (x < 0.25) b.push(l.toUpperCase()); // 대소문자만
		else if (x < 0.28) b.push(l.replace(/ /g, '   ') + '  '); // 공백만
		else b.push(l);
	}
	return [a.join('\n') + '\n', b.join('\n') + (r() < 0.2 ? '' : '\n')];
}

export const CASES = [
	['same', 'a\nb\nc\n', 'a\nb\nc\n'],
	['empty-to-text', '', 'one\ntwo\n'],
	['text-to-empty', 'one\ntwo\n', ''],
	['no-eol-a', 'a\nb\nc', 'a\nb\nc\n'],
	['no-eol-b', 'a\nb\nc\n', 'a\nb\nX'],
	['no-eol-both', 'a\nb', 'a\nc'],
	['crlf', 'a\r\nb\r\nc\r\n', 'a\r\nB\r\nc\r\n'],
	['crlf-to-lf', 'a\r\nb\r\n', 'a\nb\n'],
	['unicode', '안녕하세요\n😀 emoji\nnaïve\n', '안녕하세요!\n😀 emoji\nnaïve café\n'],
	['tabs-spaces', '\tif (x) {\n\t\treturn 1;\n\t}\n', '    if (x) {\n        return 1;\n    }\n'],
	['far-apart', Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n') + '\n', Array.from({ length: 60 }, (_, i) => (i === 3 || i === 55 ? `LINE ${i}` : `line ${i}`)).join('\n') + '\n'],
	['near', Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n') + '\n', Array.from({ length: 30 }, (_, i) => (i === 10 || i === 16 ? `X${i}` : `l${i}`)).join('\n') + '\n'],
	['dash-plus-lines', '-a\n+b\n c\n--- x\n+++ y\n', '-a\n+B\n c\n--- x\n+++ z\n'],
	['backslash-line', 'a\n\\ not a marker\nb\n', 'a\n\\ changed\nb\n'],
	['blank-lines', '\n\n\na\n\n', '\na\n\n\n\n'],
	...Array.from({ length: 30 }, (_, i) => [`rand${String(i).padStart(2, '0')}`, ...randomPair(1000 + i, 20 + i * 13)]),
	// 바뀐 줄이 너무 많아 Myers 를 끊고 기준점(한 번만 나오는 줄)으로 나눠 비교하는 경우 (lineOps)
	['big-reversed', ...bigPair('reversed')],
	['big-blocks', ...bigPair('blocks')]
];

function bigPair(kind) {
	const a = Array.from({ length: 3000 }, (_, i) => `row ${i} ${i % 7 ? 'value' : '}'}`);
	if (kind === 'reversed') return [a.join('\n') + '\n', [...a].reverse().join('\n') + '\n'];
	// 블록 순서 바꿈 + 세 줄에 하나꼴 바뀜 + 끝 줄바꿈 없음
	const blocks = Array.from({ length: 6 }, (_, k) => a.slice(k * 500, k * 500 + 500));
	const b = [blocks[3], blocks[0], blocks[5], blocks[1], blocks[4], blocks[2]].flat().map((l, i) => (i % 3 === 1 ? l + ' changed' : l));
	return [a.join('\n') + '\n', b.join('\n')];
}

export function writeGen(dir) {
	fs.mkdirSync(dir, { recursive: true });
	for (const [id, a, b] of CASES) {
		fs.writeFileSync(path.join(dir, `${id}.a`), a);
		fs.writeFileSync(path.join(dir, `${id}.b`), b);
		fs.writeFileSync(path.join(dir, `${id}.patch`), unifiedPatch(a, b, `a/${id}`, `b/${id}`));
	}
	fs.writeFileSync(path.join(dir, 'cases.txt'), CASES.map((c) => c[0]).join('\n') + '\n');
}
