/** 이미지 편집기의 도구·스타일 정의 (페이지와 패널이 같이 쓴다) */
import type { Component } from 'svelte';
import type { ObjType, Fill, ZoomShape } from '#lib/image-doc.js';
import MousePointer2 from '@lucide/svelte/icons/mouse-pointer-2';
import CropIcon from '@lucide/svelte/icons/crop';
import Grid3x3 from '@lucide/svelte/icons/grid-3x3';
import Droplets from '@lucide/svelte/icons/droplets';
import EyeOff from '@lucide/svelte/icons/eye-off';
import Focus from '@lucide/svelte/icons/focus';
import Square from '@lucide/svelte/icons/square';
import Circle from '@lucide/svelte/icons/circle';
import MoveUpRight from '@lucide/svelte/icons/move-up-right';
import Minus from '@lucide/svelte/icons/minus';
import Pencil from '@lucide/svelte/icons/pencil';
import Highlighter from '@lucide/svelte/icons/highlighter';
import Type from '@lucide/svelte/icons/type';
import ListOrdered from '@lucide/svelte/icons/list-ordered';
import ScanSearch from '@lucide/svelte/icons/scan-search';

export type Tool = 'select' | 'crop' | ObjType;
export const TOOLS: { id: Tool; label: string; key: string; icon: Component; tip: string }[] = [
	{ id: 'select', label: '선택', key: 'V', icon: MousePointer2, tip: '객체를 골라 옮기고 크기 조절 · 빈 곳을 끌면 여러 개 선택' },
	{ id: 'crop', label: '자르기', key: 'C', icon: CropIcon, tip: '끈 영역만 남기기' },
	{ id: 'mosaic', label: '모자이크', key: 'M', icon: Grid3x3, tip: '영역을 픽셀화' },
	{ id: 'blur', label: '블러', key: 'B', icon: Droplets, tip: '영역을 흐리게' },
	{ id: 'redact', label: '가리기', key: 'X', icon: EyeOff, tip: '단색으로 완전히 덮기 (민감 정보에 가장 안전)' },
	{ id: 'spotlight', label: '강조', key: 'S', icon: Focus, tip: '영역 밖을 어둡게' },
	{ id: 'rect', label: '사각형', key: 'R', icon: Square, tip: 'Shift: 정사각형' },
	{ id: 'ellipse', label: '타원', key: 'O', icon: Circle, tip: 'Shift: 원' },
	{ id: 'arrow', label: '화살표', key: 'A', icon: MoveUpRight, tip: 'Shift: 45° 단위' },
	{ id: 'line', label: '선', key: 'L', icon: Minus, tip: 'Shift: 45° 단위' },
	{ id: 'pen', label: '펜', key: 'P', icon: Pencil, tip: '자유 곡선' },
	{ id: 'highlight', label: '형광펜', key: 'H', icon: Highlighter, tip: '밑의 글자가 비치는 형광펜' },
	{ id: 'text', label: '텍스트', key: 'T', icon: Type, tip: '클릭한 곳에 바로 입력 · 더블클릭으로 고치기' },
	{ id: 'step', label: '번호', key: 'N', icon: ListOrdered, tip: '클릭할 때마다 ① ② ③ 순서 번호' },
	{ id: 'zoom', label: '돋보기', key: 'Z', icon: ScanSearch, tip: '끈 영역을 옆에 크게 보여 주기 · 렌즈와 원본 영역을 따로 옮길 수 있음' }
];
export const KEY_TOOL: Record<string, Tool> = Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.id]));
export const LABEL = Object.fromEntries(TOOLS.filter((t) => t.id !== 'select' && t.id !== 'crop').map((t) => [t.id, t.label])) as Record<ObjType, string>;

// ── 스타일 컨트롤 ──
export type Ctl = 'color' | 'width' | 'fill' | 'round' | 'block' | 'radius' | 'redactColor' | 'dim' | 'size' | 'bg' | 'outline' | 'stepSize' | 'hlColor' | 'hlWidth' | 'zoomK' | 'shape';
/** 객체 종류마다 보여 줄 설정 */
export const CTLS: Record<ObjType, Ctl[]> = {
	mosaic: ['block'],
	blur: ['radius'],
	redact: ['redactColor'],
	spotlight: ['dim'],
	rect: ['color', 'width', 'fill', 'round'],
	ellipse: ['color', 'width', 'fill'],
	arrow: ['color', 'width'],
	line: ['color', 'width'],
	pen: ['color', 'width'],
	highlight: ['hlColor', 'hlWidth'],
	text: ['color', 'size', 'bg', 'outline'],
	step: ['color', 'stepSize'],
	zoom: ['color', 'width', 'zoomK', 'shape']
};
/** 설정 이름 → 객체 속성 이름 */
export const OBJKEY: Record<Ctl, string> = { color: 'color', width: 'width', fill: 'fill', round: 'round', block: 'block', radius: 'radius', redactColor: 'color', dim: 'dim', size: 'size', bg: 'bg', outline: 'outline', stepSize: 'size', hlColor: 'color', hlWidth: 'width', zoomK: 'k', shape: 'shape' };
export type Style = { color: string; width: number; fill: Fill; round: boolean; block: number; radius: number; redactColor: string; dim: number; size: number; bg: boolean; outline: boolean; stepSize: number; hlColor: string; hlWidth: number; zoomK: number; shape: ZoomShape };
export const DEFAULT_STYLE: Style = { color: '#ef4444', width: 4, fill: 'none', round: true, block: 12, radius: 8, redactColor: '#000000', dim: 0.55, size: 32, bg: false, outline: true, stepSize: 18, hlColor: '#facc15', hlWidth: 20, zoomK: 2, shape: 'rect' };
export const PALETTE = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#3b82f6', '#a855f7', '#ffffff', '#000000'];
export const HL_PALETTE = ['#facc15', '#4ade80', '#60a5fa', '#f472b6', '#fb923c'];

export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
