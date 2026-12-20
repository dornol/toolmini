// Windows 덤프(.dmp) 분석. 브라우저에서 파일을 조금씩(Blob.slice) 읽어 수 GB 전체 덤프도 메모리에 다 올리지 않는다.
// - 사용자 모드 minidump(MDMP: WER·작업 관리자·procdump·MiniDumpWriteDump·Crashpad/Breakpad):
//   예외(코드·주소·인자)·모듈·스레드·언로드된 모듈·핸들·프로세스 정보 → 어느 모듈에서 어떤 오류로 죽었는지와 추정 원인.
//   C++ 예외는 덤프에 그 메모리가 있으면(전체 덤프) 예외 타입 이름·what() 메시지까지 읽는다.
// - 커널 덤프(블루스크린, PAGEDU64·PAGEDUMP): 헤더의 버그체크 코드·인자만 풀이 (원인 드라이버는 WinDbg 로).
// - 이벤트 뷰어 Application Error(1000)·.NET Runtime(1026) 글, WER Report.wer: 같은 진단을 글에서.
// 주소는 '모듈+오프셋', 호출 스택은 EBP 체인·스택 스캔으로 추정. 함수 이름은 사용자가 넣은 PDB(pdb.ts)·링커 .map 이 있을 때만.

export type Source = { size: number; read(off: number, len: number): Promise<Uint8Array> };

export function bytesSource(b: Uint8Array): Source {
	return { size: b.length, read: async (off, len) => b.subarray(Math.max(0, off), Math.min(b.length, off + len)) };
}

export function blobSource(blob: Blob): Source {
	return { size: blob.size, read: async (off, len) => new Uint8Array(await blob.slice(Math.max(0, off), Math.min(blob.size, off + len)).arrayBuffer()) };
}

// ── 공통 ──

export type Level = 'error' | 'warning' | 'info' | 'success';
export type Finding = { level: Level; title: string; facts: string[]; causes: string[]; checks: { label: string; cmd: string }[]; link?: { slug: string; label: string } };

export const hex = (v: bigint | number, pad = 0) => '0x' + (typeof v === 'bigint' ? v : BigInt(v >>> 0)).toString(16).padStart(pad, '0');
const hex32 = (v: number) => hex(v >>> 0, 8);
const basename = (p: string) => p.split(/[\\/]/).pop() || p;
const dirname = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
const lc = (s: string) => s.toLowerCase();

/** 경로 속 사용자 이름 가리기 (C:\Users\이름\, /home/이름/, /Users/이름/) */
/**
 * PDB 빌드 경로 가리기: 모듈의 PDB 경로(빌드 서버의 드라이브·폴더 구조)를 '<빌드 경로>\파일.pdb' 로.
 * 덤프에 담긴 PDB 경로 문자열을 그대로 찾아 바꾸므로 진단 문구·표 어디에 나와도 같다. 폴더 없는 이름(msvcr120.i386.pdb)은 그대로.
 */
export function buildPathMasker(d: Dump): (s: string) => string {
	const paths = [...new Set(d.modules.map((m) => m.pdb?.file).filter((f): f is string => !!f && /[\\/]/.test(f)))].sort((a, b) => b.length - a.length);
	if (!paths.length) return (s) => s;
	return (s) => {
		for (const p of paths) if (s.includes(p)) s = s.split(p).join(`<빌드 경로>\\${basename(p)}`);
		return s;
	};
}

export function maskPath(s: string): string {
	return s.replace(/([A-Za-z]:\\(?:Users|Documents and Settings)\\)([^\\\r\n]+)/gi, '$1<사용자>').replace(/(\/(?:home|Users)\/)([^/\r\n]+)/g, '$1<사용자>');
}

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u16 = (b: Uint8Array, o: number) => (o + 2 <= b.length ? dv(b).getUint16(o, true) : 0);
const u32 = (b: Uint8Array, o: number) => (o + 4 <= b.length ? dv(b).getUint32(o, true) : 0);
const i32 = (b: Uint8Array, o: number) => (o + 4 <= b.length ? dv(b).getInt32(o, true) : 0);
const u64 = (b: Uint8Array, o: number) => (o + 8 <= b.length ? dv(b).getBigUint64(o, true) : 0n);

// ── 예외 코드 ──

type Exc = { name: string; title: string; causes: string[] };
export const EXCEPTIONS: Record<number, Exc> = {
	0xc0000005: { name: 'STATUS_ACCESS_VIOLATION', title: '잘못된 메모리 접근', causes: ['null 이나 해제된 객체의 포인터를 따라감 (해제 뒤 사용·이중 해제)', '배열·버퍼 범위를 넘어 읽거나 씀', '초기화하지 않은 포인터', '스레드 사이에서 잠금 없이 같은 객체를 고치고 지움'] },
	0xc0000006: { name: 'STATUS_IN_PAGE_ERROR', title: '메모리로 페이지를 읽지 못함', causes: ['실행 파일·DLL 이 네트워크 드라이브·USB 에 있고 연결이 끊김', '디스크 오류', '메모리 매핑한 파일이 다른 곳에서 줄어들거나 지워짐'] },
	0xc0000008: { name: 'STATUS_INVALID_HANDLE', title: '잘못된 핸들', causes: ['이미 닫은 핸들을 다시 닫거나 씀 (Application Verifier·핸들 추적을 켜면 예외로 잡힘)'] },
	0xc0000017: { name: 'STATUS_NO_MEMORY', title: '메모리 부족', causes: ['32비트 프로세스의 주소 공간(2~4GB) 고갈', '메모리 누수', '커밋 한도(페이지 파일) 부족'] },
	0xc000001d: { name: 'STATUS_ILLEGAL_INSTRUCTION', title: 'CPU 가 모르는 명령', causes: ['AVX·AVX2·AVX-512 처럼 이 CPU 에 없는 명령으로 빌드됨 (오래된 CPU·가상 머신)', '코드 메모리가 덮어써짐', '함수 포인터가 엉뚱한 곳을 가리킴'] },
	0xc0000025: { name: 'STATUS_NONCONTINUABLE_EXCEPTION', title: '이어갈 수 없는 예외를 이어가려 함', causes: ['예외 처리기가 잘못된 값을 돌려줌'] },
	0xc000008c: { name: 'STATUS_ARRAY_BOUNDS_EXCEEDED', title: '배열 범위 초과', causes: ['범위 검사 명령이 잡은 인덱스 오류'] },
	0xc000008e: { name: 'STATUS_FLOAT_DIVIDE_BY_ZERO', title: '실수 0 으로 나눔', causes: ['부동소수점 예외를 켜 둔 상태(_controlfp)에서 0 으로 나눔'] },
	0xc0000090: { name: 'STATUS_FLOAT_INVALID_OPERATION', title: '잘못된 실수 연산', causes: ['부동소수점 예외를 켠 상태에서 NaN·음수 제곱근 등 (다른 DLL 이 FPU 제어 워드를 바꾼 경우도)'] },
	0xc0000094: { name: 'STATUS_INTEGER_DIVIDE_BY_ZERO', title: '정수 0 으로 나눔', causes: ['나누는 값을 검사하지 않음 (개수가 0 인 평균·비율 계산 등)'] },
	0xc0000095: { name: 'STATUS_INTEGER_OVERFLOW', title: '정수 넘침', causes: ['INT_MIN / -1 같은 나눗셈'] },
	0xc0000096: { name: 'STATUS_PRIVILEGED_INSTRUCTION', title: '사용자 모드에서 쓸 수 없는 명령', causes: ['함수 포인터가 데이터를 가리킴', '코드 메모리 손상'] },
	0xc00000fd: { name: 'STATUS_STACK_OVERFLOW', title: '스택 넘침', causes: ['끝나지 않는 재귀 (서로 부르는 두 함수 포함)', '스택에 큰 지역 배열·구조체', '작은 스택으로 만든 스레드'] },
	0xc0000135: { name: 'STATUS_DLL_NOT_FOUND', title: 'DLL 을 찾지 못함', causes: ['배포에 DLL 이 빠짐', 'Visual C++ 재배포 패키지 미설치', 'PATH·작업 폴더 차이'] },
	0xc0000139: { name: 'STATUS_ENTRYPOINT_NOT_FOUND', title: 'DLL 에 필요한 함수가 없음', causes: ['다른 버전의 같은 이름 DLL 이 먼저 로드됨 (PATH·앱 폴더의 옛 DLL)', '새 Windows API 를 옛 Windows 에서 씀'] },
	0xc0000142: { name: 'STATUS_DLL_INIT_FAILED', title: 'DLL 초기화 실패', causes: ['DllMain 이 FALSE 를 돌려줌', '데스크톱 힙 부족 (서비스·많은 프로세스)', '의존 DLL 초기화 실패'] },
	0xc0000194: { name: 'STATUS_POSSIBLE_DEADLOCK', title: '임계 구역 대기 시간 초과 (데드락 가능성)', causes: ['두 스레드가 서로의 잠금을 기다림', '잠금을 쥔 스레드가 끝남'] },
	0xc0000374: { name: 'STATUS_HEAP_CORRUPTION', title: '힙 손상', causes: ['버퍼 넘침으로 힙 블록 머리를 덮어씀', '이중 해제', '해제 뒤 쓰기', '다른 런타임(다른 CRT·다른 힙)에서 할당한 메모리를 해제'] },
	0xc0000409: { name: 'STATUS_STACK_BUFFER_OVERRUN', title: 'fail-fast 종료 (__fastfail)', causes: ['스택 버퍼 넘침(/GS 쿠키 검사)', 'abort()·std::terminate (처리하지 않은 C++ 예외, noexcept 에서 던짐)', 'CRT 잘못된 인자', 'CFG 검사 실패'] },
	0xc0000417: { name: 'STATUS_INVALID_CRUNTIME_PARAMETER', title: 'C 런타임 함수에 잘못된 인자', causes: ['printf 형식 문자열 오류, null 버퍼, 너무 작은 버퍼를 _s 함수에 넘김'] },
	0xc0000420: { name: 'STATUS_ASSERTION_FAILURE', title: '어설션 실패', causes: ['코드의 assert 가 실패'] },
	0xc000041d: { name: 'STATUS_FATAL_USER_CALLBACK_EXCEPTION', title: '창 프로시저 등 콜백 안에서 처리하지 않은 예외', causes: ['WndProc·훅 콜백에서 난 예외가 커널 경계를 넘어가지 못함 (안쪽 예외가 진짜 원인)'] },
	0xc0000602: { name: 'STATUS_FAIL_FAST_EXCEPTION', title: 'fail-fast 예외', causes: ['RaiseFailFastException·Environment.FailFast'] },
	0xc06d007e: { name: 'VcppException(ERROR_MOD_NOT_FOUND)', title: '지연 로드 DLL 을 찾지 못함', causes: ['/DELAYLOAD 로 링크한 DLL 이 실행 중 처음 쓸 때 없음'] },
	0xc06d007f: { name: 'VcppException(ERROR_PROC_NOT_FOUND)', title: '지연 로드 DLL 에 함수가 없음', causes: ['지연 로드 DLL 의 버전이 다름'] },
	0xe06d7363: { name: 'C++ 예외 (msc)', title: '처리하지 않은 C++ 예외', causes: ['throw 한 예외를 아무도 catch 하지 않음', 'std::bad_alloc(메모리 부족)·std::out_of_range(at())·std::system_error 등'] },
	0xe0434352: { name: 'CLR 예외 (CCR)', title: '처리하지 않은 .NET 예외', causes: ['관리 코드의 예외를 아무도 catch 하지 않음 (NullReferenceException·InvalidOperationException 등)'] },
	0xe0434f4d: { name: 'CLR 예외 (COM+, .NET 1.x·2.0)', title: '처리하지 않은 .NET 예외 (옛 런타임)', causes: ['관리 코드의 예외를 아무도 catch 하지 않음'] },
	0x80000003: { name: 'STATUS_BREAKPOINT', title: '브레이크포인트', causes: ['DebugBreak()·__debugbreak()·디버그 빌드의 assert', '디버거를 붙여 멈춘 순간의 덤프'] },
	0x80000004: { name: 'STATUS_SINGLE_STEP', title: '한 단계 실행 예외', causes: ['디버거·하드웨어 브레이크포인트'] },
	0x80000002: { name: 'STATUS_DATATYPE_MISALIGNMENT', title: '정렬되지 않은 데이터 접근', causes: ['packed 구조체의 포인터를 정렬을 요구하는 명령으로 읽음'] },
	0x4000001f: { name: 'STATUS_WX86_BREAKPOINT', title: 'WOW64 브레이크포인트', causes: ['32비트 프로세스를 64비트 도구로 덤프하거나 디버거로 멈춤'] },
	0x406d1388: { name: 'MS_VC_EXCEPTION (SetThreadName)', title: '스레드 이름 붙이기 예외 (정상)', causes: ['옛 방식의 스레드 이름 붙이기. 오류가 아님: 이 예외로 덤프를 떴다면 덤프 조건이 너무 넓음 (첫 기회 예외)'] }
};

/** winnt.h FAST_FAIL_* (C0000409 의 첫 인자) */
export const FAST_FAIL: Record<number, [string, string]> = {
	0: ['LEGACY_GS_VIOLATION', '스택 버퍼 넘침 (옛 /GS)'],
	1: ['VTGUARD_CHECK_FAILURE', '가상 함수 표 검사 실패 (해제된 객체 사용)'],
	2: ['STACK_COOKIE_CHECK_FAILURE', '스택 버퍼 넘침: 지역 배열을 넘겨 써서 /GS 쿠키가 바뀜'],
	3: ['CORRUPT_LIST_ENTRY', '연결 리스트 손상 (힙·내부 리스트를 덮어씀, 이중 해제)'],
	4: ['INCORRECT_STACK', '스택 포인터가 스레드 스택 밖'],
	5: ['INVALID_ARG', 'C 런타임 함수에 잘못된 인자 (invalid parameter handler)'],
	6: ['GS_COOKIE_INIT', '/GS 쿠키 초기화 문제'],
	7: ['FATAL_APP_EXIT', 'abort() 호출: 처리하지 않은 C++ 예외(std::terminate)·순수 가상 함수 호출·noexcept 함수에서 던짐·assert'],
	8: ['RANGE_CHECK_FAILURE', '범위 검사 실패'],
	9: ['UNSAFE_REGISTRY_ACCESS', '안전하지 않은 레지스트리 접근'],
	10: ['GUARD_ICALL_CHECK_FAILURE', 'CFG: 간접 호출 대상이 올바른 함수가 아님 (손상된 함수 포인터·vtable)'],
	11: ['GUARD_WRITE_CHECK_FAILURE', '쓰기 보호 검사 실패'],
	12: ['INVALID_FIBER_SWITCH', '잘못된 파이버 전환'],
	13: ['INVALID_SET_OF_CONTEXT', '잘못된 스레드 컨텍스트 설정'],
	14: ['INVALID_REFERENCE_COUNT', '참조 횟수가 0 아래로 (이중 Release)']
};

