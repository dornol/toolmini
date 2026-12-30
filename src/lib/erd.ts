// DDL(ddl.ts 가 읽은 테이블) → Mermaid erDiagram. 관계는 외래 키에서: NOT NULL 이면 부모 정확히 하나(||), 아니면 0~1(|o),
// 외래 키 컬럼이 유일(PK·UNIQUE)하면 1:1(o|), 아니면 1:N(o{). 외래 키가 자식의 PK 에 들어 있으면 식별 관계(실선 --), 아니면 점선(..).
// 문법은 mermaid erDiagram(12·13 모두 그려 봄)의 토큰 규칙에 맞춘다: 이름은 \w, 타입은 공백 없이(괄호·쉼표 허용), 설명은 " 없는 문자열.
import type { Table } from './ddl';

export type ErdOptions = { columns: 'all' | 'keys' | 'none'; types: boolean; comments: boolean; direction: 'TB' | 'LR' };
export const DEFAULT_ERD: ErdOptions = { columns: 'all', types: true, comments: true, direction: 'TB' };

const ident = (s: string) => {
	const t = s.replace(/[^\p{L}\p{N}_-]/gu, '_');
	return /^[\p{L}_*]/u.test(t) ? t : '_' + t;
};
const str = (s: string) => s.replace(/["\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
const fullName = (t: { name: string; schema?: string }) => (t.schema ? `${t.schema}.${t.name}` : t.name);

export function toErd(tables: Table[], o: ErdOptions = DEFAULT_ERD): string {
	const out = ['erDiagram'];
	if (o.direction === 'LR') out.push('    direction LR');
	const byName = new Map<string, Table>();
	for (const t of tables) {
		byName.set(t.name.toLowerCase(), t);
		byName.set(fullName(t).toLowerCase(), t);
	}
	const id = (name: string) => ident(name);
	for (const t of tables) {
		const name = fullName(t);
		const label = id(name) !== name || (o.comments && t.comment) ? `["${str(name)}${o.comments && t.comment ? ` (${str(t.comment)})` : ''}"]` : '';
		const fkCols = new Set([...t.fks.flatMap((f) => f.cols), ...t.columns.filter((c) => c.ref).map((c) => c.name)].map((c) => c.toLowerCase()));
		const uniq = new Set([...t.uniques.filter((u) => u.length === 1).map((u) => u[0].toLowerCase()), ...t.columns.filter((c) => c.unique).map((c) => c.name.toLowerCase())]);
		const cols = o.columns === 'none' ? [] : t.columns.filter((c) => o.columns === 'all' || c.pk || t.pk.includes(c.name) || fkCols.has(c.name.toLowerCase()));
		if (!cols.length) {
			out.push(`    ${id(name)}${label} {`, '    }');
			continue;
		}
		out.push(`    ${id(name)}${label} {`);
		for (const c of cols) {
			const keys = [c.pk || t.pk.includes(c.name) ? 'PK' : '', fkCols.has(c.name.toLowerCase()) ? 'FK' : '', uniq.has(c.name.toLowerCase()) && !(c.pk || t.pk.includes(c.name)) ? 'UK' : ''].filter(Boolean);
			const type = o.types ? (c.raw || c.type).replace(/\s*,\s*/g, ',').replace(/\s+/g, '_').replace(/[^\w()\[\],.*-]/g, '') || 'col' : 'col';
			const note = o.comments && c.comment ? ` "${str(c.comment)}"` : !c.notNull && !keys.includes('PK') && o.comments ? ' "null"' : '';
			out.push(`        ${/^[A-Za-z_*À-￿]/.test(type) ? type : '_' + type} ${id(c.name)}${keys.length ? ' ' + keys.join(',') : ''}${note}`);
		}
		out.push('    }');
	}
	// 관계
	const seen = new Set<string>();
	for (const t of tables) {
		const fks = [...t.fks, ...t.columns.filter((c) => c.ref).map((c) => ({ cols: [c.name], table: c.ref!.table, refCols: c.ref!.cols }))];
		for (const f of fks) {
			const key = `${fullName(t)}|${f.cols.join(',')}|${f.table}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const parent = byName.get(f.table.toLowerCase());
			const cols = f.cols.map((n) => t.columns.find((c) => c.name.toLowerCase() === n.toLowerCase()));
			const required = cols.every((c) => c?.notNull || (c && t.pk.includes(c.name)));
			const lc = f.cols.map((c) => c.toLowerCase()).sort().join(',');
			const unique = t.pk.map((c) => c.toLowerCase()).sort().join(',') === lc || t.uniques.some((u) => u.map((c) => c.toLowerCase()).sort().join(',') === lc) || (f.cols.length === 1 && !!cols[0]?.unique);
			const identifying = f.cols.every((c) => t.pk.some((p) => p.toLowerCase() === c.toLowerCase()));
			out.push(`    ${id(parent ? fullName(parent) : f.table)} ${required ? '||' : '|o'}${identifying ? '--' : '..'}${unique ? 'o|' : 'o{'} ${id(fullName(t))} : "${str(f.cols.join(', '))}"`);
		}
	}
	return out.join('\n');
}
