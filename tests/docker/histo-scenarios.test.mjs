import { it } from 'vitest';
// tests/fixtures/histo/scenarios.sh 로 누수·비누수 시나리오 히스토그램을 다시 떠서 같은 판정이 나오는지 본다 (개수는 실행마다 조금씩 다름)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseHistos, compare } from '../../src/lib/histo.ts';

it('다시 뜬 히스토그램에서도 같은 판정', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-histo-'));
	execFileSync('sh', [new URL('../fixtures/histo/scenarios.sh', import.meta.url).pathname, out], { stdio: 'ignore' });
	const scen = (k) => compare([1, 2, 3, 4].flatMap((n) => parseHistos(fs.readFileSync(path.join(out, `${k}-${n}.txt`), 'utf8'), `#${n}`)));
	const text = (c) => c.findings.map((f) => `[${f.level}] ${f.title} ${f.causes.join(' ')}`).join('\n');
	assert.deepEqual(scen('steady-live').findings.map((f) => f.level), ['info', 'success']);
	assert.doesNotMatch(text(scen('steady-all')), /\[warning\]|넣고 빼지 않는/);
	assert.doesNotMatch(text(scen('plateau-live')), /\[warning\]|넣고 빼지 않는/);
	assert.match(text(scen('jdkleak-live')), /\[warning\] 약 [\d,]+개씩 함께 늘어난 묶음: java\.util\.HashMap\$Node.*JDK 타입/);
	assert.match(text(scen('listener-live')), /\[warning\] 매번 늘어난 애플리케이션·라이브러리 클래스 1개/);
	fs.rmSync(out, { recursive: true, force: true });
}, 900000);
