// mermaid 가 그린 erDiagram SVG 에서 엔티티 수와 관계선마다 (부모, 자식, 실선·점선, 양 끝 기호)를 뽑는다 (render.sh 가 컨테이너 안에서 부름)
import fs from 'node:fs';
const [, , svgFile] = process.argv;
const svg = fs.readFileSync(svgFile, 'utf8');
const entities = (svg.match(/class="node default"/g) ?? []).length;
const edges = [];
for (const m of svg.matchAll(/<path[^>]*relationshipLine[^>]*>/g)) {
	const tag = m[0];
	const id = /id="[^"]*?_entity-(.+?)-\d+_entity-(.+?)-\d+_\d+"/.exec(tag);
	const marker = (a) => /_er-(\w+?)(?:Start|End)\)/.exec(new RegExp(`${a}="url\\(([^)]*)\\)"`).exec(tag)?.[1] + ')')?.[1] ?? null;
	edges.push({ parent: id[1], child: id[2], line: /edge-pattern-solid/.test(tag) ? 'solid' : 'dashed', start: marker('marker-start'), end: marker('marker-end') });
}
edges.sort((a, b) => (a.parent + a.child).localeCompare(b.parent + b.child) || a.end.localeCompare(b.end));
console.log(JSON.stringify({ entities, edges }));
