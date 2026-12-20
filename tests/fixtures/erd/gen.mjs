// 실제 덤프(dump-pg.sql·dump-mysql.sql)로 만든 ERD 를 옵션별로 <dir>/<이름>.mmd 에 쓴다 (vitest 안에서 부름)
import fs from 'node:fs';
import path from 'node:path';
import { parseDdl } from '../../../src/lib/ddl.ts';
import { toErd } from '../../../src/lib/erd.ts';

const FX = new URL('./', import.meta.url);
export const VARIANTS = {
	all: { columns: 'all', types: true, comments: true, direction: 'TB' },
	keys: { columns: 'keys', types: true, comments: false, direction: 'LR' },
	none: { columns: 'none', types: false, comments: false, direction: 'TB' },
	notypes: { columns: 'all', types: false, comments: true, direction: 'LR' }
};
export const erds = () => {
	const out = {};
	for (const db of ['pg', 'mysql']) {
		const { tables } = parseDdl(fs.readFileSync(new URL(`dump-${db}.sql`, FX), 'utf8'));
		for (const [v, o] of Object.entries(VARIANTS)) out[`${db}-${v}`] = toErd(tables, o);
	}
	return out;
};
export function writeGen(dir) {
	fs.mkdirSync(dir, { recursive: true });
	for (const [name, text] of Object.entries(erds())) fs.writeFileSync(path.join(dir, `${name}.mmd`), text + '\n');
}
