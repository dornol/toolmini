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
배경 제거 모델 (내려받기만 하며 이 사이트와 함께 배포하지 않음)
- ORMBG  https://huggingface.co/onnx-community/ormbg-ONNX  Apache-2.0
- MODNet https://huggingface.co/Xenova/modnet             Apache-2.0
사용자가 배경 제거 도구에서 고를 때 위 저장소에서 브라우저로 직접 내려받는다.
`;

type Pkg = { name: string; version: string; license: string; text: string; homepage?: string };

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
	let license = typeof meta.license === 'string' ? meta.license : meta.license?.type;
	// package.json 에 license 가 빠진 패키지는 라이선스 파일 첫머리로 판단한다 (예: khroma)
	if (!license) license = /^\s*(the )?mit license/i.test(text) ? 'MIT' : 'UNKNOWN';
	if (!text) {
		const author = typeof meta.author === 'string' ? meta.author : meta.author?.name;
		text = `(패키지에 라이선스 파일이 없음) ${license}${author ? `, ${author}` : ''}`;
	}
	return { name: meta.name, version: meta.version, license, text, homepage: meta.homepage };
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
					if (req.url?.split('?')[0] !== `${server.config.base}${FILE}`) return next();
					res.setHeader('Content-Type', 'text/plain; charset=utf-8');
					res.end(render(devDirs()));
				});
			},
			generateBundle(_, bundle) {
				if (this.environment.config.consumer !== 'client') return;
				collect(bundle);
				this.emitFile({ type: 'asset', fileName: FILE, source: render(dirs) });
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