const AV_OP: Record<number, string> = { 0: '읽기', 1: '쓰기', 8: '실행 (DEP)' };

export function excName(code: number): string {
	return EXCEPTIONS[code >>> 0]?.name ?? '알려지지 않은 코드';
}

// ── 모듈 분류 ──

const WINDOWS_CORE = new Set(['ntdll.dll', 'kernelbase.dll', 'kernel32.dll', 'ucrtbase.dll', 'msvcrt.dll', 'user32.dll', 'win32u.dll', 'gdi32.dll', 'gdi32full.dll', 'combase.dll', 'ole32.dll', 'oleaut32.dll', 'rpcrt4.dll', 'advapi32.dll', 'sechost.dll', 'shell32.dll', 'shlwapi.dll', 'ws2_32.dll', 'comctl32.dll', 'msvcp_win.dll', 'bcrypt.dll', 'crypt32.dll', 'wow64.dll', 'wow64win.dll', 'wow64cpu.dll', 'd3d11.dll', 'd3d12.dll', 'dxgi.dll', 'd3d9.dll', 'opengl32.dll', 'uxtheme.dll', 'windows.storage.dll', 'wininet.dll', 'winhttp.dll', 'clbcatq.dll', 'imm32.dll', 'msctf.dll']);

/** 이름으로 알 수 있는 모듈 역할 */
export const ROLES: Record<string, string> = {
	'ntdll.dll': 'Windows 핵심 (힙·로더·예외 처리)',
	'kernelbase.dll': 'Windows API (C++·.NET 예외를 올리는 RaiseException 이 여기)',
	'kernel32.dll': 'Windows API',
	'ucrtbase.dll': 'C 런타임 (abort·잘못된 인자 처리)',
	'msvcrt.dll': '옛 C 런타임',
	'vcruntime140.dll': 'Visual C++ 런타임',
	'vcruntime140_1.dll': 'Visual C++ 런타임 (x64 예외 처리)',
	'msvcp140.dll': 'Visual C++ 표준 라이브러리',
	'coreclr.dll': '.NET (Core·5 이상) 런타임',
	'clr.dll': '.NET Framework 4 런타임',
	'mscorwks.dll': '.NET Framework 2·3.5 런타임',
	'clrjit.dll': '.NET JIT 컴파일러',
	'jvm.dll': 'Java VM (HotSpot)',
	'libcef.dll': 'Chromium Embedded Framework',
	'nvwgf2umx.dll': 'NVIDIA 그래픽 드라이버 (D3D)',
	'nvwgf2um.dll': 'NVIDIA 그래픽 드라이버 (D3D)',
	'nvoglv64.dll': 'NVIDIA 그래픽 드라이버 (OpenGL)',
	'nvoglv32.dll': 'NVIDIA 그래픽 드라이버 (OpenGL)',
	'nvd3dumx.dll': 'NVIDIA 그래픽 드라이버 (D3D9)',
	'atidxx64.dll': 'AMD 그래픽 드라이버 (D3D)',
	'atiumd64.dll': 'AMD 그래픽 드라이버 (D3D)',
	'atio6axx.dll': 'AMD 그래픽 드라이버 (OpenGL)',
	'amdxc64.dll': 'AMD 그래픽 드라이버',
	'igd10iumd64.dll': 'Intel 그래픽 드라이버 (D3D)',
	'igdumdim64.dll': 'Intel 그래픽 드라이버',
	'ig9icd64.dll': 'Intel 그래픽 드라이버 (OpenGL)',
	'graphics-hook64.dll': 'OBS 화면 캡처 훅',
	'graphics-hook32.dll': 'OBS 화면 캡처 훅',
	'gameoverlayrenderer64.dll': 'Steam 오버레이',
	'gameoverlayrenderer.dll': 'Steam 오버레이',
	'discordhook64.dll': 'Discord 오버레이',
	'rtsshooks64.dll': 'RivaTuner(MSI Afterburner) 오버레이',
	'rtsshooks.dll': 'RivaTuner(MSI Afterburner) 오버레이',
	'nahimicosd.dll': 'Nahimic 오디오 오버레이',
	'sysfer.dll': 'Symantec 보안 프로그램 훅',
	'aswhook.dll': 'Avast 보안 프로그램 훅',
	'atcuf64.dll': 'Bitdefender 보안 프로그램 훅',
	'atcuf32.dll': 'Bitdefender 보안 프로그램 훅'
};

const GPU = /그래픽 드라이버/;
const HOOK = /훅|오버레이/;

export function roleOf(name: string): string | undefined {
	const n = lc(name);
	if (ROLES[n]) return ROLES[n];
	if (/^umppc\d*\.dll$/.test(n)) return 'CrowdStrike 보안 프로그램 훅';
}

export type ModKind = 'main' | 'app' | 'shared' | 'system' | 'other';
export const KIND_LABEL: Record<ModKind, string> = { main: '실행 파일', app: '앱', shared: '공용', system: 'Windows', other: '외부' };

const noLongPrefix = (p: string) => p.replace(/^\\\\\?\\/, '');

/** 실행 파일의 설치 루트: Program Files\<제품>\ (스토어 앱은 Program Files\WindowsApps\<패키지>\) */
export function installRoot(mainPath: string): string | undefined {
	const m = /^([a-z]:\\program files(?: \(x86\))?\\)(windowsapps\\)?([^\\]+)\\/i.exec(noLongPrefix(mainPath));
	if (!m || /^common files$/i.test(m[3])) return;
	return lc(m[1] + (m[2] ?? '') + m[3]);
}

const ver3 = (v?: string) => v?.split('.').slice(0, 3).join('.');

/**
 * 모듈 구분. 앱: 실행 파일 폴더 아래, 같은 설치 루트(Program Files\<제품>\ 아래, Office 의 root\vfs 포함),
 * 또는 파일 버전 앞 세 자리가 실행 파일과 같음(같은 제품 빌드). 공용: Common Files 아래(여러 프로그램이 함께 쓰는 구성 요소).
 */
export function classify(path: string, main?: { path: string; version?: string }, version?: string): ModKind {
	const p = lc(noLongPrefix(path));
	if (/^[a-z]:\\windows\\|^\\systemroot\\/.test(p)) return 'system';
	if (!p.includes('\\') && WINDOWS_CORE.has(p)) return 'system';
	if (main && main.path.includes('\\')) {
		if (p.startsWith(lc(dirname(noLongPrefix(main.path))) + '\\')) return 'app';
		const root = installRoot(main.path);
		if (root && p.startsWith(root + '\\')) return 'app';
	}
	if (/^[a-z]:\\program files(?: \(x86\))?\\common files\\/.test(p)) return 'shared';
	if (main?.version && version && ver3(version) === ver3(main.version) && !/^10\.0\./.test(version)) return 'app';
	return 'other';
}

// ── minidump 구조 ──

export const STREAM_NAMES: Record<number, string> = {
	3: 'ThreadList',
	4: 'ModuleList',
	5: 'MemoryList',
	6: 'Exception',
	7: 'SystemInfo',
	8: 'ThreadExList',
	9: 'Memory64List',
	10: 'CommentA',
	11: 'CommentW',
	12: 'HandleData',
	13: 'FunctionTable',
	14: 'UnloadedModuleList',
	15: 'MiscInfo',
	16: 'MemoryInfoList',
	17: 'ThreadInfoList',
	18: 'HandleOperationList',
	19: 'Token',
	21: 'SystemMemoryInfo',
	22: 'ProcessVmCounters',
	24: 'ThreadNames',
	0x43500001: 'CrashpadInfo',
	0x47670001: 'BreakpadInfo',
	0x47670002: 'AssertionInfo'
};

const DUMP_FLAGS: [number, string][] = [
	[0x1, 'WithDataSegs'],
	[0x2, 'WithFullMemory'],
	[0x4, 'WithHandleData'],
	[0x8, 'FilterMemory'],
	[0x10, 'ScanMemory'],
	[0x20, 'WithUnloadedModules'],
	[0x40, 'WithIndirectlyReferencedMemory'],
	[0x80, 'FilterModulePaths'],
	[0x100, 'WithProcessThreadData'],
	[0x200, 'WithPrivateReadWriteMemory'],
	[0x400, 'WithoutOptionalData'],
	[0x800, 'WithFullMemoryInfo'],
	[0x1000, 'WithThreadInfo'],
	[0x2000, 'WithCodeSegs'],
	[0x4000, 'WithoutAuxiliaryState'],
	[0x8000, 'WithFullAuxiliaryState'],
	[0x10000, 'WithPrivateWriteCopyMemory'],
	[0x20000, 'IgnoreInaccessibleMemory'],
	[0x40000, 'WithTokenInformation'],
	[0x80000, 'WithModuleHeaders'],
	[0x100000, 'FilterTriage'],
	[0x200000, 'WithAvxXStateContext'],
	[0x400000, 'WithIptTrace'],
	[0x800000, 'ScanInaccessiblePartialPages'],
	[0x1000000, 'FilterWriteCombinedMemory']
];

/**
 * x64·ARM64 미니덤프에 모듈 코드(.pdata 포함)가 없어 정확한 unwind 를 할 수 없고 스캔만 가능한지.
 * 전체 메모리나 WithCodeSegs 가 없으면 DLL 의 읽기 전용 영역(.text·.pdata)은 덤프에 담기지 않는다.
 */
export function scanOnly64(d: Dump): boolean {
	return (d.sys?.arch === 'x64' || d.sys?.arch === 'arm64') && !d.full && !(d.flags & 0x2000);
}

export type Arch = 'x86' | 'x64' | 'arm' | 'arm64' | 'ia64' | 'unknown';
const ARCH: Record<number, Arch> = { 0: 'x86', 5: 'arm', 6: 'ia64', 9: 'x64', 12: 'arm64' };
const PLATFORM: Record<number, string> = { 0x8101: 'macOS', 0x8102: 'iOS', 0x8201: 'Linux', 0x8202: 'Solaris', 0x8203: 'Android', 0x8204: 'PS3', 0x8205: 'NaCl', 0x8206: 'Fuchsia' };

export type SystemInfo = { arch: Arch; archCode: number; cpus: number; productType: number; major: number; minor: number; build: number; platformId: number; csd: string; os: string; windows: boolean;
	/** 6.2.9200: 매니페스트 없는 앱이 Windows 8.1 이후에서 받는 호환 버전이라 실제 버전을 알 수 없음 */
	compatVersion: boolean;
};
export type Pdb = { file: string; guid: string; age: number; key: string };
export type Module = { base: bigint; size: number; end: bigint; path: string; name: string; version?: string; productVersion?: string; timestamp: number; checksum: number; pdb?: Pdb; kind: ModKind; role?: string; symKey: string };
export type Unloaded = { base: bigint; size: number; end: bigint; path: string; name: string; timestamp: number };
export type Regs = { ip: bigint; sp: bigint; fp?: bigint; list: [string, bigint][] };
export type Thread = { id: number; suspend: number; priority: number; teb: bigint; stackStart: bigint; stackSize: number; stackRva: number; ctx?: Regs; firstOwn?: Frame; name?: string; userSec?: number; kernelSec?: number; createMs?: number; start?: bigint; exitStatus?: number };
export type ExceptionInfo = { threadId: number; code: number; flags: number; address: bigint; params: bigint[]; nested: bigint; ctx?: Regs };
export type CppException = { types: string[]; message?: string; magic: bigint };
export type MemRange = { start: bigint; size: number; rva: number };

export type Dump = {
	fileSize: number;
	version: number;
	time: number;
	flags: number;
	flagNames: string[];
	streams: { type: number; name: string; size: number; rva: number }[];
	sys?: SystemInfo;
	ptr: 4 | 8;
	modules: Module[];
	unloaded: Unloaded[];
	threads: Thread[];
	exception?: ExceptionInfo;
	pid?: number;
	createTime?: number;
	userSec?: number;
	kernelSec?: number;
	memory: MemRange[];
	memoryBytes: number;
	full: boolean;
	handles?: { total: number; byType: [string, number][] };
	comments: string[];
	crashpad: boolean;
	breakpad: boolean;
	wow64: boolean;
	/** 64비트 Windows 위의 32비트 프로세스 (SysWOW64 의 모듈을 씀) */
	wow64Process: boolean;
	cpp?: CppException;
	/** 예외 스레드(없으면 첫 스레드)의 추정 호출 스택 */
	crashStack: Frame[];
	crashStackThread?: number;
};

export function isMinidump(head: Uint8Array) {
	return u32(head, 0) === 0x504d444d;
}
export function isKernelDump(head: Uint8Array) {
	return head.length >= 8 && u32(head, 0) === 0x45474150 && (u32(head, 4) === 0x34365544 || u32(head, 4) === 0x504d5544);
}

async function readString(src: Source, rva: number): Promise<string> {
	if (!rva || rva + 4 > src.size) return '';
	const len = u32(await src.read(rva, 4), 0);
	if (!len || len > 0x10000) return '';
	return new TextDecoder('utf-16le').decode(await src.read(rva + 4, len));
}

function osName(s: { major: number; minor: number; build: number; productType: number; platformId: number }): string {
	if (PLATFORM[s.platformId]) return `${PLATFORM[s.platformId]} ${s.major}.${s.minor}.${s.build}`;
	const server = s.productType !== 1 && s.productType !== 0;
	const v = `${s.major}.${s.minor}`;
	if (v === '10.0') {
		if (server) {
			const sv = s.build >= 26100 ? '2025' : s.build >= 20348 ? '2022' : s.build >= 17763 ? '2019' : s.build >= 14393 ? '2016' : '';
			return `Windows Server ${sv}`.trim();
		}
		return s.build >= 22000 ? 'Windows 11' : 'Windows 10';
	}
	const old: Record<string, [string, string]> = { '6.3': ['Windows 8.1', 'Windows Server 2012 R2'], '6.2': ['Windows 8', 'Windows Server 2012'], '6.1': ['Windows 7', 'Windows Server 2008 R2'], '6.0': ['Windows Vista', 'Windows Server 2008'], '5.1': ['Windows XP', 'Windows XP'], '5.2': ['Windows XP x64', 'Windows Server 2003'] };
	return old[v] ? old[v][server ? 1 : 0] : `Windows ${v}`;
}

