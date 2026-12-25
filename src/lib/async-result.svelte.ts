/**
 * 입력이 멈춘 뒤 비동기로 계산하고, 결과가 "지금 입력"의 것일 때만 돌려준다.
 * 암호 걸린 키 풀기처럼 무겁고(bcrypt·Argon2·scrypt 0.2~1.5초) 모듈을 늦게 불러오는 계산에 쓴다 (/jwt·/ssh·/x509).
 *
 * - request(): 계산할 입력. null 이면 계산하지 않는다. $derived 로 만든 값을 넘겨야 한다:
 *   결과가 지금 입력의 것인지 같은 객체인지(===)로 가리기 때문 (입력이 바뀌면 새 객체가 된다)
 * - 결과는 $state.raw 에 둔다: $state 는 객체를 프록시로 감싸 === 가 늘 틀린다 (/x509 에서 결과가 안 보이던 버그)
 * - 입력이 바뀌면 이전 계산의 결과는 버린다 (늦게 끝난 옛 계산이 새 결과를 덮지 않게)
 */
export type AsyncResult<R> = { value: R; error?: undefined } | { value?: undefined; error: string };

export function asyncResult<T, R>(request: () => T | null | undefined, run: (input: T) => Promise<R> | R, delay: (input: T) => number = () => 300): { readonly current: AsyncResult<R> | null } {
	let done = $state.raw<{ input: T; result: AsyncResult<R> } | null>(null);
	$effect(() => {
		const input = request();
		if (input == null) return;
		let live = true;
		const timer = setTimeout(async () => {
			let result: AsyncResult<R>;
			try {
				result = { value: await run(input) };
			} catch (e) {
				result = { error: (e as Error).message };
			}
			if (live) done = { input, result };
		}, delay(input));
		return () => {
			live = false;
			clearTimeout(timer);
		};
	});
	return {
		get current() {
			const input = request();
			return input != null && done?.input === input ? done.result : null;
		}
	};
}
