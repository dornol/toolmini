import { it } from 'vitest';
// /server-tools 의 systemd 유닛·logrotate 설정을 실제 systemd 255(PID 1)·logrotate 3.21 컨테이너에서 써 본 결과와 맞춘다
// (tests/fixtures/systemd, make.sh·Docker 시험 systemd 가 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildUnit } from '../../src/lib/servertools.ts';
import { UNITS, ARGS, ENV } from '../fixtures/systemd/gen.mjs';

const read = (f) => fs.readFileSync(new URL(`../fixtures/systemd/out/${f}`, import.meta.url), 'utf8');

it('유닛: systemd-analyze verify 통과, 앱이 받은 인자·환경 변수가 적은 그대로 (%p·%H·\\t·따옴표·앞뒤 공백)', () => {
	for (const n of Object.keys(UNITS)) {
		assert.match(read(`${n}.verify.txt`), /^exit 0\n$/, n);
		assert.equal(read(`${n}.got.txt`), read(`expect/${n}.txt`), n);
	}
	assert.match(read('full.got.txt'), /--heap=\/var\/tmp\/heap_%p\.hprof\n/);
	assert.match(read('full.show.txt'), /^Description=Full 100% app$/m);
	// 우리가 만든 유닛에 그렇게 적혀 있다
	const u = buildUnit(UNITS.full);
	assert.match(u.unit, /heap_%%p\.hprof --path=C:\\\\new\\\\top/);
	assert.ok(u.notes.some((x) => x.includes('지정자')));
	assert.deepEqual([ARGS.length, ENV.length], [3, 6]);
});

it('SuccessExitStatus=143: 있으면 systemctl stop 이 성공, 없으면 exit-code 143 (설명대로)', () => {
	assert.match(read('full.show.txt'), /^Result=success$/m);
	assert.match(read('no143.show.txt'), /^Result=exit-code$/m);
	assert.match(read('no143.show.txt'), /^ExecMainStatus=143$/m);
});

it('logrotate: 앱이 쓰는 동안 세 번 돌려도 줄이 빠지거나 겹치지 않고, 이름·압축·권한이 설정대로', () => {
	for (const n of ['copytruncate', 'create']) {
		// dateformat -%Y%m%d-%s 라 같은 날 여러 번 돌아도 이름이 겹치지 않음, delaycompress 라 바로 전 것만 압축 안 됨
		assert.equal(read(`lr-${n}.files.txt`), 'app.log\napp.log-DATE-EPOCH\napp.log-DATE-EPOCH.gz\napp.log-DATE-EPOCH.gz\n', n);
		assert.match(read(`lr-${n}.lines.txt`), /^duplicates 0\n/, n);
	}
	// create + postrotate 로 다시 열면 한 줄도 안 잃고, copytruncate 는 몇 줄 잃을 수 있다 (도구의 안내대로)
	assert.match(read('lr-create.lines.txt'), /\nmissing 0\n/);
	assert.match(read('lr-copytruncate.lines.txt'), /\nmissing<=10 yes\n/);
	assert.match(read('lr-create.lines.txt'), /app app 640\n$/); // create 0640 app app
});
