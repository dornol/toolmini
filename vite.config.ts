import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// GitHub Pages 프로젝트 페이지(https://<user>.github.io/<repo>/)는 하위 경로에서 서빙되므로
// 빌드 시 BASE_PATH=/<repo> 를 넘겨준다. (사용자 페이지 / 커스텀 도메인이면 비워둔다)
const base = (process.env.BASE_PATH ?? '') as '' | `/${string}`;

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter({ fallback: '404.html' }),
			paths: { base }
		})
	]
});