function parseContext(b: Uint8Array, arch: Arch | undefined): Regs | undefined {
	const a = arch && arch !== 'unknown' ? arch : b.length >= 1232 ? 'x64' : b.length >= 912 ? 'arm64' : b.length >= 716 ? 'x86' : undefined;
	if (a === 'x64' && b.length >= 256) {
		const names = ['rax', 'rcx', 'rdx', 'rbx', 'rsp', 'rbp', 'rsi', 'rdi', 'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15'];
		const list: [string, bigint][] = names.map((n, i) => [n, u64(b, 120 + i * 8)]);
		list.push(['rip', u64(b, 248)]);
		return { ip: u64(b, 248), sp: u64(b, 152), fp: u64(b, 160), list };
	}
	if (a === 'x86' && b.length >= 204) {
		const at: [string, number][] = [['eax', 176], ['ebx', 164], ['ecx', 172], ['edx', 168], ['esi', 160], ['edi', 156], ['ebp', 180], ['esp', 196], ['eip', 184]];
		const list: [string, bigint][] = at.map(([n, o]) => [n, BigInt(u32(b, o))]);
		return { ip: BigInt(u32(b, 184)), sp: BigInt(u32(b, 196)), fp: BigInt(u32(b, 180)), list };
	}
	if (a === 'arm64' && b.length >= 272) {
		const list: [string, bigint][] = [];
		for (let i = 0; i < 29; i++) list.push([`x${i}`, u64(b, 8 + i * 8)]);
		list.push(['fp', u64(b, 240)], ['lr', u64(b, 248)], ['sp', u64(b, 256)], ['pc', u64(b, 264)]);
		return { ip: u64(b, 264), sp: u64(b, 256), fp: u64(b, 240), list };
	}
}

function fixedVersion(b: Uint8Array, o: number): { file?: string; product?: string } {
	if (u32(b, o) !== 0xfeef04bd) return {};
	const v = (ms: number, ls: number) => `${ms >>> 16}.${ms & 0xffff}.${ls >>> 16}.${ls & 0xffff}`;
	return { file: v(u32(b, o + 8), u32(b, o + 12)), product: v(u32(b, o + 16), u32(b, o + 20)) };
}

function guidText(b: Uint8Array, o: number): string {
	const h = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0');
	let s = h(u32(b, o), 8) + h(u16(b, o + 4), 4) + h(u16(b, o + 6), 4);
	for (let i = 8; i < 16; i++) s += h(b[o + i], 2);
	return s;
}

const filetimeMs = (ft: bigint) => (ft > 116444736000000000n ? Number((ft - 116444736000000000n) / 10000n) : undefined);

export async function parseMinidump(src: Source): Promise<Dump> {
	const head = await src.read(0, 32);
	if (!isMinidump(head)) throw new Error('minidump(MDMP) 파일이 아닙니다');
	const n = u32(head, 8);
	const dirRva = u32(head, 12);
	if (n > 4096 || dirRva + n * 12 > src.size) throw new Error('덤프의 스트림 목록이 파일 밖을 가리킵니다 (잘린 파일)');
	const flags = Number(u64(head, 24) & 0xffffffffn);
	const dir = await src.read(dirRva, n * 12);
	const streams: Dump['streams'] = [];
	for (let i = 0; i < n; i++) {
		const type = u32(dir, i * 12);
		if (!type) continue;
		streams.push({ type, name: STREAM_NAMES[type] ?? `0x${type.toString(16)}`, size: u32(dir, i * 12 + 4), rva: u32(dir, i * 12 + 8) });
	}
	const get = async (type: number) => {
		const s = streams.find((x) => x.type === type);
		return s ? await src.read(s.rva, s.size) : undefined;
	};
	const d: Dump = {
		fileSize: src.size,
		version: u32(head, 4),
		time: u32(head, 20),
		flags,
		flagNames: DUMP_FLAGS.filter(([f]) => flags & f).map(([, n]) => n),
		streams,
		ptr: 8,
		modules: [],
		unloaded: [],
		threads: [],
		memory: [],
		memoryBytes: 0,
		full: false,
		comments: [],
		crashpad: streams.some((s) => s.type === 0x43500001),
		breakpad: streams.some((s) => s.type === 0x47670001),
		wow64: false,
		wow64Process: false,
		crashStack: []
	};

	// 시스템
	const si = await get(7);
	if (si && si.length >= 32) {
		const archCode = u16(si, 0);
		const s = { archCode, arch: ARCH[archCode] ?? ('unknown' as Arch), cpus: si[6], productType: si[7], major: u32(si, 8), minor: u32(si, 12), build: u32(si, 16), platformId: u32(si, 20), csd: await readString(src, u32(si, 24)) };
		const windows = !PLATFORM[s.platformId];
		const compatVersion = windows && s.major === 6 && s.minor === 2 && s.build === 9200;
		d.sys = { ...s, os: compatVersion ? 'Windows 8 이후, 실제 버전 모름' : osName(s), windows, compatVersion };
		d.ptr = s.arch === 'x86' || s.arch === 'arm' ? 4 : 8;
	}
	const arch = d.sys?.arch;

	// 모듈
	const ml = await get(4);
	if (ml) {
		const cnt = Math.min(u32(ml, 0), Math.floor((ml.length - 4) / 108));
		const raw: Omit<Module, 'kind' | 'role'>[] = [];
		for (let i = 0; i < cnt; i++) {
			const o = 4 + i * 108;
			const base = u64(ml, o);
			const size = u32(ml, o + 8);
			const path = await readString(src, u32(ml, o + 20));
			const ver = fixedVersion(ml, o + 24);
			let pdb: Pdb | undefined;
			const cvSize = u32(ml, o + 76);
			const cvRva = u32(ml, o + 80);
			if (cvSize >= 24 && cvSize < 4096) {
				const cv = await src.read(cvRva, cvSize);
				if (u32(cv, 0) === 0x53445352) {
					const guid = guidText(cv, 4);
					const age = u32(cv, 20);
					const end = cv.indexOf(0, 24);
					const file = new TextDecoder().decode(cv.subarray(24, end < 0 ? cv.length : end));
					pdb = { file, guid, age, key: `${guid}${age.toString(16).toUpperCase()}` };
				}
			}
			const timestamp = u32(ml, o + 16);
			raw.push({ base, size, end: base + BigInt(size), path, name: basename(path), version: ver.file, productVersion: ver.product, timestamp, checksum: u32(ml, o + 12), pdb, symKey: `${timestamp.toString(16).toUpperCase().padStart(8, '0')}${size.toString(16)}` });
		}
		const main = raw.find((m, i) => i === 0 && /\.exe$/i.test(m.name)) ?? raw.find((m) => /\.exe$/i.test(m.name));
		d.modules = raw.map((m) => ({ ...m, kind: m === main ? 'main' : classify(m.path, main, m.version), role: roleOf(m.name) }));
		// WOW64 프로세스의 모듈 경로는 리디렉션 때문에 System32 로 찍히므로 Program Files (x86) 도 근거로 본다
		d.wow64Process = (d.sys?.arch === 'x86' || d.sys?.arch === 'arm') && d.modules.some((m) => /\\syswow64\\|\\program files \(x86\)\\/i.test(m.path));
		d.wow64 = d.sys?.arch === 'x64' && d.modules.some((m) => lc(m.name) === 'wow64.dll') && d.modules.some((m) => lc(m.name) === 'wow64cpu.dll');
	}

	// 언로드된 모듈
	const ul = await get(14);
	if (ul && ul.length >= 12) {
		const hs = u32(ul, 0) || 12;
		const es = u32(ul, 4) || 24;
		const cnt = Math.min(u32(ul, 8), Math.floor((ul.length - hs) / es));
		for (let i = 0; i < cnt; i++) {
			const o = hs + i * es;
			const base = u64(ul, o);
			const size = u32(ul, o + 8);
			const path = await readString(src, u32(ul, o + 20));
			d.unloaded.push({ base, size, end: base + BigInt(size), path, name: basename(path), timestamp: u32(ul, o + 16) });
		}
	}

	// 스레드
	const tl = await get(3);
	if (tl) {
		const cnt = Math.min(u32(tl, 0), Math.floor((tl.length - 4) / 48));
		for (let i = 0; i < cnt; i++) {
			const o = 4 + i * 48;
			const ctxSize = u32(tl, o + 40);
			const ctxRva = u32(tl, o + 44);
			const ctx = ctxSize && ctxSize < 0x10000 ? parseContext(await src.read(ctxRva, ctxSize), arch) : undefined;
			d.threads.push({ id: u32(tl, o), suspend: u32(tl, o + 4), priority: i32(tl, o + 12), teb: u64(tl, o + 16), stackStart: u64(tl, o + 24), stackSize: u32(tl, o + 32), stackRva: u32(tl, o + 36), ctx });
		}
	}
	const tn = await get(24);
	if (tn) {
		const cnt = Math.min(u32(tn, 0), Math.floor((tn.length - 4) / 12));
		for (let i = 0; i < cnt; i++) {
			const o = 4 + i * 12;
			const t = d.threads.find((x) => x.id === u32(tn, o));
			const rva = Number(u64(tn, o + 4));
			if (t && rva < src.size) t.name = (await readString(src, rva)) || undefined;
		}
	}
	const ti = await get(17);
	if (ti && ti.length >= 12) {
		const hs = u32(ti, 0) || 12;
		const es = u32(ti, 4) || 64;
		const cnt = Math.min(u32(ti, 8), Math.floor((ti.length - hs) / es));
		for (let i = 0; i < cnt; i++) {
			const o = hs + i * es;
			const t = d.threads.find((x) => x.id === u32(ti, o));
			if (!t) continue;
			t.exitStatus = u32(ti, o + 12);
			t.createMs = filetimeMs(u64(ti, o + 16));
			t.kernelSec = Number(u64(ti, o + 32)) / 1e7;
			t.userSec = Number(u64(ti, o + 40)) / 1e7;
			t.start = u64(ti, o + 48) || undefined;
		}
	}

	// 예외
	const ex = await get(6);
	if (ex && ex.length >= 168) {
		const np = Math.min(u32(ex, 32), 15);
		const params: bigint[] = [];
		for (let i = 0; i < np; i++) params.push(u64(ex, 40 + i * 8));
		const ctxSize = u32(ex, 160);
		const ctxRva = u32(ex, 164);
		d.exception = { threadId: u32(ex, 0), code: u32(ex, 8), flags: u32(ex, 12), nested: u64(ex, 16), address: u64(ex, 24), params, ctx: ctxSize && ctxSize < 0x10000 ? parseContext(await src.read(ctxRva, ctxSize), arch) : undefined };
		// 32비트 덤프의 인자는 하위 32비트만 의미가 있다 (부호 확장된 값 정리)
		if (d.ptr === 4) {
			d.exception.address &= 0xffffffffn;
			d.exception.params = params.map((p) => p & 0xffffffffn);
		}
	}

	// 프로세스
	const mi = await get(15);
	if (mi && mi.length >= 24) {
		const f1 = u32(mi, 4);
		if (f1 & 1) d.pid = u32(mi, 8);
		if (f1 & 2) {
			d.createTime = u32(mi, 12) || undefined;
			d.userSec = u32(mi, 16);
			d.kernelSec = u32(mi, 20);
		}
	}

	// 메모리
	const m64 = await get(9);
	if (m64 && m64.length >= 16) {
		const cnt = Math.min(Number(u64(m64, 0)), Math.floor((m64.length - 16) / 16));
		let rva = Number(u64(m64, 8));
		for (let i = 0; i < cnt; i++) {
			const size = Number(u64(m64, 16 + i * 16 + 8));
			d.memory.push({ start: u64(m64, 16 + i * 16), size, rva });
			rva += size;
		}
		d.full = true;
	}
	const m32 = await get(5);
	if (m32 && m32.length >= 4) {
		const cnt = Math.min(u32(m32, 0), Math.floor((m32.length - 4) / 16));
		for (let i = 0; i < cnt; i++) {
			const o = 4 + i * 16;
			d.memory.push({ start: u64(m32, o), size: u32(m32, o + 8), rva: u32(m32, o + 12) });
		}
	}
	d.memory.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
	d.memoryBytes = d.memory.reduce((s, r) => s + r.size, 0);
	if (flags & 2) d.full = true;

	// 핸들
	const hd = await get(12);
	if (hd && hd.length >= 16) {
		const hs = u32(hd, 0) || 16;
		const es = u32(hd, 4) || 32;
		const total = u32(hd, 8);
		const cnt = Math.min(total, Math.floor((hd.length - hs) / es));
		const byType = new Map<string, number>();
		const names = new Map<number, string>();
		for (let i = 0; i < cnt; i++) {
			const rva = u32(hd, hs + i * es + 8);
			if (!names.has(rva)) names.set(rva, (await readString(src, rva)) || '(이름 없음)');
			const t = names.get(rva)!;
			byType.set(t, (byType.get(t) ?? 0) + 1);
		}
		d.handles = { total, byType: [...byType].sort((a, b) => b[1] - a[1]) };
	}

	// 주석
	for (const s of streams) {
		if (s.type === 10) d.comments.push(new TextDecoder('latin1').decode(await src.read(s.rva, Math.min(s.size, 4096))).replace(/\0+$/, ''));
		if (s.type === 11) d.comments.push(new TextDecoder('utf-16le').decode(await src.read(s.rva, Math.min(s.size, 8192))).replace(/\0+$/, ''));
	}

	if (d.exception && (d.exception.code >>> 0) === 0xe06d7363) d.cpp = await readCppException(src, d);
	const st = d.exception ? d.threads.find((t) => t.id === d.exception!.threadId) : d.threads[0];
	if (st) {
		d.crashStackThread = st.id;
		d.crashStack = await walkStack(src, d, st, d.exception?.ctx);
		// 예외 주소가 0 인 것(STATUS_INVALID_PARAMETER 같은 소프트웨어 예외)은 문맥의 IP 를 그대로 둔다
		if (d.exception && d.crashStack[0] && d.exception.address) d.crashStack[0].addr = d.exception.address;
	}
	// 스레드 표의 "첫 앱 코드" (스레드가 아주 많으면 앞 256개만)
	for (const t of d.threads.slice(0, 256)) {
		const fr = t.id === d.crashStackThread ? d.crashStack : await walkStack(src, d, t);
		t.firstOwn = firstOwnFrame(d, fr);
	}
	return d;
}

/** 덤프에 담긴 프로세스 메모리 읽기 (없으면 undefined) */
export async function readMemory(src: Source, d: Dump, addr: bigint, len: number): Promise<Uint8Array | undefined> {
	let lo = 0;
	let hi = d.memory.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const r = d.memory[mid];
		if (addr < r.start) hi = mid - 1;
		else if (addr >= r.start + BigInt(r.size)) lo = mid + 1;
		else {
			const off = Number(addr - r.start);
			const n = Math.min(len, r.size - off);
			return src.read(r.rva + off, n);
		}
	}
}

/** 이어진 메모리 범위 여러 개에 걸친 영역을 읽는다 (중간에 빠진 곳이 있으면 거기까지) */
async function readSpan(src: Source, d: Dump, addr: bigint, len: number): Promise<Uint8Array> {
	const parts: Uint8Array[] = [];
	let got = 0;
	while (got < len) {
		const b = await readMemory(src, d, addr + BigInt(got), len - got);
		if (!b?.length) break;
		parts.push(b);
		got += b.length;
	}
	if (parts.length === 1) return parts[0];
	const out = new Uint8Array(got);
	let o = 0;
	for (const p of parts) out.set(p, o), (o += p.length);
	return out;
}

