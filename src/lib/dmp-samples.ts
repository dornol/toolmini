// /dmp 크래시 기록 탭의 예시. 형식만 실제와 같고 앱 이름·경로·값은 지어낸 것.
export const SAMPLES: { id: string; label: string; text: string }[] = [
	{
		id: 'heap',
		label: '이벤트 1000: 힙 손상',
		text: `Faulting application name: demo.exe, version: 2.4.1.7, time stamp: 0x65f0a1b2
Faulting module name: ntdll.dll, version: 10.0.26100.1, time stamp: 0x12345678
Exception code: 0xc0000374
Fault offset: 0x00000000000fb2e9
Faulting process id: 0x1a2c
Faulting application start time: 0x01db0000aaaa0000
Faulting application path: C:\\Program Files\\Demo\\demo.exe
Faulting module path: C:\\Windows\\SYSTEM32\\ntdll.dll
Report Id: 00000000-1111-2222-3333-444444444444`
	},
	{
		id: 'av-ko',
		label: '이벤트 1000 (한국어): 접근 위반',
		text: `오류 있는 응용 프로그램 이름: demo.exe, 버전: 2.4.1.7, 타임스탬프: 0x65f0a1b2
오류 있는 모듈 이름: render.dll, 버전: 2.4.1.7, 타임스탬프: 0x65f0a1b3
예외 코드: 0xc0000005
오류 오프셋: 0x0000000000012345
오류 처리 ID: 0x1a2c
오류 응용 프로그램 시작 시간: 0x1DA0000AAAA0000
Faulting 응용 프로그램 경로: C:\\Program Files\\Demo\\demo.exe
Faulting 모듈 경로: C:\\Program Files\\Demo\\render.dll
Report Id: 00000000-1111-2222-3333-444444444444
Faulting 패키지 전체 이름: 
Faulting 패키지 상대 응용 프로그램 ID: `
	},
	{
		id: 'net',
		label: '이벤트 1026: .NET',
		text: `Application: Demo.Desktop.exe
CoreCLR Version: 8.0.1124.51707
.NET Version: 8.0.11
Description: The process was terminated due to an unhandled exception.
Exception Info: System.NullReferenceException: Object reference not set to an instance of an object.
   at Demo.Desktop.MainWindow.OnLoaded(Object sender, RoutedEventArgs e)
   at System.Windows.RoutedEventHandlerInfo.InvokeHandler(Object target, RoutedEventArgs routedEventArgs)`
	},
	{
		id: 'hang-ko',
		label: '이벤트 1001 (한국어): 응답 없음',
		text: `오류 버킷 , 유형 0
이벤트 이름: AppHangB1
응답: 사용할 수 없음
Cab ID: 0

문제 서명:
P1: demo.exe
P2: 2.4.1.7
P3: 65f0a1b2
P4: 1a2b
P5: 134217728
P6: 
P7: 
P8: 
P9: 
P10: 

첨부 파일:
\\\\?\\C:\\ProgramData\\Microsoft\\Windows\\WER\\Temp\\WER.demo.xml

이 파일은 다음에서 사용할 수 있습니다.

분석 기호: 
해결 방법 재확인: 0
보고서 ID: 00000000-aaaa-bbbb-cccc-dddddddddddd
보고서 상태: 268435456
해시된 패킷: 
Cab Guid: 0`
	},
	{
		id: 'wer',
		label: 'Report.wer: BEX64',
		text: `Version=1
EventType=BEX64
Sig[0].Name=Application Name
Sig[0].Value=demo.exe
Sig[1].Name=Application Version
Sig[1].Value=2.4.1.7
Sig[3].Name=Fault Module Name
Sig[3].Value=ucrtbase.dll
Sig[4].Name=Fault Module Version
Sig[4].Value=10.0.26100.1
Sig[6].Name=Exception Offset
Sig[6].Value=000000000009e4ab
Sig[7].Name=Exception Code
Sig[7].Value=c0000409
Sig[8].Name=Exception Data
Sig[8].Value=0000000000000007
AppPath=C:\\Program Files\\Demo\\demo.exe`
	}
];
