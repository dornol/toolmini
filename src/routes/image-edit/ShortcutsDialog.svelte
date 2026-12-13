<script lang="ts">
	import { MOD } from './tools.js';

	let { open = $bindable() }: { open: boolean } = $props();
	let dialog = $state<HTMLDialogElement>();
	$effect(() => {
		if (open) dialog?.showModal();
		else dialog?.close();
	});

	const KEYS: [string, string][] = [
		['V C M B X S R O A L P H T N Z', '도구 바꾸기 (버튼에 적힌 글자)'],
		['돋보기(Z): 렌즈 / 원본 영역 끌기', '그 부분만 옮기기 (둘 다 옮기려면 방향키)'],
		['Shift + 끌기', '정사각형·원, 45° 선, 이동 방향 고정, 비율 유지'],
		['Delete / Backspace', '선택한 객체 지우기'],
		['방향키 (Shift: 10px)', '선택한 객체 옮기기'],
		['[ / ]', '굵기·크기 줄이기 / 키우기'],
		['Enter · 더블클릭', '텍스트 고치기 (입력 중 Enter: 완료, Shift+Enter: 줄바꿈)'],
		['Esc', '그리기 취소 → 선택 해제 → 선택 도구'],
		[`${MOD}+Z / ${MOD}+Shift+Z`, '실행 취소 / 다시 실행'],
		[`${MOD}+A`, '객체 모두 선택'],
		[`${MOD}+D · ${MOD}+C → ${MOD}+V`, '복제 · 객체 복사·붙여넣기'],
		[`${MOD}+] / ${MOD}+[`, '앞으로 / 뒤로 (Shift: 맨 앞 / 맨 뒤)'],
		[`${MOD}+ + / ${MOD}+ - / ${MOD}+0 / ${MOD}+1`, '확대 / 축소 / 화면에 맞춤 / 100%'],
		[`${MOD}+휠`, '커서 위치 기준 확대·축소'],
		['Space + 끌기 · 가운데 버튼', '화면 이동'],
		[`${MOD}+S / ${MOD}+Shift+C`, '다운로드 / 이미지 클립보드 복사'],
		[`${MOD}+V`, '이미지 붙여넣기 (새로 열기)'],
		['?', '이 도움말']
	];
</script>

<dialog class="modal" bind:this={dialog} onclose={() => (open = false)} aria-labelledby="keys-title">
	<div class="modal-box max-w-xl">
		<h2 class="mb-3 text-lg font-semibold" id="keys-title">단축키</h2>
		<table class="table table-sm">
			<tbody>
				{#each KEYS as [k, d] (k)}
					<tr><td class="font-mono text-xs whitespace-nowrap">{k}</td><td class="text-sm">{d}</td></tr>
				{/each}
			</tbody>
		</table>
		<div class="modal-action"><button class="btn btn-sm" onclick={() => (open = false)}>닫기</button></div>
	</div>
	<form method="dialog" class="modal-backdrop"><button aria-label="닫기">닫기</button></form>
</dialog>