async function readCString(src: Source, d: Dump, addr: bigint, max = 512): Promise<string | undefined> {
	const b = await readMemory(src, d, addr, max);
	if (!b) return;
	const end = b.indexOf(0);
	return new TextDecoder().decode(b.subarray(0, end < 0 ? b.length : end));
}

const PRIM: Record<string, string> = { H: 'int', I: 'unsigned int', J: 'long', K: 'unsigned long', D: 'char', E: 'unsigned char', F: 'short', G: 'unsigned short', M: 'float', N: 'double', _N: 'bool', _J: '__int64', _K: 'unsigned __int64', PEAD: 'char *', PEBD: 'const char *', PAD: 'char *', PBD: 'const char *', PEA_W: 'wchar_t *', PEB_W: 'const wchar_t *', PA_W: 'wchar_t *', PB_W: 'const wchar_t *' };

/** MSVC RTTI 타입 이름 (.?AVruntime_error@std@@ → std::runtime_error) */
export function demangleType(raw: string): string {
	const m = /^\.\?A[VUT](.+?)@@$/.exec(raw);
	if (m) return m[1].split('@').filter(Boolean).reverse().join('::');
	const p = /^\.(.+)$/.exec(raw);
	if (p && PRIM[p[1]]) return PRIM[p[1]];
	return raw;
}

/** E06D7363: 인자 [magic, 예외 객체, ThrowInfo, (64비트) 이미지 기준 주소] → 타입 이름·what() */
async function readCppException(src: Source, d: Dump): Promise<CppException | undefined> {
	const e = d.exception!;
	if (e.params.length < 3) return;
	const [magic, obj, throwInfo] = e.params;
	const ptr = d.ptr;
	const image = ptr === 8 ? (e.params[3] ?? 0n) : 0n;
	const at = (v: number) => (ptr === 8 ? image + BigInt(v >>> 0) : BigInt(v >>> 0));
	const out: CppException = { types: [], magic };
	if (ptr === 8 && !image) return out;
	const ti = await readMemory(src, d, throwInfo, 16);
	if (!ti || ti.length < 16) return out;
	const cta = await readMemory(src, d, at(u32(ti, 12)), 4 + 4 * 16);
	if (!cta || cta.length < 4) return out;
	const n = Math.min(u32(cta, 0), 16);
	for (let i = 0; i < n; i++) {
		const ct = await readMemory(src, d, at(u32(cta, 4 + i * 4)), 8);
		if (!ct || ct.length < 8) continue;
		const name = await readCString(src, d, at(u32(ct, 4)) + BigInt(ptr * 2), 256);
		if (name) out.types.push(demangleType(name));
	}
	if (out.types.some((t) => t === 'std::exception') && obj) {
		const ob = await readMemory(src, d, obj + BigInt(ptr), ptr);
		if (ob && ob.length === ptr) {
			const what = ptr === 8 ? u64(ob, 0) : BigInt(u32(ob, 0));
			if (what) out.message = await readCString(src, d, what);
		}
	}
	return out;
}

// ── 호출 스택 추정 (심볼 없이) ──
// x86: EBP 체인을 따라가고, 체인이 없거나 끊긴 구간은 스택 스캔으로 메움. x64·ARM64: 스택 스캔 (+ARM64 LR).
// 스캔은 스택의 값 중 모듈 코드 범위를 가리키는 것을 반환 주소 후보로 본다: 지난 호출의 찌꺼기·함수 포인터가 섞이는 추정.

export type FrameHow = 'ip' | 'ebp' | 'lr' | 'scan';
export type Frame = { addr: bigint; how: FrameHow; sp?: bigint };
export const HOW_LABEL: Record<FrameHow, string> = { ip: '예외·현재 위치', ebp: 'EBP 체인', lr: 'LR 레지스터', scan: '스캔 (추정)' };

/** x86 스택 값이 UTF-16 글자 둘(0x00XX00YY, 둘 다 출력 가능한 ASCII)이면 문자열 조각: 낮은 주소에 로드된 exe 범위에 걸려 가짜 후보가 됨 */
/** 하위 16비트가 0 인 값(0x00300000 같은 크기·플래그)은 반환 주소일 확률이 1/65536 뿐이라 스캔 후보에서 뺀다 */
const roundValue = (v: bigint) => (v & 0xffffn) === 0n;
const utf16Pair = (v: bigint) => (v & 0xff00ff00n) === 0n && (v & 0xffn) >= 0x20n && (v & 0xffn) <= 0x7en && ((v >> 16n) & 0xffn) >= 0x20n && ((v >> 16n) & 0xffn) <= 0x7en;

/**
 * 프레임 수: EBP 체인은 max 까지 따라가고, 스캔 후보는 체인 사이 틈마다 GAP_SCANS 개·전체 SCANS 개까지만
 * (큰 지역 버퍼가 있는 틈에서 찌꺼기가 체인을 밀어내지 않게).
 */
const GAP_SCANS = 4;
const SCANS = 24;

export async function walkStack(src: Source, d: Dump, t: Thread, ctx?: Regs, max = 64): Promise<Frame[]> {
	ctx ??= t.ctx;
	if (!ctx) return [];
	const frames: Frame[] = [{ addr: ctx.ip, how: 'ip', sp: ctx.sp }];
	if (!t.stackSize) return frames;
	// 전체 덤프(Memory64List)는 스레드 목록의 스택 Rva 가 0 이고 스택은 메모리 목록에만 있다
	const mem = t.stackRva ? await src.read(t.stackRva, Math.min(t.stackSize, 4 << 20)) : await readSpan(src, d, t.stackStart, Math.min(t.stackSize, 4 << 20));
	if (!mem.length) return frames;
	const ptr = BigInt(d.ptr);
	const lo = t.stackStart;
	const hi = t.stackStart + BigInt(mem.length);
	const word = (a: bigint) => (d.ptr === 8 ? u64(mem, Number(a - lo)) : BigInt(u32(mem, Number(a - lo))));
	const isCode = (v: bigint) => {
		const m = moduleAt(d, v);
		return !!m && v - m.base >= 0x1000n;
	};
	if (d.sys?.arch === 'arm64') {
		const lr = ctx.list.find(([k]) => k === 'lr')?.[1];
		if (lr && isCode(lr) && lr !== ctx.ip) frames.push({ addr: lr, how: 'lr' });
	}
	let scans = 0;
	const scan = (from: bigint, to: bigint, cap: number) => {
		let n = 0;
		for (let a = from - ((from - lo) % ptr); a + ptr <= to && n < cap && scans < SCANS && frames.length < max; a += ptr) {
			if (a < lo) continue;
			const v = word(a);
			if (!isCode(v) || roundValue(v) || (d.ptr === 4 && utf16Pair(v)) || frames[frames.length - 1].addr === v) continue;
			frames.push({ addr: v, how: 'scan', sp: a });
			scans++;
			n++;
		}
	};
	let cursor = ctx.sp >= lo && ctx.sp < hi ? ctx.sp : lo;
	if (d.ptr === 4 && d.sys?.arch !== 'arm') {
		let bp = ctx.fp ?? 0n;
		const seen = new Set<bigint>();
		while (frames.length < max && bp >= cursor && bp + 8n <= hi && bp % 4n === 0n && !seen.has(bp)) {
			seen.add(bp);
			const ret = word(bp + 4n);
			if (!isCode(ret)) break;
			// 체인 프레임 자리는 남겨 둔다
			scan(cursor, bp, Math.min(GAP_SCANS, max - frames.length - 1));
			frames.push({ addr: ret, how: 'ebp', sp: bp + 4n });
			cursor = bp + 8n;
			const next = word(bp);
			if (next <= bp) break;
			bp = next;
		}
	}
	scan(cursor, hi, SCANS);
	return frames;
}

/**
 * 기본으로 보여 줄 프레임. 체인(EBP·LR)이 3프레임 이상이면 체인과 첫 틈(예외 지점과 첫 체인 프레임 사이: 크래시 난 함수가
 * 프레임 포인터 없이 컴파일됐을 수 있음)의 스캔 후보만, 그 밖의 스캔 후보는 숨긴다. 같은 주소의 스캔 후보는 처음 것만.
 * all 이면 전부. i 는 전체 목록에서의 번호.
 */
export function visibleFrames(frames: Frame[], all = false): { shown: { f: Frame; i: number }[]; hidden: number } {
	const indexed = frames.map((f, i) => ({ f, i }));
	if (all) return { shown: indexed, hidden: 0 };
	const chained = frames.filter((f) => f.how === 'ebp' || f.how === 'lr').length;
	const firstChain = frames.findIndex((f) => f.how === 'ebp' || f.how === 'lr');
	const seen = new Set<bigint>();
	const shown = indexed.filter(({ f, i }) => {
		if (f.how !== 'scan') return true;
		if (chained >= 3 && i > firstChain) return false;
		if (seen.has(f.addr)) return false;
		seen.add(f.addr);
		return true;
	});
	return { shown, hidden: frames.length - shown.length };
}

/** 스택에서 처음 만나는 앱·외부 코드 (Windows·알려진 런타임 제외). 체인·LR·현재 위치가 스캔 후보보다 먼저 */
export function firstOwnFrame(d: Dump, frames: Frame[]): Frame | undefined {
	const own = frames.filter((x) => {
		const m = moduleAt(d, x.addr);
		return m && m.kind !== 'system' && !m.role;
	});
	return own.find((x) => x.how !== 'scan') ?? own[0];
}

// ── 링커 .map 파일로 함수 이름 붙이기 (MSVC /MAP) ──

/** 함수 이름 표: 링커 .map 또는 PDB(guid·age 가 있음) */
export type SymMap = { kind?: 'map' | 'pdb'; name: string; timestamp?: number; base: bigint; syms: { rva: number; name: string; raw: string }[]; guid?: string; age?: number; dbiAge?: number };

/** MSVC 장식 이름 일부 풀기: ?Init@CFoo@app@@QAEXXZ → app::CFoo::Init, ??0CFoo@@ → CFoo::CFoo, _main@8 → main (x86) */
export function undecorate(raw: string, x86 = false): string {
	if (raw.startsWith('?')) {
		let body = raw.slice(1);
		let kind = '';
		if (body.startsWith('?0')) [kind, body] = ['ctor', body.slice(2)];
		else if (body.startsWith('?1')) [kind, body] = ['dtor', body.slice(2)];
		else if (body.startsWith('?')) return raw;
		const end = body.indexOf('@@');
		if (end < 0) return raw;
		const parts = body.slice(0, end).split('@');
		if (parts.some((x) => !x || x.includes('?') || /^\d/.test(x))) return raw;
		if (kind) return [...parts].reverse().join('::') + '::' + (kind === 'ctor' ? parts[0] : `~${parts[0]}`);
		return parts.reverse().join('::');
	}
	const m = /^(_|@)?([A-Za-z_$][\w$]*?)(@\d+)?$/.exec(raw);
	if (!m) return raw;
	return x86 && (m[1] || m[3]) ? m[2] : (m[1] ?? '') + m[2];
}

export function parseMap(text: string): SymMap | undefined {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const base = /Preferred load address is\s+([0-9a-f]+)/i.exec(text);
	if (!base || !/Rva\+Base/i.test(text)) return;
	const name = lines.find((l) => l.trim())!.trim();
	const ts = /Timestamp is\s+([0-9a-f]{8})/i.exec(text);
	const b = BigInt('0x' + base[1]);
	const x86 = b <= 0xffffffffn;
	const syms: SymMap['syms'] = [];
	for (const l of lines) {
		const m = /^\s*[0-9a-f]{4}:[0-9a-f]{8,16}\s+(\S+)\s+([0-9a-f]{8,16})\s/i.exec(l);
		if (!m) continue;
		const va = BigInt('0x' + m[2]);
		if (va <= b) continue;
		syms.push({ rva: Number(va - b), raw: m[1], name: undecorate(m[1], x86) });
	}
	if (!syms.length) return;
	syms.sort((a, c) => a.rva - c.rva);
	return { kind: 'map', name, timestamp: ts ? parseInt(ts[1], 16) : undefined, base: b, syms };
}

const stem = (n: string) => lc(n).replace(/\.(exe|dll|sys|ocx|cpl)$/, '');

const pdbStem = (f: string) => lc(basename(f)).replace(/\.pdb$/, '');

/** .map·PDB 가 어느 모듈 것인지. PDB: GUID 가 같은 모듈, 없으면 PDB 파일 이름·모듈 이름이 같은 모듈. .map: 이름, 없으면 타임스탬프 */
export function mapModule(d: Dump, map: SymMap): Module | undefined {
	if (map.guid)
		return d.modules.find((m) => m.pdb?.guid === map.guid) ?? d.modules.find((m) => m.pdb && pdbStem(m.pdb.file) === lc(map.name)) ?? d.modules.find((m) => stem(m.name) === lc(map.name));
	return d.modules.find((m) => stem(m.name) === stem(map.name)) ?? (map.timestamp ? d.modules.find((m) => m.timestamp === map.timestamp) : undefined);
}

/**
 * PDB 가 모듈과 같은 빌드인지. ok: GUID·Age 같음, age: GUID 만 같음(증분 링크 등으로 다시 만든 PDB, 이름이 틀릴 수 있음),
 * guid: 다른 빌드(이름을 붙이지 않음), none: 모듈에 PDB 정보가 없음
 */
export function pdbMatch(m: Module, map: SymMap): 'ok' | 'age' | 'guid' | 'none' {
	if (!m.pdb) return 'none';
	if (m.pdb.guid !== map.guid) return 'guid';
	return m.pdb.age === map.age || m.pdb.age === map.dbiAge ? 'ok' : 'age';
}

/** 주소 → 모듈!함수+오프셋 (맞는 .map 이 없으면 undefined) */
export function symbolize(d: Dump, maps: SymMap[], addr: bigint): string | undefined {
	const m = moduleAt(d, addr);
	if (!m) return;
	// 같은 모듈에 PDB 와 .map 이 다 있으면 빌드가 맞는 PDB 를 먼저
	const cands = maps.filter((x) => mapModule(d, x) === m && !(x.guid && pdbMatch(m, x) === 'guid'));
	const map = cands.find((x) => x.guid && pdbMatch(m, x) === 'ok') ?? cands[0];
	if (!map) return;
	const off = Number(addr - m.base);
	let lo = 0;
	let hi = map.syms.length - 1;
	let best = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (map.syms[mid].rva <= off) [best, lo] = [mid, mid + 1];
		else hi = mid - 1;
	}
	if (best < 0 || off - map.syms[best].rva > 0x100000) return;
	const s = map.syms[best];
	return `${m.name}!${s.name}+${hex(off - s.rva)}`;
}

// ── 주소 → 모듈 ──

export function moduleAt(d: Dump, addr: bigint): Module | undefined {
	return d.modules.find((m) => addr >= m.base && addr < m.end);
}
export function unloadedAt(d: Dump, addr: bigint): Unloaded | undefined {
	return d.unloaded.find((m) => addr >= m.base && addr < m.end);
}
export function where(d: Dump, addr: bigint): string {
	const m = moduleAt(d, addr);
	if (m) return `${m.name}+${hex(addr - m.base)}`;
	const u = unloadedAt(d, addr);
	if (u) return `${u.name} (언로드됨)+${hex(addr - u.base)}`;
	return hex(addr, d.ptr * 2);
}

