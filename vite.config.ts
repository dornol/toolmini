import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { licenses } from './licenses.ts';

// GitHub Pages 프로젝트 페이지(https://<user>.github.io/<repo>/)는 하위 경로에서 서빙되므로
// 빌드 시 BASE_PATH=/<repo> 를 넘겨준다. (사용자 페이지 / 커스텀 도메인이면 비워둔다)
const base = (process.env.BASE_PATH ?? '') as '' | `/${string}`;

const notice = licenses();

export default defineConfig(({ mode }) => ({
	server: {
		// 개발 서버를 localhost 가 아닌 호스트 이름으로 접속할 때 허용할 목록.
		// .env.local 에 DEV_ALLOWED_HOSTS=.example.vpn,.example.vpn. 처럼 쉼표로 적는다 (앞의 . 은 하위 도메인 전체)
		allowedHosts: loadEnv(mode, process.cwd(), 'DEV_')
			.DEV_ALLOWED_HOSTS?.split(',')
			.map((h) => h.trim())
			.filter(Boolean)
	},
	worker: { plugins: () => [notice.worker()] },
	// npm test: tests/unit (Node 만, 몇 초). npm run test:docker: tests/docker (keytool·nginx·jasypt 를 Docker 로 실제로 돌림, 몇 분)
	test: {
		include: process.env.DOCKER_TESTS ? ['tests/docker/**/*.test.mjs'] : ['tests/unit/**/*.test.mjs'],
		testTimeout: 30000,
		fileParallelism: !process.env.DOCKER_TESTS
	},
	plugins: [
		tailwindcss(),
		notice.plugin,
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter({ fallback: '404.html' }),
			// 미리 만든 HTML 에서도 resolve() 가 절대 경로를 돌려주게 (상대 경로면 SSR 에서 지금 도구를 못 알아봐
			// 제목·canonical 이 홈 것으로 나간다). 정해진 주소(BASE_PATH)에 배포하므로 상대 경로가 필요 없다.
			paths: { base, relative: false }
		})
	]
}));
