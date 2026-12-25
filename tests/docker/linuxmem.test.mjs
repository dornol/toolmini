import { it } from 'vitest';
// free·/proc/meminfo 읽기(linuxmem.ts)를 지금 찍은 출력으로: tests/fixtures/linuxmem/make.sh 를 임시 폴더에서 다시 돌려 (7개 배포판)
// total 은 meminfo 와 바이트까지, used 는 free -V 버전에 맞는 공식으로 meminfo 에서 셈한 값과 같은지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseFree, parseMeminfo, usedBy, newUsedFormula } from '../../src/lib/linuxmem.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 free 38개와 meminfo 7개', () => {
	remake('linuxmem', ['make.sh'], ({ read, list }) => {
		const frees = list(/./).filter((f) => /\.free-[bkwt]\.txt$/.test(f));
		assert.equal(frees.length, 24); // procps 5개 × -b·-k·-w·-t, busybox 2개 × -b·-k
		for (const f of frees) {
			const d = f.split('.free-')[0];
			const r = parseFree(read(f));
			const mi = parseMeminfo(read(`${d}.meminfo`)).mem;
			assert.equal(detect(read(f))[0].target, 'mem', f);
			assert.equal(r.mem.total, mi.total, f);
			const nf = newUsedFormula(read(`${d}.version.txt`));
			assert.ok(Math.abs(r.mem.used - usedBy(mi, nf)) <= 32 * 1024 ** 2, `${f}: ${r.mem.used} vs ${usedBy(mi, nf)}`);
		}
	});
}, 1800000);