// ── 진단 ──

export type Report = {
	headline: string;
	level: Level;
	findings: Finding[];
	crashThread?: Thread;
	faultModule?: Module;
	uptimeSec?: number;
	kind: string;
};

const SYM = { label: '심볼 설정 후 자동 분석 (WinDbg)', cmd: '.symfix; .reload; !analyze -v' };
const ECXR = { label: '예외 순간의 스택 (WinDbg)', cmd: '.ecxr; kP' };

function moduleFinding(m: Module, code: number): Finding | undefined {
	const n = lc(m.name);
	const facts = [`${m.name}${m.version ? ` ${m.version}` : ''} (${KIND_LABEL[m.kind]}${m.role ? `, ${m.role}` : ''})`, m.path].filter(Boolean);
	const lmv = { label: '모듈 정보 (WinDbg)', cmd: `lmvm ${m.name.replace(/\.[^.]+$/, '')}` };
	if (m.role && GPU.test(m.role))
		return { level: 'warning', title: `그래픽 드라이버(${m.name}) 안에서 멈춤`, facts, causes: ['그래픽 드라이버 버그 (특정 버전에서만 나는 경우가 많음)', '앱이 D3D·OpenGL 을 잘못 써서 드라이버 안에서 터짐', '오버클럭·발열 같은 하드웨어 불안정'], checks: [{ label: '드라이버 버전 확인 후 최신 또는 한 단계 옛 버전으로', cmd: 'dxdiag' }, lmv] };
	if (m.role && HOOK.test(m.role))
		return { level: 'warning', title: `다른 프로그램이 넣은 DLL(${m.name}) 안에서 멈춤`, facts, causes: [`${m.role} 이 이 프로세스에 들어와 함수를 가로채다 터짐`], checks: [{ label: '그 프로그램을 끄거나 이 앱을 예외로 등록한 뒤 다시 재현', cmd: m.name }, lmv] };
	if (m.kind === 'system') {
		if (n === 'kernelbase.dll' && (code === 0xe06d7363 || code === 0xe0434352 || code === 0xe0434f4d))
			return { level: 'info', title: 'KernelBase 는 예외를 올린 곳일 뿐', facts, causes: ['RaiseException 이 KernelBase 에 있어 C++·.NET 예외는 모두 여기서 멈춘 것으로 보임. 실제로 던진 코드는 스택 위쪽'], checks: [ECXR] };
		if (n === 'ntdll.dll' && code === 0xc0000374)
			return { level: 'info', title: 'ntdll 은 힙 손상을 발견한 곳', facts, causes: ['힙 관리자가 해제·할당 때 손상을 알아챘을 뿐, 덮어쓴 코드는 이전에 실행됨'], checks: [{ label: '손상 순간에 멈추게 PageHeap 켜기 (관리자 cmd)', cmd: 'gflags /p /enable 앱이름.exe /full' }, { label: '힙 상태 (WinDbg)', cmd: '!heap -s' }] };
		if (n === 'ucrtbase.dll' || n === 'msvcrt.dll')
			return { level: 'info', title: `C 런타임(${m.name})에서 종료`, facts, causes: ['abort()·잘못된 인자 처리기처럼 런타임이 스스로 끝냄. 부른 쪽 코드가 원인'], checks: [ECXR] };
		return { level: 'info', title: `Windows 모듈(${m.name}) 안에서 멈춤`, facts, causes: ['Windows 모듈 자체 버그는 드뭅니다. 보통은 앱이 잘못된 인자(해제된 핸들·포인터)를 넘긴 것이라 스택에서 앱 코드를 찾아야 함'], checks: [ECXR, lmv] };
	}
	if (m.kind === 'main' || m.kind === 'app') {
		const checks = [ECXR, lmv];
		if (m.pdb) checks.unshift({ label: '이 빌드의 PDB 위치 지정 후 다시 읽기 (WinDbg)', cmd: `.sympath+ C:\\path\\to\\pdb; .reload /f ${m.name}` });
		return { level: 'error', title: `앱 코드(${m.name}) 안에서 멈춤`, facts: [...facts, ...(m.pdb ? [`필요한 PDB: ${m.pdb.file} (GUID+Age ${m.pdb.key})`] : [])], causes: ['앱 자신의 버그일 가능성이 가장 큼. 같은 빌드의 PDB 로 소스 줄을 찾을 수 있음'], checks };
	}
	if (m.kind === 'shared')
		return { level: 'warning', title: `공용 구성 요소(${m.name}) 안에서 멈춤`, facts, causes: ['Common Files 아래의, 여러 프로그램이 함께 쓰는 구성 요소 (Office·Microsoft 공용 모듈 등)', '그 모듈의 버그이거나 부른 쪽(앱·추가 기능)이 넘긴 잘못된 객체·데이터'], checks: [lmv, ECXR] };
	if (m.role) return { level: 'info', title: `${m.role}(${m.name}) 안에서 멈춤`, facts, causes: ['런타임 안에서 멈췄다면 그 런타임을 부른 앱 코드나 넘긴 데이터가 원인인 경우가 많음'], checks: [ECXR, lmv] };
	return { level: 'warning', title: `외부 모듈(${m.name}) 안에서 멈춤`, facts, causes: ['앱 폴더·Windows 폴더 밖의 DLL: 다른 회사 라이브러리·플러그인·보안 프로그램', '그 DLL 의 버그이거나 앱이 넘긴 잘못된 데이터'], checks: [lmv, ECXR] };
}

/** 예외 코드 풀이 (덤프·이벤트 로그 공통). params 는 있으면 씀 */
/** regs 는 예외 순간 레지스터 (있으면 대상 주소와 같은 레지스터를 찾아 null+오프셋 과 잘못된 포인터 값을 가린다) */
export function codeFinding(code: number, params: bigint[] = [], address?: bigint, ptr: 4 | 8 = 8, regs?: Regs): Finding {
	code >>>= 0;
	const e = EXCEPTIONS[code];
	const facts = [`예외 코드 ${hex32(code)} (${e?.name ?? '알려지지 않은 코드'})`];
	const causes = [...(e?.causes ?? [])];
	const checks = [SYM, ECXR];
	let title = e?.title ?? '예외로 종료';
	let level: Level = 'error';
	if (code === 0xc0000005 && params.length >= 2) {
		const op = Number(params[0]);
		const target = params[1];
		let same: string[] = [];
		facts.push(`${AV_OP[op] ?? `동작 ${op}`} 대상 주소 ${hex(target, ptr * 2)}`);
		if (target === 0xffffffffffffffffn && ptr === 8) {
			title = '잘못된 메모리 접근: 쓰레기 포인터 (정규 주소가 아님)';
			causes.unshift('x64 에서 쓸 수 없는 주소(비정규)라 Windows 가 0xFFFFFFFFFFFFFFFF 로 보고: 덮어써진·초기화 안 된 포인터');
		} else if (target && target < 0x10000n && (same = sameRegs(regs, target)).length) {
			title = `잘못된 메모리 접근: 잘못된 포인터 값 ${hex(target)} ${AV_OP[op] ?? ''}`.trim();
			facts.push(`레지스터 ${same.join('·')} 가 ${hex(target)}: null + 오프셋이 아니라 포인터 값 자체가 ${hex(target)}`);
			causes.splice(0, causes.length, '정수·bool·핸들·개수 같은 값을 포인터로 씀 (잘못된 캐스트, union, 순서가 다른 구조체)', '초기화하지 않은 포인터 멤버·지역 변수', '해제된 뒤 다른 값으로 덮어써진 객체의 포인터 멤버 (해제 뒤 사용)', '스레드 사이에서 잠금 없이 같은 객체를 고치고 지움');
		} else if (target < 0x10000n) {
			title = `잘못된 메모리 접근: null 포인터 ${AV_OP[op] ?? ''}${target ? ` (null + ${hex(target)})` : ''}`;
			causes.splice(
				0,
				causes.length,
				target ? `null 객체의 멤버(오프셋 ${hex(target)})를 읽거나 씀: 포인터 검사 누락` : 'null 포인터를 검사 없이 따라감',
				'이미 정리된(종료 중·닫힌 창의) 객체에 대해 함수가 불림: 정리 순서, 늦게 도착한 콜백·메시지',
				'초기화하지 않았거나 실패한 생성·조회 결과(null)를 그대로 씀',
				'스레드 사이에서 잠금 없이 같은 객체를 고치고 지움'
			);
			// MSVC 의 this·첫 인자 레지스터 (x64: rcx, x86 thiscall: ecx)
			const thisReg = ptr === 8 ? 'rcx' : 'ecx';
			if (regs?.list.some(([k, v]) => k === thisReg && v === 0n)) facts.push(`${thisReg}(첫 인자, C++ 멤버 함수면 this)가 0: null 객체에 대해 함수가 불렸을 가능성 (함수 안에서 ${thisReg} 를 이미 다른 값으로 썼을 수도 있음)`);
		} else if (op === 8) {
			title = '잘못된 메모리 접근: 실행할 수 없는 곳으로 점프';
			causes.unshift(address !== undefined && address === target ? '함수 포인터·vtable 이 해제된 메모리를 가리킴 (해제된 객체의 가상 함수 호출, 언로드된 DLL 의 콜백)' : '데이터 영역을 코드로 실행');
		} else {
			const t = Number(target & 0xffffffffn) >>> 0;
			const pat: Record<number, string> = { 0xfeeefeee: '해제된 힙 (디버그 힙 0xFEEEFEEE)', 0xdddddddd: '해제된 메모리 (디버그 CRT 0xDDDDDDDD)', 0xcdcdcdcd: '초기화 안 된 힙 (디버그 CRT 0xCDCDCDCD)', 0xcccccccc: '초기화 안 된 지역 변수 (0xCCCCCCCC)', 0xbaadf00d: '초기화 안 된 HeapAlloc (0xBAADF00D)', 0xabababab: '힙 블록 끝을 넘김 (0xABABABAB)' };
			const key = Object.keys(pat).map(Number).find((k) => (t & 0xfffff000) === (k & 0xfffff000) || t === k);
			if (key !== undefined) causes.unshift(`대상 주소가 ${pat[key]} 무늬: 그 상태의 메모리 안 포인터를 따라감`);
		}
		if (params.length >= 3 && op === 8) facts.push('DEP(데이터 실행 방지)가 막음');
	}
	if (code === 0xc0000006 && params.length >= 3) facts.push(`페이지를 읽지 못한 이유 NTSTATUS ${hex32(Number(params[2]))}${EXCEPTIONS[Number(params[2]) >>> 0] ? ` (${EXCEPTIONS[Number(params[2]) >>> 0].name})` : ''}`);
	if (code === 0xc0000409 && params.length >= 1) {
		const ff = Number(params[0]);
		const f = FAST_FAIL[ff];
		facts.push(`fail-fast 코드 ${ff}${f ? ` (FAST_FAIL_${f[0]})` : ''}`);
		if (f) {
			title = `fail-fast 종료: ${f[1].split(':')[0]}`;
			causes.splice(0, causes.length, f[1]);
		}
		if (ff === 7) causes.push('std::terminate 가 불렸는지: 앞선 C++ 예외, 순수 가상 함수 호출(purecall), set_terminate 처리기');
	}
	if (code === 0xc00000fd) checks.push({ label: '반복되는 프레임 찾기 (WinDbg)', cmd: '.ecxr; k 200' });
	if (code === 0xc0000374) checks.push({ label: '손상 순간에 멈추게 PageHeap 켜기 (관리자 cmd)', cmd: 'gflags /p /enable 앱이름.exe /full' });
	if (code === 0xe0434352 || code === 0xe0434f4d) checks.splice(0, checks.length, { label: '.NET 예외와 관리 스택 (dotnet-dump)', cmd: 'dotnet-dump analyze 덤프.dmp\n> pe\n> clrstack' }, { label: 'WinDbg 에서 (.NET Core·5+ / Framework)', cmd: '.loadby sos coreclr; !pe; !clrstack\n.loadby sos clr; !pe; !clrstack' }, { label: '예외 메시지·스택은 이벤트 뷰어의 .NET Runtime(1026) 에도 남음', cmd: 'eventvwr.msc' });
	if (code === 0x80000003 || code === 0x4000001f) level = 'warning';
	if (code === 0x406d1388) level = 'info';
	if (!e) causes.push('코드의 첫 자리가 E 이면 프로그램이 정의한 소프트웨어 예외 (RaiseException)');
	return { level, title, facts, causes, checks };
}

const NOT_GP = new Set(['eip', 'rip', 'pc', 'esp', 'rsp', 'sp', 'lr']);
function sameRegs(regs: Regs | undefined, v: bigint): string[] {
	return regs ? regs.list.filter(([k, x]) => !NOT_GP.has(k) && x === v).map(([k]) => k) : [];
}

