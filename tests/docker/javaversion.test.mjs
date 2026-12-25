import { it } from 'vitest';
// java -version 읽기(javaversion.ts)를 지금 받은 이미지로: tests/fixtures/javaversion/make.sh 를 임시 폴더에서 다시 돌려 (배포판 13가지)
// 읽은 버전이 그 JVM 의 java.version 과, 배포판 이름이 이미지와 맞는지, /vuln 이 OSV 표기로 묻는지 (새 버전이 나와도 같은 규칙)
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseJavaVersion } from '../../src/lib/javaversion.ts';
import * as V from '../../src/lib/vuln.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 받은 JDK 13가지의 java -version', () => {
	remake('javaversion', ['make.sh'], ({ read, list }) => {
		const outs = list(/./).filter((f) => /version\.txt$/.test(f));
		assert.equal(outs.length, 24);
		for (const f of outs) {
			const t = read(f);
			const j = parseJavaVersion(t);
			const want = /java\.version = (\S+)/.exec(read(`${f.split('.')[0]}.props.txt`))[1];
			assert.equal(j?.version, want, f);
			assert.equal(j.vendor === null, f.startsWith('liberica'), f);
			assert.equal(detect(t)[0].slug, 'vuln', f);
			assert.equal(V.parseInput(t).targets[0].version, V.javaVersion(want), f);
		}
	});
}, 1800000);
