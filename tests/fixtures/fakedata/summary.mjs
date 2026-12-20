// run.sh 출력(<db>.rows.jsonl, csv.json, bizno.json) → 다른 곳 목록과 results.json 꼴 요약 (Docker 시험이 부르고, 저장본 갱신에도 씀)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build, DBS } from './gen.mjs';
import { rowValues, diff } from './compare.mjs';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function summarize(out) {
	const problems = [];
	const results = {};
	for (const db of Object.keys(DBS)) {
		const b = build(db);
		const lines = fs.readFileSync(path.join(out, `${db}.rows.jsonl`), 'utf8').split('\n').filter((l) => l.startsWith('{'));
		const got = lines.map((l) => rowValues(b.cols, JSON.parse(l)));
		for (const d of diff(b.cols, b.json, got)) problems.push(`${db}: ${JSON.stringify(d)}`);
		results[db] = { rows: got.length, sha256: sha(JSON.stringify(got)) };
	}
	const b = build('postgresql');
	const csvRows = JSON.parse(fs.readFileSync(path.join(out, 'csv.json'), 'utf8'));
	const want = [b.cols.map((c) => c.name), ...b.json.map((o) => b.cols.map((c) => (o[c.name] == null ? '' : String(o[c.name]))))];
	if (JSON.stringify(csvRows) !== JSON.stringify(want)) problems.push('csv: Python csv 로 읽은 값이 다름');
	results.csv = { rows: csvRows.length, sha256: sha(b.csv) };
	const biz = JSON.parse(fs.readFileSync(path.join(out, 'bizno.json'), 'utf8'));
	const bad = Object.entries(biz).filter(([, ok]) => !ok).map(([n]) => n);
	if (bad.length) problems.push(`bizno: stdnum 이 거부 ${bad.slice(0, 5).join(', ')}`);
	results.bizno = { total: Object.keys(biz).length, valid: Object.keys(biz).length - bad.length };
	return { problems, results };
}
