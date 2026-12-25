// Docker 시험이 같이 쓰는 것: tests/fixtures/<이름>/ 의 make.sh (와 그것이 읽는 파일) 를 임시 폴더에 복사해 다시 돌리고,
// 그 폴더에서 읽는 함수를 넘긴다. 끝나면 (실패해도) 지운다. 저장한 정답 폴더는 건드리지 않는다
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/**
 * @param {string} name tests/fixtures 아래 폴더 이름
 * @param {string[]} files 복사할 파일 (make.sh 와 그것이 쓰는 Load.java·conns.py 같은 것)
 * @param {(t: { read: (f: string) => string, list: (re: RegExp) => string[], dir: string }) => void} check
 */
export function remake(name, files, check) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), `toolmini-${name}-`));
	try {
		for (const f of files) fs.copyFileSync(new URL(`../fixtures/${name}/${f}`, import.meta.url), path.join(dir, f));
		execFileSync('sh', [path.join(dir, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
		const list = (re) => fs.readdirSync(dir).filter((f) => re.test(f)).sort();
		check({ read, list, dir });
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}
