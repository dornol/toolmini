// scripts/oui.mjs 가 IEEE 등록부(MA-L·MA-M·MA-S)에서 만든 파일 — 손으로 고치지 않는다
// 조각마다 첫 접두사: 찾는 MAC 의 9·7·6자 접두사가 들어갈 조각만 불러온다 (전체 gzip 약 570KB, 조각 하나 약 20KB)
export const OUI_DATE = '2026-12-23';
export const OUI_COUNT = 54895;
export const STARTS: string[] = ["000000","000886","0010CF","001933","002091","004071","00D006","0C2756","18A59C9","280AEE","345C40","40CE24","5023A2","5C87D8C","6C310E","70B3D547D","70B3D5C28","785C28","84A466","8C1F6457D","8C1F64F31","9827822","A48873","B43E3B","C0EAC3B","D015BBD","DC9E8F","EC64C9","F8C001"];
export const CHUNKS: (() => Promise<{ default: string }>)[] = [
	() => import('./c00.js'),
	() => import('./c01.js'),
	() => import('./c02.js'),
	() => import('./c03.js'),
	() => import('./c04.js'),
	() => import('./c05.js'),
	() => import('./c06.js'),
	() => import('./c07.js'),
	() => import('./c08.js'),
	() => import('./c09.js'),
	() => import('./c10.js'),
	() => import('./c11.js'),
	() => import('./c12.js'),
	() => import('./c13.js'),
	() => import('./c14.js'),
	() => import('./c15.js'),
	() => import('./c16.js'),
	() => import('./c17.js'),
	() => import('./c18.js'),
	() => import('./c19.js'),
	() => import('./c20.js'),
	() => import('./c21.js'),
	() => import('./c22.js'),
	() => import('./c23.js'),
	() => import('./c24.js'),
	() => import('./c25.js'),
	() => import('./c26.js'),
	() => import('./c27.js'),
	() => import('./c28.js')
];
