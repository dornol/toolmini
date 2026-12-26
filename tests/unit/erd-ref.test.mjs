import { it } from 'vitest';
// erd.ts 를 실제 DB·실제 mermaid 와 맞춘다 (tests/fixtures/erd: make.sh 가 PostgreSQL 17·MySQL 8.4 에 스키마를 넣고 pg_dump·mysqldump 와
// 카탈로그의 외래 키(필수·유일·식별)를 남기고, render.sh 가 우리 ERD 를 이 프로젝트의 mermaid 판으로 그린 SVG 에서 관계선을 뽑음).
// 실제 덤프로 만든 ERD 의 관계 기호가 카탈로그와 같고, mermaid 가 오류 없이 그리며 그린 선의 양 끝 기호·실선/점선도 카탈로그와 같다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { erds, VARIANTS } from '../fixtures/erd/gen.mjs';

const FX = new URL('../fixtures/erd/', import.meta.url);
const FK = { pg: JSON.parse(fs.readFileSync(new URL('fk-pg.json', FX), 'utf8')), mysql: JSON.parse(fs.readFileSync(new URL('fk-mysql.json', FX), 'utf8')) };
const id = (name) => name.replace(/[^\p{L}\p{N}_-]/gu, '_');
const E = erds();

it('실제 덤프로 만든 ERD 의 관계가 DB 카탈로그의 외래 키와 같다 (필수 ||·선택 |o, 1:1 o|·1:N o{, 식별 --·비식별 ..)', () => {
	for (const db of ['pg', 'mysql']) {
		const rels = E[`${db}-all`]
			.split('\n')
			.map((l) => /^ {4}(\S+) (\|\||\|o)(--|\.\.)(o\||o\{) (\S+) : "(.*)"$/.exec(l))
			.filter(Boolean)
			.map(([, parent, req, line, card, child, cols]) => ({ parent, child, cols: cols.split(', ').sort().join(','), required: req === '||', identifying: line === '--', unique: card === 'o|' }))
			.sort((a, b) => (a.child + a.cols).localeCompare(b.child + b.cols));
		const want = FK[db].map((f) => ({ parent: id(f.parent), child: id(f.child), cols: f.cols, required: f.required, identifying: f.identifying, unique: f.unique })).sort((a, b) => (a.child + a.cols).localeCompare(b.child + b.cols));
		assert.equal(want.length, 12, db);
		assert.deepEqual(rels, want, db);
	}
});

// 로캘과 상관없는 비교 (코드 단위 순서)
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byEdge = (a, b) => cmp(a.parent + a.child, b.parent + b.child) || cmp(a.end, b.end);

it('mermaid 가 덤프 2개 × 옵션 4가지 모두 오류 없이 그리고, 그린 선의 기호·모양이 카탈로그와 같다', () => {
	const rows = fs.readFileSync(new URL('render.tsv', FX), 'utf8').trim().split('\n').map((l) => l.split('\t'));
	assert.equal(rows.length, 2 * Object.keys(VARIANTS).length);
	for (const [name, status, json] of rows) {
		assert.equal(status, 'ok', `${name}: ${status}`);
		const svg = JSON.parse(json);
		const db = name.split('-')[0];
		assert.equal(svg.entities, 12, name);
		const want = FK[db]
			.map((f) => ({ parent: id(f.parent), child: id(f.child), line: f.identifying ? 'solid' : 'dashed', start: f.required ? 'onlyOne' : 'zeroOrOne', end: f.unique ? 'zeroOrOne' : 'zeroOrMore' }))
			.sort(byEdge);
		// render.tsv 의 순서는 그린 브라우저의 로캘로 정렬돼 있어 (한국어 로캘이면 한글이 앞) 양쪽을 같은 비교로 다시 정렬한다
		assert.deepEqual([...svg.edges].sort(byEdge), want, name);
	}
});

it('지금 만든 ERD 가 그린 것(mmd/)과 같다 — 다르면 Docker 시험 erd 로 다시 그려 render.tsv·mmd/ 를 갱신', () => {
	assert.equal(Object.keys(E).length, 8);
	for (const [name, text] of Object.entries(E)) assert.equal(text + '\n', fs.readFileSync(new URL(`mmd/${name}.mmd`, FX), 'utf8'), name);
});