export function analyzeDump(d: Dump): Report {
	const F: Finding[] = [];
	const e = d.exception;
	const crashThread = e ? d.threads.find((t) => t.id === e.threadId) : undefined;
	const uptimeSec = d.createTime && d.time >= d.createTime ? d.time - d.createTime : undefined;
	let faultModule: Module | undefined;
	let headline = '';
	let level: Level = 'info';
	const kind = d.full ? '전체 메모리 덤프' : '미니덤프';

	if (d.sys && !d.sys.windows) {
		F.push({ level: 'info', title: `${d.sys.os} 에서 만든 Crashpad·Breakpad 덤프`, facts: [`플랫폼 ID ${hex(d.sys.platformId)}`], causes: ['예외 코드 자리에 신호 번호·Mach 예외가 들어 있어 Windows 예외 풀이가 맞지 않을 수 있음'], checks: [{ label: 'rust-minidump 로 스택 풀기 (심볼 파일 필요)', cmd: 'minidump-stackwalk 덤프.dmp 심볼폴더' }] });
	}

	if (e) {
		const code = e.code >>> 0;
		const cf = codeFinding(code, e.params, e.address, d.ptr, e.ctx ?? crashThread?.ctx);
		faultModule = moduleAt(d, e.address);
		const whereText = where(d, e.address);
		cf.facts.splice(1, 0, `예외 주소 ${hex(e.address, d.ptr * 2)} = ${whereText}`, `스레드 ${e.threadId} (${hex(e.threadId)})${crashThread?.name ? ` "${crashThread.name}"` : ''}`);
		if (e.nested) cf.facts.push(`중첩 예외 레코드 ${hex(e.nested)} 가 있음 (예외 처리 중 또 예외)`);
		if (code === 0xe06d7363 && d.cpp) {
			if (d.cpp.types.length) {
				cf.title = `처리하지 않은 C++ 예외: ${d.cpp.types[0]}`;
				cf.facts.push(`예외 타입: ${d.cpp.types.join(' → ')}`);
				if (d.cpp.message !== undefined) cf.facts.push(`what(): ${d.cpp.message}`);
				const t = d.cpp.types[0];
				if (/bad_alloc/.test(t)) cf.causes.unshift('new 가 메모리를 받지 못함: 32비트 주소 공간 고갈·누수·한 번에 너무 큰 할당');
				if (/out_of_range/.test(t)) cf.causes.unshift('at()·substr() 에 범위 밖 인덱스');
				if (/system_error/.test(t)) cf.causes.unshift('std::thread·mutex·파일 함수의 OS 오류 (join 안 한 스레드 소멸 등)');
			} else cf.facts.push(d.full ? '예외 타입 정보를 덤프 메모리에서 찾지 못함' : '예외 타입 이름은 미니덤프에 없는 메모리(모듈 이미지)에 있어 읽지 못함 (전체 덤프면 읽힘)');
		}
		if (!faultModule) {
			const u = unloadedAt(d, e.address);
			const jit = d.modules.find((m) => ['coreclr.dll', 'clr.dll', 'jvm.dll', 'mscorwks.dll'].includes(lc(m.name)));
			if (u) {
				F.push({ level: 'error', title: `이미 언로드된 DLL(${u.name})의 코드를 실행하려 함`, facts: [`${hex(e.address)} 는 언로드된 ${u.path || u.name} 범위 (${hex(u.base)}~${hex(u.end)})`], causes: ['DLL 을 FreeLibrary 한 뒤에도 그 안의 콜백·타이머·스레드·훅이 남아 있음', '플러그인 해제 순서 문제'], checks: [{ label: '언로드된 모듈 목록 (WinDbg)', cmd: 'lm; !dlls -u' }] });
			} else if (code === 0xc0000005 || code === 0xc000001d || code === 0xc0000096) {
				F.push({ level: 'warning', title: '예외 주소가 어떤 모듈에도 속하지 않음', facts: [`${hex(e.address)} 는 로드된 모듈 밖`], causes: [jit ? `${jit.name} 이 있어 JIT 로 만든 코드일 수 있음` : '함수 포인터·vtable·반환 주소가 덮어써져 엉뚱한 곳으로 점프', '스택 손상'], checks: [ECXR, { label: '그 주소의 메모리 정보 (WinDbg)', cmd: `!address ${hex(e.address)}` }] });
			}
		}
		F.unshift(cf);
		const callerFact = () => {
			const f = firstOwnFrame(d, d.crashStack.slice(1));
			return f ? `스택에서 찾은 첫 앱·외부 코드: ${where(d, f.addr)} (${HOW_LABEL[f.how]})` : undefined;
		};
		if (faultModule) {
			const mf = moduleFinding(faultModule, code);
			if (mf) {
				if (faultModule.kind === 'system' || faultModule.role) {
					const c = callerFact();
					if (c) mf.facts.push(c);
				}
				F.splice(1, 0, mf);
			}
		} else {
			const c = callerFact();
			if (c) cf.facts.push(c);
		}
		headline = `${cf.title} — ${whereText}`;
		level = cf.level;
	} else {
		headline = '예외 정보 없음: 실행 중에 뜬 덤프 (멈춤·느림·메모리 분석용)';
		level = 'info';
		const main = d.threads[0];
		const busy = d.threads.filter((t) => t.userSec !== undefined).sort((a, b) => (b.userSec! + b.kernelSec!) - (a.userSec! + a.kernelSec!)).slice(0, 3).filter((t) => t.userSec! + t.kernelSec! > 1);
		const facts = ['Exception 스트림이 없음: 작업 관리자 "덤프 파일 만들기"·procdump·디버거로 프로세스를 멈추지 않고 찍은 덤프'];
		if (main?.ctx) facts.push(`첫 스레드(보통 UI·메인) ${main.id} 는 ${where(d, main.ctx.ip)} 에 있음`);
		for (const t of busy) facts.push(`CPU 를 많이 쓴 스레드 ${t.id}${t.name ? ` "${t.name}"` : ''}: 사용자 ${t.userSec!.toFixed(1)}초·커널 ${t.kernelSec!.toFixed(1)}초, 지금 ${t.ctx ? where(d, t.ctx.ip) : '?'}`);
		F.push({ level: 'info', title: headline, facts, causes: ['응답 없음이면 메인 스레드가 무엇을 기다리는지(잠금·I/O·다른 스레드)', 'CPU 100% 면 CPU 시간이 큰 스레드가 도는 곳', '한 번만 찍으면 흐름을 알기 어려움: 몇 초 간격으로 2~3번 찍어 비교'], checks: [{ label: '모든 스레드의 스택 (WinDbg)', cmd: '.symfix; .reload; ~*k' }, { label: '스레드별 CPU 시간 (WinDbg)', cmd: '!runaway 7' }, { label: '잠금 대기 (WinDbg)', cmd: '!locks' }, { label: '멈춤 덤프를 몇 초 간격으로 3번 (Sysinternals)', cmd: 'procdump -ma -s 5 -n 3 앱이름.exe' }] });
	}

	if (d.wow64)
		F.push({ level: 'warning', title: '32비트 프로세스를 64비트 도구로 덤프함', facts: ['x64 덤프에 wow64.dll·wow64cpu.dll 이 있음: 스레드 레지스터가 32비트 코드가 아닌 WOW64 전환 지점'], causes: ['64비트 작업 관리자로 32비트 앱을 덤프하면 생김'], checks: [{ label: 'WinDbg 에서 32비트로 전환', cmd: '.effmach x86\n!wow64exts.sw' }, { label: '다음에는 32비트 작업 관리자나 procdump 로', cmd: 'C:\\Windows\\SysWOW64\\taskmgr.exe' }] });

	if (uptimeSec !== undefined && e && uptimeSec <= 10)
		F.push({ level: 'info', title: `시작한 지 ${uptimeSec}초 만에 멈춤`, facts: [`프로세스 시작 ${new Date(d.createTime! * 1000).toISOString()} → 덤프 ${new Date(d.time * 1000).toISOString()}`], causes: ['초기화 중 오류: 설정 파일·DLL 버전·권한·없는 폴더', '특정 PC 에서만 나면 그 PC 의 환경(재배포 패키지·보안 프로그램·드라이버) 차이'], checks: [{ label: '시작 과정의 파일·레지스트리 접근 보기 (Sysinternals)', cmd: 'procmon' }] });

	const debugRt = d.modules.filter((m) => /^(msvcr\d+d|msvcp\d+d|vcruntime\d+(_1)?d|ucrtbased|concrt\d+d|mfc\d+u?d)\.dll$/i.test(m.name));
	const debugBuild = d.modules.filter((m) => m.kind !== 'system' && !debugRt.includes(m) && m.pdb && /[\\/]debug[\\/]/i.test(m.pdb.file));
	if (debugRt.length || debugBuild.length) {
		// 디버그 런타임과 짝이 되는 릴리스 런타임 (MSVCR120D ↔ msvcr120, ucrtbased ↔ ucrtbase)
		const pairs = debugRt.flatMap((m) => {
			const rel = lc(m.name).replace(/d\.dll$/, '.dll');
			return d.modules.filter((x) => lc(x.name) === rel);
		});
		const facts = [...debugRt.map((m) => `디버그 런타임 ${m.name}${m.version ? ` ${m.version}` : ''}`), ...debugBuild.map((m) => `${m.name}: PDB 경로가 Debug 빌드 (${m.pdb!.file})`)];
		if (pairs.length) facts.push(`짝이 되는 릴리스 런타임도 함께 로드됨: ${pairs.map((m) => m.name).join(', ')}`);
		F.push({ level: 'warning', title: '디버그 빌드 DLL·디버그 런타임이 섞여 있음', facts, causes: ['디버그 CRT 와 릴리스 CRT 는 힙이 따로라, 한쪽에서 할당한 메모리를 다른 쪽에서 해제하거나 std::string·컨테이너를 DLL 경계로 넘기면 깨짐', '디버그 런타임은 재배포가 허용되지 않아 다른 PC 에는 없을 수 있음'], checks: [{ label: '각 DLL 이 어느 CRT 를 쓰는지 (VS 개발자 명령 프롬프트)', cmd: 'dumpbin /dependents 모듈.dll' }] });
	}
	const vendor = (p: string) => /\\(?:Program Files(?: \(x86\))?|ProgramData)\\([^\\]+)\\/i.exec(p)?.[1];
	const outside = d.modules.filter((m) => m.kind === 'other' && !m.role && m !== faultModule);
	if (outside.length)
		F.push({ level: 'info', title: `앱·Windows 폴더 밖에서 들어온 DLL ${outside.length}개`, facts: outside.slice(0, 12).map((m) => `${m.name}${m.version ? ` ${m.version}` : ''}${vendor(m.path) ? ` (${vendor(m.path)})` : ''}`), causes: ['보안 프로그램·입력기·장치 유틸리티 같은 다른 프로그램이 넣은 DLL 일 수 있음: 그 프로그램이 없는 PC 에서도 재현되는지 볼 것'], checks: [] });

	const hooks = d.modules.filter((m) => m !== faultModule && m.role && HOOK.test(m.role));
	if (hooks.length) F.push({ level: 'info', title: `다른 프로그램이 넣은 DLL ${hooks.length}개`, facts: hooks.map((m) => `${m.name}: ${m.role}`), causes: ['직접 원인이 아니어도 재현 조건이 될 수 있음: 끄고 다시 재현해 볼 것'], checks: [] });

	if (d.unloaded.length && !F.some((f) => /언로드된 DLL/.test(f.title)))
		F.push({ level: 'info', title: `언로드된 모듈 ${d.unloaded.length}개`, facts: d.unloaded.slice(0, 8).map((u) => `${u.name} (${hex(u.base)})`), causes: ['플러그인·동적 로드 DLL. 크래시 주소와 겹치지 않으면 대개 무관'], checks: [] });

	if (d.handles && d.handles.total >= 10000)
		F.push({ level: 'warning', title: `핸들이 ${d.handles.total.toLocaleString()}개 열려 있음`, facts: d.handles.byType.slice(0, 5).map(([t, n]) => `${t}: ${n.toLocaleString()}`), causes: ['닫지 않는 핸들 누수 (CloseHandle·Dispose 누락)'], checks: [{ label: '핸들 추적 켜고 재현 (WinDbg)', cmd: '!htrace -enable' }] });

	if (d.threads.length >= 500) F.push({ level: 'warning', title: `스레드가 ${d.threads.length}개`, facts: [], causes: ['스레드를 만들고 끝내지 않음, 스레드 풀 고갈로 계속 늘어남'], checks: [{ label: '스레드 시작 위치 묶어 보기 (WinDbg)', cmd: '~*k 3' }] });

	if (d.sys?.compatVersion)
		F.push({ level: 'info', title: 'OS 버전 6.2.9200 은 실제 버전이 아닐 수 있음', facts: ['덤프의 OS 버전이 6.2.9200 (Windows 8)'], causes: ['OS 지원 매니페스트가 없는 앱은 Windows 8.1·10·11 에서도 이 버전을 받음: 앱이 자기 dbghelp 로 덤프를 쓰면 이 값이 들어감'], checks: [{ label: '실제 버전은 그 PC 에서 확인', cmd: 'winver' }] });
	else if (d.sys?.windows && d.sys.major === 6 && d.sys.minor <= 3) F.push({ level: 'info', title: `${d.sys.os}: 지원이 끝난 Windows`, facts: [`${d.sys.major}.${d.sys.minor}.${d.sys.build}`], causes: ['새 런타임·라이브러리가 쓰는 API 가 없어 생기는 오류일 수 있음'], checks: [] });

	if (!d.full && d.memoryBytes < 4 * 1024 * 1024)
		F.push({ level: 'info', title: '메모리가 거의 없는 미니덤프', facts: [`담긴 메모리 ${(d.memoryBytes / 1024).toFixed(0)} KB (스택 위주)`], causes: ['힙·전역 변수·예외 객체 내용은 볼 수 없음. 원인이 안 보이면 전체 덤프를 받을 것'], checks: [{ label: '전체 덤프 받기 (Sysinternals procdump, 처리하지 않은 예외에서)', cmd: 'procdump -ma -e -x C:\\dumps 앱이름.exe' }, { label: '또는 WER 로 자동 전체 덤프 (레지스트리, DumpType 2)', cmd: 'reg add "HKLM\\SOFTWARE\\Microsoft\\Windows\\Windows Error Reporting\\LocalDumps\\앱이름.exe" /v DumpType /t REG_DWORD /d 2' }] });

	return { headline, level, findings: F, crashThread, faultModule, uptimeSec, kind };
}

// ── 커널 덤프 (블루스크린) ──

export type KernelDump = { bits: 32 | 64; build: number; checked: boolean; machine: number; cpus: number; bugcheck: number; params: bigint[]; dumpType?: number; time?: number };

export async function parseKernelDump(src: Source): Promise<KernelDump> {
	const b = await src.read(0, 0x1000);
	if (!isKernelDump(b)) throw new Error('커널 덤프(PAGEDU64·PAGEDUMP)가 아닙니다');
	const bits = u32(b, 4) === 0x34365544 ? 64 : 32;
	const k: KernelDump =
		bits === 64
			? { bits, checked: u32(b, 8) === 0xc, build: u32(b, 12), machine: u32(b, 48), cpus: u32(b, 52), bugcheck: u32(b, 56), params: [u64(b, 64), u64(b, 72), u64(b, 80), u64(b, 88)] }
			: { bits, checked: u32(b, 8) === 0xc, build: u32(b, 12), machine: u32(b, 32), cpus: u32(b, 36), bugcheck: u32(b, 40), params: [44, 48, 52, 56].map((o) => BigInt(u32(b, o))) };
	if (bits === 64 && b.length >= 0xfb0) {
		const t = u32(b, 0xf98);
		if (t >= 1 && t <= 6) k.dumpType = t;
		const ms = filetimeMs(u64(b, 0xfa8));
		if (ms && ms > Date.UTC(2000, 0, 1) && ms < Date.UTC(2100, 0, 1)) k.time = ms;
	}
	return k;
}

export const DUMP_TYPES: Record<number, string> = { 1: '전체 메모리 덤프', 2: '커널 메모리 덤프', 4: '작은 메모리 덤프 (Minidump 폴더)', 5: '전체 메모리 덤프 (비트맵)', 6: '커널 메모리 덤프 (비트맵)' };

