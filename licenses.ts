/**
 * 서드파티 라이선스 고지 (licenses.txt)
 *
 * 빌드 때 실제로 번들에 들어간 모듈(웹 워커 포함)의 패키지를 모아, 각 패키지의 라이선스 원문을
 * licenses.txt 로 함께 배포한다. MIT·BSD 처럼 "사본에 저작권·허락 고지를 포함"하라는 조건을 지키기 위함.
 * 개발 서버에서는 번들이 없으므로 dependencies 와 CSS 로 들어가는 패키지를 기준으로 같은 형식을 보여준다.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const ROOT = process.cwd();
const FILE = 'licenses.txt';

/** JS 모듈 그래프에 나타나지 않는 패키지 (app.css 의 @import·@plugin 으로 CSS 에 들어감) */
const CSS_PACKAGES = ['tailwindcss', 'daisyui'];

/** npm 패키지가 아닌 출처: 코드를 옮겨 오거나 규칙을 따라 구현한 것 */
const NON_NPM = `\
------------------------------------------------------------------------------
Paketo libjvm 메모리 계산기 (github.com/paketo-buildpacks/libjvm, calc 패키지)
라이선스: Apache-2.0
사용처: Docker 도구의 JVM 메모리 계산 (src/lib/jvm.ts 의 paketo()). Go 코드의 계산 방식을
TypeScript 로 옮겼다.

Copyright 2018-2020 the original author or authors.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

     https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

------------------------------------------------------------------------------
BuildKit Dockerfile 검사 규칙 (github.com/moby/buildkit)
라이선스: Apache-2.0
사용처: Docker 도구의 Dockerfile 점검 (src/lib/dockerfile.ts). 코드는 포함하지 않고, 규칙 이름과
판정 기준을 docker buildx build --call=check 결과와 대조해 따로 구현했다.

------------------------------------------------------------------------------
jq 1.8.2 (github.com/jqlang/jq) — jq-wasm 의 WebAssembly 안에 들어 있음
사용처: jq · JSONPath 도구. 아래는 jq 의 COPYING 원문 (jq·decNumber 등)

jq is copyright (C) 2012 Stephen Dolan

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.



jq's documentation (everything found under the docs/ subdirectory in
the source tree) is licensed under the Creative Commons CC BY 3.0
license, which can be found at:

         https://creativecommons.org/licenses/by/3.0/

The documentation website includes a copy of Twitter's Bootstrap and
relies on Bonsai, Liquid templates and various other projects, look
them up for detailed licensing conditions.



jq incorporates David M. Gay's dtoa.c and g_fmt.c, which bear the
following notices:

dtoa.c:
The author of this software is David M. Gay.

Copyright (c) 1991, 2000, 2001 by Lucent Technologies.

Permission to use, copy, modify, and distribute this software for any
purpose without fee is hereby granted, provided that this entire notice
is included in all copies of any software which is or includes a copy
or modification of this software and in all copies of the supporting
documentation for such software.

THIS SOFTWARE IS BEING PROVIDED "AS IS", WITHOUT ANY EXPRESS OR IMPLIED
WARRANTY.  IN PARTICULAR, NEITHER THE AUTHOR NOR LUCENT MAKES ANY
REPRESENTATION OR WARRANTY OF ANY KIND CONCERNING THE MERCHANTABILITY
OF THIS SOFTWARE OR ITS FITNESS FOR ANY PARTICULAR PURPOSE.

g_fmt.c:
The author of this software is David M. Gay.

Copyright (c) 1991, 1996 by Lucent Technologies.

Permission to use, copy, modify, and distribute this software for any
purpose without fee is hereby granted, provided that this entire notice
is included in all copies of any software which is or includes a copy
or modification of this software and in all copies of the supporting
documentation for such software.

THIS SOFTWARE IS BEING PROVIDED "AS IS", WITHOUT ANY EXPRESS OR IMPLIED
WARRANTY.  IN PARTICULAR, NEITHER THE AUTHOR NOR LUCENT MAKES ANY
REPRESENTATION OR WARRANTY OF ANY KIND CONCERNING THE MERCHANTABILITY
OF THIS SOFTWARE OR ITS FITNESS FOR ANY PARTICULAR PURPOSE.



jq uses parts of the open source C library "decNumber", which is distributed
under the following license:


ICU License - ICU 1.8.1 and later

COPYRIGHT AND PERMISSION NOTICE

Copyright (c) 1995-2005 International Business Machines Corporation and others
All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, and/or sell copies of the Software, and to permit persons
to whom the Software is furnished to do so, provided that the above
copyright notice(s) and this permission notice appear in all copies of
the Software and that both the above copyright notice(s) and this
permission notice appear in supporting documentation.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF THIRD PARTY RIGHTS. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
HOLDERS INCLUDED IN THIS NOTICE BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL
INDIRECT OR CONSEQUENTIAL DAMAGES, OR ANY DAMAGES WHATSOEVER RESULTING
FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION
WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

Except as contained in this notice, the name of a copyright holder
shall not be used in advertising or otherwise to promote the sale, use
or other dealings in this Software without prior written authorization
of the copyright holder.

--------------------------------------------------------------------------------
All trademarks and registered trademarks mentioned herein are the property of their respective owners.



jv_thread.h is copied from Heimdal's lib/base/heimbase.h and some code
in jv.c is copied from Heimdal's lib/base/dll.c:


Portions Copyright (c) 2016 Kungliga Tekniska Högskolan
(Royal Institute of Technology, Stockholm, Sweden).
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS
FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT,
INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED
OF THE POSSIBILITY OF SUCH DAMAGE.



jq uses a modified version of NetBSD implementation strptime(),
which is distributed under the following license:

Copyright (c) 1997, 1998, 2005, 2008 The NetBSD Foundation, Inc.
All rights reserved.

This code was contributed to The NetBSD Foundation by Klaus Klein.
Heavily optimised by David Laight

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:
1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE NETBSD FOUNDATION, INC. AND CONTRIBUTORS
\`\`AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED
TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL THE FOUNDATION OR CONTRIBUTORS
BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.

------------------------------------------------------------------------------
Oniguruma (github.com/kkos/oniguruma) — jq 의 정규식 엔진, jq-wasm 안에 들어 있음
라이선스: BSD-2-Clause

Oniguruma LICENSE
-----------------

Copyright (c) 2002-2021  K.Kosako  <kkosako0@gmail.com>
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:
1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE AUTHOR AND CONTRIBUTORS \`\`AS IS'' AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED.  IN NO EVENT SHALL THE AUTHOR OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
SUCH DAMAGE.

------------------------------------------------------------------------------
배경 제거 모델 (내려받기만 하며 이 사이트와 함께 배포하지 않음)
- ORMBG  https://huggingface.co/onnx-community/ormbg-ONNX  Apache-2.0
- MODNet https://huggingface.co/Xenova/modnet             Apache-2.0
사용자가 배경 제거 도구에서 고를 때 위 저장소에서 브라우저로 직접 내려받는다.

------------------------------------------------------------------------------
글자 인식(OCR) 모델 — PaddleOCR PP-OCRv5 (github.com/PaddlePaddle/PaddleOCR)
라이선스: Apache-2.0, Copyright (c) 2020 PaddlePaddle Authors
- 글자 영역 찾기 https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx
- 한국어 인식     https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx
모델 파일은 사용자가 OCR 도구에서 처음 쓸 때 위 저장소에서 브라우저로 직접 내려받는다.
한국어 인식 모델의 글자 사전(inference.yml 의 character_dict)은 이 사이트에 함께 들어 있다
(src/lib/ocr-dict-ko.ts). 전처리·후처리(DB 후처리, CTC 풀이)는 PaddleOCR 의 방식을 따라 다시 구현했다.
Apache License 2.0 전문: https://www.apache.org/licenses/LICENSE-2.0

------------------------------------------------------------------------------
foliate-js (github.com/johnfactotum/foliate-js, 커밋 78914ae)
라이선스: MIT
사용처: EPUB 보기 (static/reader/foliate/, 고치지 않은 사본. 자세한 것은 그 안의 VENDOR.md)

MIT License

Copyright (c) 2022 John Factotum

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

------------------------------------------------------------------------------
zip.js 2.8.22 (github.com/gildas-lormeau/zip.js) — foliate-js 의 vendor/zip.js 로 들어 있음
라이선스: BSD-3-Clause
사용처: EPUB 보기에서 epub(zip) 풀기

BSD 3-Clause License

Copyright (c) 2023, Gildas Lormeau

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

------------------------------------------------------------------------------
fflate 0.8.2 (github.com/101arrowz/fflate) — foliate-js 의 vendor/fflate.js 로 들어 있음
라이선스: MIT
사용처: EPUB 보기에서 MOBI·AZW3 압축 풀기

MIT License

Copyright (c) 2023 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

type Pkg = { name: string; version: string; license: string; text: string; homepage?: string; notices?: string[] };

/** 모듈 id 에서 그 모듈이 속한 패키지 디렉터리 (가장 안쪽 node_modules 기준) */
function packageDir(id: string): string | undefined {
	const file = id.replace(/^\0+/, '').split('?')[0];
	const i = file.lastIndexOf('/node_modules/');
	if (i < 0) return;
	const rest = file.slice(i + '/node_modules/'.length).split('/');
	const name = rest[0].startsWith('@') ? rest.slice(0, 2).join('/') : rest[0];
	return file.slice(0, i) + '/node_modules/' + name;
}

function readPkg(dir: string): Pkg | undefined {
	let meta: { name?: string; version?: string; license?: string | { type?: string }; homepage?: string; author?: string | { name?: string } };
	try {
		meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
	} catch {
		return;
	}
	if (!meta.name || !meta.version) return;
	const files = fs.readdirSync(dir);
	const pick = (re: RegExp) => files.filter((f) => re.test(f)).sort((a, b) => a.length - b.length)[0];
	const read = (f?: string) => (f ? fs.readFileSync(path.join(dir, f), 'utf8').trim() : '');
	let text = read(pick(/^(licen[sc]e|copying)(\b|[.-]|$)/i));
	// Apache-2.0 은 NOTICE 파일이 있으면 그 내용도 함께 전하라고 요구한다
	const notice = read(pick(/^notice(\b|[.-]|$)/i));
	if (notice) text += `\n\n[NOTICE]\n${notice}`;
	// wasm 으로 빌드된 패키지는 안에 든 다른 라이브러리(Rust crate 등)의 고지를 따로 싣는다 (예: @iyulab/unhwp)
	const third = read(pick(/^third[-_]party[-_]notices?(\b|[.-]|$)/i));
	if (third) text += `\n\n[THIRD-PARTY-NOTICES]\n${third}`;
	let license = typeof meta.license === 'string' ? meta.license : meta.license?.type;
	// package.json 에 license 가 빠진 패키지는 라이선스 파일 첫머리로 판단한다 (예: khroma)
	if (!license) license = /^\s*(the )?mit license/i.test(text) ? 'MIT' : 'UNKNOWN';
	if (!text) {
		const author = typeof meta.author === 'string' ? meta.author : meta.author?.name;
		text = `(패키지에 라이선스 파일이 없음) ${license}${author ? `, ${author}` : ''}`;
	}
	// notices/ 폴더(글꼴·안에 든 라이브러리의 고지, PDF 포함)는 원문 그대로 licenses/<패키지>/ 로 함께 배포한다 (예: @rhwp/core)
	const notices = listFiles(path.join(dir, 'notices'));
	if (notices.length)
		text += `\n\n[NOTICES] 이 패키지가 함께 싣는 추가 고지 ${notices.length}개는 원문 그대로 ${NOTICE_DIR}/${meta.name}/ 에 있다:\n${notices.map((f) => `  ${NOTICE_DIR}/${meta.name}/${f}`).join('\n')}`;
	return { name: meta.name, version: meta.version, license, text, homepage: meta.homepage, notices: notices.length ? notices.map((f) => path.join(dir, 'notices', f)) : undefined };
}

const NOTICE_DIR = 'licenses';

/** 폴더 안 모든 파일의 상대 경로 (없으면 빈 배열) */
function listFiles(dir: string): string[] {
	if (!fs.existsSync(dir)) return [];
	return (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort();
}

/** licenses/<패키지>/<파일> → 원본 경로 */
function noticeFiles(dirs: Iterable<string>): Map<string, string> {
	const out = new Map<string, string>();
	for (const d of dirs) {
		const p = readPkg(d);
		for (const abs of p?.notices ?? []) out.set(`${NOTICE_DIR}/${p!.name}/${path.relative(path.join(d, 'notices'), abs).split(path.sep).join('/')}`, abs);
	}
	return out;
}

function render(dirs: Iterable<string>): string {
	const pkgs = new Map<string, Pkg>();
	for (const d of dirs) {
		const p = readPkg(d);
		if (p) pkgs.set(`${p.name}@${p.version}`, p);
	}
	const list = [...pkgs.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
	const rule = '-'.repeat(78);
	return [
		'toolmini 에 포함된 서드파티 소프트웨어의 라이선스 고지',
		'',
		'toolmini 자체는 MIT 라이선스입니다 (저장소의 LICENSE 파일).',
		'아래는 이 사이트의 배포본에 들어간 오픈소스 패키지와, 코드를 옮겨 오거나 참고한 출처입니다.',
		'',
		'패키지 목록',
		...list.map((p) => `- ${p.name} ${p.version} (${p.license})`),
		'',
		NON_NPM,
		...list.map((p) => [rule, `${p.name} ${p.version}`, `라이선스: ${p.license}`, ...(p.homepage ? [p.homepage] : []), '', p.text, ''].join('\n'))
	].join('\n');
}

/** 개발 서버용: 번들 없이 dependencies 와 CSS 패키지만으로 만든 목록 */
function devDirs(): string[] {
	const deps = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies ?? {});
	return [...deps, ...CSS_PACKAGES, 'svelte', '@sveltejs/kit'].map((n) => path.join(ROOT, 'node_modules', n));
}

/**
 * 번들 플러그인과 워커 번들 플러그인을 함께 돌려준다. 워커 번들은 본 번들보다 먼저 끝나므로
 * 본 번들의 generateBundle 에서 둘을 합쳐 쓴다.
 */
export function licenses(): { plugin: Plugin; worker: () => Plugin } {
	const dirs = new Set<string>(CSS_PACKAGES.map((n) => path.join(ROOT, 'node_modules', n)));
	const collect = (bundle: Record<string, { type: string; moduleIds?: string[] }>) => {
		for (const out of Object.values(bundle))
			if (out.type === 'chunk')
				for (const id of out.moduleIds ?? []) {
					const d = packageDir(id);
					if (d) dirs.add(d);
				}
	};
	return {
		plugin: {
			name: 'toolmini-licenses',
			configureServer(server) {
				server.middlewares.use((req, res, next) => {
					const url = decodeURIComponent(req.url?.split('?')[0] ?? '');
					const notice = url.startsWith(`${server.config.base}${NOTICE_DIR}/`) && noticeFiles(devDirs()).get(url.slice(server.config.base.length));
					if (notice) return res.end(fs.readFileSync(notice));
					if (url !== `${server.config.base}${FILE}`) return next();
					res.setHeader('Content-Type', 'text/plain; charset=utf-8');
					res.end(render(devDirs()));
				});
			},
			generateBundle(_, bundle) {
				if (this.environment.config.consumer !== 'client') return;
				collect(bundle);
				this.emitFile({ type: 'asset', fileName: FILE, source: render(dirs) });
				for (const [fileName, abs] of noticeFiles(dirs)) this.emitFile({ type: 'asset', fileName, source: fs.readFileSync(abs) });
			}
		},
		worker: () => ({
			name: 'toolmini-licenses-worker',
			generateBundle(_, bundle) {
				collect(bundle);
			}
		})
	};
}
