// cases.json → <dir>/cmds.tsv (id·입력·cliCommand 가 만든 명령) 와 <dir>/in/*.json. 사례 목록을 돌려준다 (vitest 안에서 부름)
import fs from 'node:fs';
import path from 'node:path';
import * as Q from '../../../src/lib/jqrun.ts';

export function cases() {
	const C = JSON.parse(fs.readFileSync(new URL('cases.json', import.meta.url), 'utf8'));
	const inputs = Object.fromEntries(Object.entries(C.inputs).map(([k, v]) => [k, v === '@SAMPLE_JSON' ? Q.SAMPLE_JSON : v]));
	const list = C.cases.map((c) => ({ ...c, flags: { ...Q.NO_FLAGS, ...Object.fromEntries((c.flags ?? []).map((f) => [f, true])) } }));
	if (C.examples) Q.JQ_EXAMPLES.forEach(([filter], i) => list.push({ id: `example-${i}`, input: 'sample', filter, flags: { ...Q.NO_FLAGS, raw: /@csv|@tsv/.test(filter) } }));
	for (const c of list) c.command = Q.cliCommand(c.filter, c.flags);
	return { inputs, list };
}

export function writeGen(dir) {
	const { inputs, list } = cases();
	fs.mkdirSync(path.join(dir, 'in'), { recursive: true });
	for (const [k, v] of Object.entries(inputs)) fs.writeFileSync(path.join(dir, 'in', k + '.json'), v);
	// 명령 안의 줄바꿈은 TSV 한 줄에 못 넣으니 $'…' 없이 쓸 수 있게 셸이 그대로 받는 \n 이 아니라 실제 줄바꿈을 \x01 로 바꿔 두고 run.sh 가 되돌린다
	fs.writeFileSync(path.join(dir, 'cmds.tsv'), list.map((c) => [c.id, c.input, c.command.replace(/\n/g, '\x01')].join('\t')).join('\n') + '\n');
	return list;
}
