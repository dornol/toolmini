// mermaid 13 이 그린 erDiagram SVG 에서 엔티티 수와 관계선마다 (부모, 자식, 실선·점선, 양 끝 기호)를 뽑는다 (render.sh 가 컨테이너 안에서 부름)
// 관계선: <g class="edge relationshipLine … edge-pattern-solid|dashed" data-ast="e:부모&gt;자식"> 안에 <path>(선)와 <g class="marker 기호"> 두 개(시작·끝)
import fs from 'node:fs';
const [, , svgFile] = process.argv;
const svg = fs.readFileSync(svgFile, 'utf8');
const entities = (svg.match(/class="node default"/g) ?? []).length;
const unesc = (s) => s.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const edges = [];
const heads = [...svg.matchAll(/<g class="edge relationshipLine[^"]*"[^>]*>/g)];
for (const [i, m] of heads.entries()) {
	const tag = m[0];
	const body = svg.slice(m.index + tag.length, heads[i + 1]?.index ?? svg.indexOf('</g><g class="edgeLabels"', m.index));
	const [, parent, child] = /data-ast="e:(.+?)&gt;(.+?)"/.exec(tag);
	const marks = [...body.matchAll(/<g class="marker (\w+)"/g)].map((x) => x[1]);
	edges.push({ parent: unesc(parent), child: unesc(child), line: /edge-pattern-solid/.test(tag) ? 'solid' : 'dashed', start: marks[0] ?? null, end: marks[1] ?? null });
}
// 코드 포인트 순서로 (로캘과 상관없이 늘 같게)
const key = (e) => [e.parent, e.child, e.end].join('\0');
edges.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
console.log(JSON.stringify({ entities, edges }));
