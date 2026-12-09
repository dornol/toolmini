/// <reference lib="webworker" />
/** ONNX 추론 전용 워커: 수 초 걸리는 연산이 화면을 멈추지 않게 한다 */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

// 런타임 wasm도 외부 CDN이 아니라 이 사이트에서 받는다
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };

export type WorkerReq =
	| { type: 'load'; key: string; model: ArrayBuffer }
	| { type: 'run'; key: string; input: Float32Array; dims: number[] };
export type WorkerRes =
	| { type: 'loaded'; key: string; ms: number }
	| { type: 'result'; mask: Float32Array; dims: readonly number[]; ms: number }
	| { type: 'error'; message: string };

let session: ort.InferenceSession | null = null;
let sessionKey = '';

self.onmessage = async (e: MessageEvent<WorkerReq>) => {
	const msg = e.data;
	try {
		if (msg.type === 'load') {
			if (sessionKey === msg.key && session) return post({ type: 'loaded', key: msg.key, ms: 0 });
			const t = performance.now();
			await session?.release();
			session = await ort.InferenceSession.create(new Uint8Array(msg.model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
			sessionKey = msg.key;
			post({ type: 'loaded', key: msg.key, ms: performance.now() - t });
		} else {
			if (!session || sessionKey !== msg.key) throw new Error('모델이 로드되지 않았습니다');
			const t = performance.now();
			const input = new ort.Tensor('float32', msg.input, msg.dims);
			const out = await session.run({ [session.inputNames[0]]: input });
			const o = out[session.outputNames[0]];
			const mask = o.data as Float32Array;
			post({ type: 'result', mask, dims: o.dims, ms: performance.now() - t }, [mask.buffer]);
		}
	} catch (err) {
		post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
	}
};

function post(m: WorkerRes, transfer: Transferable[] = []) {
	(self as unknown as Worker).postMessage(m, transfer);
}