type Bug = { name: string; desc: string; causes: string[] };
export const BUGCHECKS: Record<number, Bug> = {
	0x0a: { name: 'IRQL_NOT_LESS_OR_EQUAL', desc: '높은 IRQL 에서 페이징 가능한·잘못된 메모리에 접근', causes: ['드라이버 버그', '불안정한 메모리(RAM)·오버클럭'] },
	0x19: { name: 'BAD_POOL_HEADER', desc: '커널 풀 블록 머리가 손상됨', causes: ['드라이버가 풀 메모리를 넘겨 씀'] },
	0x1a: { name: 'MEMORY_MANAGEMENT', desc: '메모리 관리자 내부 오류', causes: ['RAM 불량', '드라이버의 메모리 손상'] },
	0x1e: { name: 'KMODE_EXCEPTION_NOT_HANDLED', desc: '커널 모드에서 처리하지 않은 예외', causes: ['드라이버 버그 (첫 인자가 예외 코드, 둘째가 주소)'] },
	0x3b: { name: 'SYSTEM_SERVICE_EXCEPTION', desc: '시스템 호출 처리 중 예외', causes: ['드라이버·보안 프로그램·그래픽 드라이버 버그'] },
	0x50: { name: 'PAGE_FAULT_IN_NONPAGED_AREA', desc: '없는 메모리 주소를 참조', causes: ['드라이버 버그', 'RAM 불량', '보안 프로그램'] },
	0x7a: { name: 'KERNEL_DATA_INPAGE_ERROR', desc: '커널 데이터를 페이지 파일에서 읽지 못함', causes: ['디스크·SSD·케이블 불량', '페이지 파일 손상'] },
	0x7b: { name: 'INACCESSIBLE_BOOT_DEVICE', desc: '부팅 장치에 접근하지 못함', causes: ['저장 장치 드라이버(SATA·NVMe·RAID) 문제, BIOS 의 SATA 모드 변경'] },
	0x7e: { name: 'SYSTEM_THREAD_EXCEPTION_NOT_HANDLED', desc: '시스템 스레드에서 처리하지 않은 예외', causes: ['드라이버 버그 (첫 인자가 예외 코드)'] },
	0x7f: { name: 'UNEXPECTED_KERNEL_MODE_TRAP', desc: '예상치 못한 커널 트랩 (이중 오류 등)', causes: ['커널 스택 넘침', '하드웨어 불량·오버클럭'] },
	0x9f: { name: 'DRIVER_POWER_STATE_FAILURE', desc: '절전·깨우기 중 드라이버가 응답하지 않음', causes: ['장치 드라이버의 전원 처리 버그 (USB·무선랜·그래픽)'] },
	0xbe: { name: 'ATTEMPTED_WRITE_TO_READONLY_MEMORY', desc: '읽기 전용 메모리에 씀', causes: ['드라이버 버그'] },
	0xc2: { name: 'BAD_POOL_CALLER', desc: '잘못된 풀 요청', causes: ['드라이버가 이중 해제 등 풀 API 를 잘못 씀'] },
	0xc4: { name: 'DRIVER_VERIFIER_DETECTED_VIOLATION', desc: 'Driver Verifier 가 위반을 잡음', causes: ['Verifier 대상 드라이버의 버그 (Verifier 를 켜 둔 상태)'] },
	0xd1: { name: 'DRIVER_IRQL_NOT_LESS_OR_EQUAL', desc: '드라이버가 높은 IRQL 에서 페이징 가능한·잘못된 메모리에 접근', causes: ['네트워크·저장 장치·보안 드라이버 버그'] },
	0xe2: { name: 'MANUALLY_INITIATED_CRASH', desc: '사용자가 일부러 일으킨 크래시', causes: ['키보드(CrashOnCtrlScroll)·NotMyFault'] },
	0xea: { name: 'THREAD_STUCK_IN_DEVICE_DRIVER', desc: '장치 드라이버 안에서 스레드가 빠져나오지 못함', causes: ['그래픽 드라이버·GPU 문제'] },
	0xef: { name: 'CRITICAL_PROCESS_DIED', desc: '필수 시스템 프로세스가 끝남', causes: ['시스템 파일 손상', '저장 장치 오류', '보안 프로그램이 시스템 프로세스를 종료'] },
	0xf4: { name: 'CRITICAL_OBJECT_TERMINATION', desc: '필수 프로세스·스레드가 끝남', causes: ['저장 장치 오류', '시스템 파일 손상'] },
	0xfc: { name: 'ATTEMPTED_EXECUTE_OF_NOEXECUTE_MEMORY', desc: '실행 불가 메모리를 실행', causes: ['드라이버 버그·악성 코드'] },
	0x101: { name: 'CLOCK_WATCHDOG_TIMEOUT', desc: '한 CPU 가 클록 인터럽트에 응답하지 않음', causes: ['CPU·메인보드 불안정, 오버클럭, BIOS'] },
	0x116: { name: 'VIDEO_TDR_FAILURE', desc: '그래픽 드라이버 재설정 실패', causes: ['그래픽 드라이버·GPU 과열·전원'] },
	0x117: { name: 'VIDEO_TDR_TIMEOUT_DETECTED', desc: '그래픽 드라이버가 제때 응답하지 않음', causes: ['그래픽 드라이버·GPU'] },
	0x124: { name: 'WHEA_UNCORRECTABLE_ERROR', desc: '하드웨어가 고칠 수 없는 오류를 보고', causes: ['CPU·RAM·메인보드 하드웨어 오류, 오버클럭·전압, 과열'] },
	0x133: { name: 'DPC_WATCHDOG_VIOLATION', desc: 'DPC 가 너무 오래 실행됨', causes: ['저장 장치(SSD 펌웨어·드라이버)·네트워크·그래픽 드라이버'] },
	0x139: { name: 'KERNEL_SECURITY_CHECK_FAILURE', desc: '커널 자료 구조 손상 (fail-fast)', causes: ['드라이버가 리스트·버퍼를 망가뜨림'] },
	0x13a: { name: 'KERNEL_MODE_HEAP_CORRUPTION', desc: '커널 힙 손상', causes: ['드라이버 버그'] },
	0x144: { name: 'BUGCODE_USB3_DRIVER', desc: 'USB 3 드라이버 오류', causes: ['USB 컨트롤러·장치 드라이버'] },
	0x154: { name: 'UNEXPECTED_STORE_EXCEPTION', desc: '메모리 압축 저장소 예외', causes: ['저장 장치·RAM 오류'] },
	0xdeaddead: { name: 'MANUALLY_INITIATED_CRASH1', desc: '디버거로 일부러 일으킨 크래시', causes: ['.crash 명령'] }
};

export function analyzeKernel(k: KernelDump): { headline: string; findings: Finding[] } {
	const code = k.bugcheck >>> 0;
	const base = code & ~0x10000000;
	const b = BUGCHECKS[code] ?? BUGCHECKS[base];
	const facts = [`버그체크 ${hex32(code)}${b ? ` (${b.name})` : ''}`, `인자 ${k.params.map((p) => hex(p)).join(', ')}`, `Windows 빌드 ${k.build}${k.checked ? ' (checked)' : ''}, CPU ${k.cpus}개, ${k.bits}비트${k.dumpType ? `, ${DUMP_TYPES[k.dumpType]}` : ''}`];
	if (k.time) facts.push(`크래시 시각 ${new Date(k.time).toISOString()}`);
	const causes = [...(b?.causes ?? ['알려지지 않은 버그체크: Microsoft 문서의 Bug Check Code Reference 에서 코드로 찾기'])];
	if ((base === 0x1e || base === 0x3b || base === 0x7e) && k.params[0]) {
		const ec = Number(k.params[0] & 0xffffffffn) >>> 0;
		facts.push(`커널 예외 코드 ${hex32(ec)} (${excName(ec)}), 주소 ${hex(k.params[1])}`);
	}
	if (base === 0x50) facts.push(`참조한 주소 ${hex(k.params[0])}, ${({ 0: '읽기', 1: '쓰기', 2: '실행', 10: '실행' } as Record<number, string>)[Number(k.params[1])] ?? `동작 ${k.params[1]}`}, 접근한 코드 ${hex(k.params[2])}`);
	if (base === 0x0a || base === 0xd1) facts.push(`주소 ${hex(k.params[0])}, IRQL ${k.params[1]}, ${({ 0: '읽기', 1: '쓰기', 8: '실행' } as Record<number, string>)[Number(k.params[2])] ?? `동작 ${k.params[2]}`}, 코드 ${hex(k.params[3])}`);
	if (base === 0x139 && FAST_FAIL[Number(k.params[0])]) facts.push(`fail-fast ${Number(k.params[0])}: ${FAST_FAIL[Number(k.params[0])][1]}`);
	if (base === 0x133) facts.push(Number(k.params[0]) === 0 ? 'DPC 하나가 너무 오래 실행됨' : 'DPC 누적 시간 초과');
	const findings: Finding[] = [
		{
			level: 'error',
			title: `블루스크린: ${b?.name ?? hex32(code)}${b ? ` — ${b.desc}` : ''}`,
			facts,
			causes,
			checks: [
				{ label: '원인 드라이버 찾기 (WinDbg, MODULE_NAME·IMAGE_NAME 줄)', cmd: '.symfix; .reload; !analyze -v' },
				{ label: '그 드라이버의 버전·날짜 (WinDbg)', cmd: 'lmvm 드라이버이름' },
				{ label: '같은 코드가 반복되면 메모리 검사 / 시스템 파일 검사', cmd: 'mdsched.exe\nsfc /scannow' }
			]
		},
		{ level: 'info', title: '커널 덤프는 헤더만 읽습니다', facts: ['원인 드라이버·스택은 커널 메모리를 풀어야 해서 WinDbg 가 필요'], causes: [], checks: [] }
	];
	return { headline: `블루스크린 ${hex32(code)}${b ? ` ${b.name}` : ''}`, findings };
}

// ── 글: 이벤트 뷰어·WER ──

export type TextCrash = {
	source: 'event1000' | 'event1001' | 'event1026' | 'wer';
	eventType?: string;
	/** 크래시 종류가 아닌 WER 보고(AppHang·설치 오류 등)의 문제 서명 P1.. 과 첨부 파일 */
	signature?: string[];
	attachments?: string[];
	app?: string;
	appVersion?: string;
	appPath?: string;
	module?: string;
	moduleVersion?: string;
	modulePath?: string;
	code?: number;
	offset?: string;
	data?: string;
	dotnet?: { exception?: string; message?: string; framework?: string; stack: string[] };
};

const pick = (t: string, re: RegExp) => re.exec(t)?.slice(1);
/** 0x00000000005991be → 0x5991be */
const shortHex = (h?: string) => (h && /^(0x)?[0-9a-f]+$/i.test(h) ? '0x' + (h.replace(/^0x/i, '').replace(/^0+(?=.)/, '').toLowerCase()) : h);

/** WER 문제 서명(Report.wer 의 Sig[], 이벤트 1001 의 P1..)을 이벤트 종류에 맞게 풀기 */
function fromSignature(c: TextCrash, sig: string[], byName: (re: RegExp) => string | undefined = () => undefined): TextCrash {
	const e = c.eventType ?? '';
	const v = (i: number) => sig[i] || undefined;
	if (/^CLR20r3$/i.test(e)) {
		Object.assign(c, { app: v(0), appVersion: v(1), module: v(3), moduleVersion: v(4), code: 0xe0434352, dotnet: { exception: v(8), stack: [] } });
		return c;
	}
	if (/^(APPCRASH|MoAppCrash|BEX64|BEX|MoBEX)$/i.test(e)) {
		const bex = /BEX/i.test(e);
		c.app = byName(/^Application Name$/i) ?? v(0);
		c.appVersion = byName(/^Application Version$/i) ?? v(1);
		c.module = byName(/^Fault Module Name$/i) ?? v(3);
		c.moduleVersion = byName(/^Fault Module Version$/i) ?? v(4);
		const code = byName(/^Exception Code$/i) ?? v(bex ? 7 : 6);
		c.offset = shortHex(byName(/^Exception Offset$/i) ?? v(bex ? 6 : 7));
		c.data = byName(/^Exception Data$/i) ?? (bex ? v(8) : undefined);
		if (code && /^(0x)?[0-9a-f]{1,8}$/i.test(code)) c.code = parseInt(code.replace(/^0x/i, ''), 16) >>> 0;
		return c;
	}
	// 크래시가 아닌 보고: 응답 없음(AppHang*), 설치·업데이트 오류(crashpad_log 등)
	c.app = v(0);
	c.appVersion = v(1) && /^\d+(\.\d+)+$/.test(v(1)!) ? v(1) : undefined;
	c.signature = sig.map((x, i) => (x ? `P${i + 1}: ${x}` : '')).filter(Boolean);
	return c;
}

const NON_CRASH: [RegExp, string, string][] = [
	[/^AppHang/i, '응답 없음(멈춤)으로 끝남', '창이 메시지를 처리하지 못하고 멈춰 사용자가 닫았거나 Windows 가 끝냄: UI 스레드에서 오래 걸리는 작업, 교착(deadlock), 다른 프로세스 대기 (AppHangXProc)'],
	[/^crashpad/i, 'Chromium 계열 프로그램의 오류 기록 (크래시 아님)', 'Edge·WebView2·Chrome 같은 Chromium 계열 설치·업데이트 프로그램이 남긴 기록. 문제 서명의 오류 이름·코드와 첨부 로그를 보세요'],
	[/^(WindowsUpdateFailure|WindowsWcpOtherFailure|CbsPackageServicingFailure)/i, 'Windows 업데이트 실패 기록 (크래시 아님)', '업데이트 설치 실패: 문제 서명의 오류 코드로 검색, C:\\Windows\\Logs\\CBS\\CBS.log 확인'],
	[/^(LiveKernelEvent|BlueScreen)/i, '커널·드라이버 이벤트', '블루스크린이나 드라이버(주로 그래픽) 복구 기록: 같은 시각의 MEMORY.DMP·Minidump 폴더 덤프를 넣어 보세요']
];

