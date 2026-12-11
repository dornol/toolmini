// unhwp 패키지의 wasm-bindgen 접착 코드(unhwp_wasm_bg.js)에는 타입 파일이 없어서, 공개 API 타입을 그대로 쓰고 초기화 함수만 더한다
declare module '@iyulab/unhwp/unhwp_wasm_bg.js' {
	export * from '@iyulab/unhwp';
	export function __wbg_set_wasm(exports: WebAssembly.Exports): void;
}