export function parseCrashText(text: string): TextCrash | undefined {
	const t = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
	// WER Report.wer: Sig[n].Name / Sig[n].Value
	if (/^EventType=/m.test(t) && /^Sig\[\d+\]\.Value=/m.test(t)) {
		const sig: { name: string; value: string }[] = [];
		for (const m of t.matchAll(/^Sig\[(\d+)\]\.(Name|Value)=(.*)$/gm)) {
			const i = Number(m[1]);
			sig[i] ??= { name: '', value: '' };
			sig[i][m[2] === 'Name' ? 'name' : 'value'] = m[3].trim();
		}
		const eventType = /^EventType=(.*)$/m.exec(t)![1].trim();
		const byName = (re: RegExp) => sig.find((s) => s && re.test(s.name))?.value;
		return fromSignature({ source: 'wer', eventType, appPath: /^AppPath=(.*)$/m.exec(t)?.[1].trim() }, sig.map((s) => s?.value ?? ''), byName);
	}
	// 이벤트 1001 (Windows Error Reporting): 이벤트 이름 + 문제 서명 P1..P10
	const evName = pick(t, /^(?:Event Name|이벤트 이름)\s*:\s*(\S+)/m)?.[0];
	if (evName && /^P1\s*:/m.test(t)) {
		const sig: string[] = [];
		for (const m of t.matchAll(/^P(\d+)\s*:[ \t]*(.*)$/gm)) sig[Number(m[1]) - 1] = m[2].trim();
		const att = /^(?:Attached files|첨부 파일)\s*:\s*\n((?:.+\n?)*)/m.exec(t)?.[1];
		const c = fromSignature({ source: 'event1001', eventType: evName }, Array.from(sig, (x) => x ?? ''));
		const files = att?.split('\n').map((x) => x.trim().replace(/^\\\\\?\\/, '')).filter(Boolean);
		if (files?.length) c.attachments = files;
		return c;
	}
	// 이벤트 1000 (Application Error). 한국어 Windows 는 경로 줄이 'Faulting 응용 프로그램 경로' 처럼 섞여 나오기도 함
	const app = pick(t, /(?:Faulting application name|오류 있는 응용 프로그램 이름|오류 응용 프로그램 이름)\s*:\s*([^,\n]+?)\s*(?:,\s*(?:version|버전)\s*:\s*([^,\n]+?)\s*)?(?:,|\n|$)/i);
	const code = pick(t, /(?:Exception code|예외 코드)\s*:\s*(?:0x)?([0-9a-f]{8})/i);
	if (app && code) {
		const mod = pick(t, /(?:Faulting module name|오류 있는 모듈 이름|오류 모듈 이름)\s*:\s*([^,\n]+?)\s*(?:,\s*(?:version|버전)\s*:\s*([^,\n]+?)\s*)?(?:,|\n|$)/i);
		return {
			source: 'event1000',
			app: app[0],
			appVersion: app[1],
			module: mod?.[0],
			moduleVersion: mod?.[1],
			code: parseInt(code[0], 16) >>> 0,
			offset: shortHex(pick(t, /(?:Fault offset|오류 오프셋)\s*:\s*(0x[0-9a-f]+)/i)?.[0]),
			appPath: pick(t, /(?:Faulting application path|(?:Faulting|오류 있는|오류)\s*응용 프로그램 경로)\s*:\s*(.+)/i)?.[0].trim(),
			modulePath: pick(t, /(?:Faulting module path|(?:Faulting|오류 있는|오류)\s*모듈 경로)\s*:\s*(.+)/i)?.[0].trim()
		};
	}
	// 이벤트 1026 (.NET Runtime)
	const netApp = pick(t, /^(?:Application|응용 프로그램)\s*:\s*(\S+)/m);
	const exc = pick(t, /(?:Exception Info|예외 정보)\s*:\s*([\w.`+]+)(?:\s*:\s*(.*))?/i);
	if (netApp && exc) {
		// 영어 '   at X', 한국어 '   위치: X'
		const stack = [...t.matchAll(/^\s+(?:at|위치)\s*:?\s+(.+)$/gm)].map((m) => m[1].trim()).slice(0, 200);
		const msg = exc[1] ?? pick(t, /^\s*(?:Message|메시지)\s*:\s*(.+)$/m)?.[0];
		return { source: 'event1026', app: netApp[0], code: 0xe0434352, dotnet: { exception: exc[0], message: msg?.trim(), framework: pick(t, /(?:Framework Version|Framework 버전|CoreCLR Version)\s*:\s*(\S+)/i)?.[0], stack } };
	}
}

const DOTNET_HINT: Record<string, string> = {
	'System.NullReferenceException': 'null 인 객체의 멤버를 씀: 스택 맨 위 메서드에서 null 일 수 있는 값',
	'System.IO.FileNotFoundException': '파일·어셈블리를 찾지 못함: 배포 누락·작업 폴더·경로',
	'System.IO.FileLoadException': '어셈블리 버전·서명 불일치 (바인딩 리디렉션)',
	'System.OutOfMemoryException': '메모리 부족: 32비트·큰 배열·누수',
	'System.StackOverflowException': '끝나지 않는 재귀 (속성 getter 가 자신을 부르는 경우 포함)',
	'System.InvalidOperationException': '객체 상태가 맞지 않음: UI 스레드 밖에서 컨트롤 접근, 열거 중 컬렉션 변경',
	'System.UnauthorizedAccessException': '권한 없음: Program Files 에 쓰기, 읽기 전용 파일',
	'System.TypeInitializationException': '정적 생성자에서 예외: InnerException 이 진짜 원인',
	'System.Reflection.TargetInvocationException': '리플렉션으로 부른 메서드 안의 예외: InnerException 확인',
	'System.BadImageFormatException': '32비트·64비트 섞임, 손상된 DLL, 다른 .NET 버전용 어셈블리',
	'System.DllNotFoundException': 'P/Invoke 대상 네이티브 DLL 이 없음 (또는 그 DLL 의 의존 DLL)',
	'System.ObjectDisposedException': '이미 Dispose 한 객체를 씀',
	'System.AggregateException': 'Task 안의 예외: InnerExceptions 확인',
	'System.AccessViolationException': '관리 코드가 부른 네이티브 코드(P/Invoke·COM·드라이버)에서 메모리 접근 위반: 스택 맨 위의 네이티브 호출, 그 호출을 가로채는 보안 프로그램·후킹 DLL, 네이티브 메모리를 직접 다루는 코드',
	'System.Runtime.InteropServices.SEHException': '네이티브 코드의 SEH 예외가 관리 코드로 넘어옴: 스택 맨 위 P/Invoke 대상 DLL',
	'System.Runtime.InteropServices.COMException': 'COM 호출 실패: 메시지의 HRESULT 로 원인 검색'
};

/** .NET 프레임워크·런타임이 만든 프레임 (앱 코드가 아님) */
const DOTNET_FRAMEWORK = /^(System|Microsoft|MS|Windows|Mono|DynamicClass|Internal)\./;

export function analyzeText(c: TextCrash): { headline: string; findings: Finding[] } {
	const F: Finding[] = [];
	const src = { event1000: '이벤트 뷰어 Application Error (1000)', event1001: `이벤트 뷰어 Windows Error Reporting (1001, ${c.eventType})`, event1026: '이벤트 뷰어 .NET Runtime (1026)', wer: `WER 보고서 (${c.eventType})` }[c.source];
	const head: string[] = [`출처: ${src}`];
	if (c.app) head.push(`앱: ${c.app}${c.appVersion ? ` ${c.appVersion}` : ''}`);
	if (c.appPath) head.push(`앱 경로: ${c.appPath}`);
	if (c.dotnet) {
		const d = c.dotnet;
		const facts = [...head];
		if (d.framework) facts.push(`런타임 ${d.framework}`);
		if (d.exception) facts.push(`예외: ${d.exception}${d.message ? `: ${d.message}` : ''}`);
		if (c.module) facts.push(`문제 어셈블리: ${c.module}${c.moduleVersion ? ` ${c.moduleVersion}` : ''}`);
		if (d.stack.length) {
			facts.push(`스택 맨 위: ${d.stack[0]}`);
			if (/NativeMethods|\bInterop\b/.test(d.stack[0])) facts.push('스택 맨 위가 네이티브 호출(P/Invoke): 그 안의 네이티브 DLL 에서 문제가 났음');
			const own = d.stack.find((x) => !DOTNET_FRAMEWORK.test(x));
			if (own && own !== d.stack[0]) facts.push(`첫 앱 코드 프레임: ${own}`);
			else if (!own) facts.push(`스택 ${d.stack.length}줄이 모두 .NET·런타임 프레임 (스크립트·동적 코드에서 불렀거나 앱 프레임이 잘림)`);
		}
		const hint = d.exception && DOTNET_HINT[d.exception];
		F.push({ level: 'error', title: `처리하지 않은 .NET 예외${d.exception ? `: ${d.exception}` : ''}`, facts, causes: [hint ?? '관리 코드의 예외를 아무도 catch 하지 않음'], checks: [{ label: '전역 처리기로 기록 남기기 (C#)', cmd: 'AppDomain.CurrentDomain.UnhandledException += (s, e) => Log(e.ExceptionObject);' }, { label: '같은 순간의 덤프 받기 (Sysinternals)', cmd: 'procdump -ma -e -x C:\\dumps 앱이름.exe' }] });
		return { headline: F[0].title, findings: F };
	}
	if (c.code !== undefined) {
		const cf = codeFinding(c.code);
		cf.facts.unshift(...head);
		if (c.module) cf.facts.push(`오류 모듈: ${c.module}${c.moduleVersion ? ` ${c.moduleVersion}` : ''}${c.offset ? ` + ${c.offset}` : ''}`);
		if (c.modulePath) cf.facts.push(`모듈 경로: ${c.modulePath}`);
		if (c.code === 0xc0000409 && c.data) {
			const ff = parseInt(c.data, 16);
			if (FAST_FAIL[ff]) {
				cf.facts.push(`fail-fast 코드 ${ff} (FAST_FAIL_${FAST_FAIL[ff][0]})`);
				cf.title = `fail-fast 종료: ${FAST_FAIL[ff][1].split(':')[0]}`;
				cf.causes.unshift(FAST_FAIL[ff][1]);
			}
		}
		cf.checks = [{ label: '같은 오류의 전체 덤프 자동 저장 (WER LocalDumps, 관리자 cmd)', cmd: `reg add "HKLM\\SOFTWARE\\Microsoft\\Windows\\Windows Error Reporting\\LocalDumps\\${c.app ?? '앱이름.exe'}" /v DumpType /t REG_DWORD /d 2` }, ...cf.checks.filter((x) => x !== ECXR)];
		F.push(cf);
		if (c.module) {
			const path = c.modulePath ?? c.module;
			const isMain = !!c.app && lc(c.module) === lc(c.app);
			const kind: ModKind = isMain ? 'main' : classify(path, c.appPath ? { path: c.appPath, version: c.appVersion } : undefined, c.moduleVersion);
			const m: Module = { base: 0n, size: 0, end: 0n, path: c.modulePath ?? '', name: c.module, version: c.moduleVersion, timestamp: 0, checksum: 0, kind, role: roleOf(c.module), symKey: '' };
			const mf = moduleFinding(m, c.code);
			if (mf) {
				mf.checks = mf.checks.filter((x) => x !== ECXR && !/^\.sympath/.test(x.cmd));
				F.push(mf);
			}
		}
		F.push({ level: 'info', title: '글만으로는 여기까지', facts: ['이벤트 로그에는 예외 코드와 모듈·오프셋만 남습니다'], causes: ['C:\\ProgramData\\Microsoft\\Windows\\WER\\ReportArchive 나 %LOCALAPPDATA%\\CrashDumps 에 .dmp 가 있으면 그 파일을 넣으세요'], checks: [] });
		return { headline: `${cf.title}${c.module ? ` — ${c.module}${c.offset ? `+${c.offset}` : ''}` : ''}`, findings: F };
	}
	if (c.signature) {
		const nc = NON_CRASH.find(([re]) => re.test(c.eventType ?? ''));
		const facts = [...head, ...c.signature, ...(c.attachments ?? []).map((x) => `첨부: ${x}`)];
		const hang = /^AppHang/i.test(c.eventType ?? '');
		const title = nc ? nc[1] : `크래시가 아닌 WER 보고: ${c.eventType}`;
		F.push({
			level: hang ? 'warning' : 'info',
			title,
			facts,
			causes: [nc ? nc[2] : 'Windows 오류 보고에 올라간 이벤트이지만 앱 크래시 종류(APPCRASH·BEX·CLR20r3)가 아님: 문제 서명과 첨부 파일을 보세요'],
			checks: hang ? [{ label: '멈출 때 덤프 받기 (Sysinternals, 5초 이상 응답 없음)', cmd: `procdump -ma -h ${c.app ?? '앱이름.exe'} C:\\dumps` }] : []
		});
		if (c.attachments?.length) F.push({ level: 'info', title: '첨부 파일에 자세한 기록', facts: c.attachments, causes: ['보고 직후에는 이 경로에 남아 있는 경우가 많음. 오래되면 지워지기도 함'], checks: [] });
		return { headline: `${title}${c.app ? ` — ${c.app}` : ''}`, findings: F };
	}
	return { headline: '크래시 정보를 찾지 못함', findings: [] };
}

// ── 공유용 요약 ──

export function summaryText(d: Dump, r: Report, mask = true, maps: SymMap[] = [], maskBuild = false): string {
	const bm = maskBuild ? buildPathMasker(d) : (s: string) => s;
	const m = (s: string) => bm(mask ? maskPath(s) : s);
	const main = d.modules.find((x) => x.kind === 'main');
	const L: string[] = [];
	L.push(`[덤프] ${r.kind}, ${(d.fileSize / 1048576).toFixed(1)} MB, ${new Date(d.time * 1000).toISOString()}`);
	if (main) L.push(`[프로세스] ${main.name} ${main.version ?? ''}${d.pid ? ` PID ${d.pid}` : ''}${r.uptimeSec !== undefined ? `, 가동 ${r.uptimeSec}초` : ''}`.trim());
	if (d.sys) L.push(`[OS] ${d.sys.os} (${d.sys.major}.${d.sys.minor}.${d.sys.build}) ${d.sys.arch}${d.wow64Process ? ' (64비트 Windows 위 32비트 프로세스)' : ''}, CPU ${d.sys.cpus}개`);
	L.push(`[요약] ${m(r.headline)}`);
	for (const f of r.findings) {
		L.push(`- ${m(f.title)}`);
		for (const x of f.facts) L.push(`    · ${m(x)}`);
	}
	const t = d.exception?.ctx ?? r.crashThread?.ctx;
	if (t) L.push(`[레지스터] ${t.list.map(([k, v]) => `${k}=${hex(v)}`).join(' ')}`);
	if (d.crashStack.length > 1) {
		const v = visibleFrames(d.crashStack);
		L.push(`[호출 스택 추정] 스레드 ${d.crashStackThread}${v.hidden ? ` (스캔 후보 ${v.hidden}개 생략)` : ''}${scanOnly64(d) ? ' — 64비트 미니덤프에 모듈 코드가 없어 스캔만, 순서 보장 없음' : ''}`);
		for (const { f, i } of v.shown) L.push(`  #${i} ${symbolize(d, maps, f.addr) ?? where(d, f.addr)}  (${HOW_LABEL[f.how]})`);
	}
	const interesting = d.modules.filter((x) => x.kind !== 'system');
	if (interesting.length) {
		// 크래시 모듈 → 외부 → 공용 → 실행 파일·앱 순 (잘려도 원인 후보가 먼저 남도록)
		const fault = d.exception ? moduleAt(d, d.exception.address) : undefined;
		const rank = (x: Module) => (x === fault ? 0 : x.kind === 'other' ? 1 : x.kind === 'shared' ? 2 : x.kind === 'main' ? 3 : 4);
		const sorted = interesting.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map((e) => e.x);
		L.push(`[앱·외부 모듈]${sorted.length > 40 ? ` (${sorted.length}개 중 40개)` : ''}`);
		for (const x of sorted.slice(0, 40)) L.push(`  [${KIND_LABEL[x.kind]}${x === fault ? '·예외' : ''}] ${x.name}${x.version ? ` ${x.version}` : ''} ${hex(x.base)}${x.role ? ` (${x.role})` : ''}`);
	}
	return L.join('\n');
}
