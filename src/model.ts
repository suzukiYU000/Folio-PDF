import type { PDFHistory, Review } from './changes'
import type { Matrix, Point, Rect } from 'mupdf'

export type Face = string
export type Shape = 'rect' | 'ellipse' | 'line' | 'arrow'
export type TextMarkup = 'highlight'|'strike'|'redact'
export type Kind = 'text' | 'pen' | 'signature' | 'image' | 'note' | TextMarkup | Shape
export type Tool = 'passage' | 'multi' | 'select' | 'hand' | 'frame' | Kind
export type Size = { w: number; h: number }
export type Box = Size & { x: number; y: number }
export type Style = { color: string; width: number; size: number; face: Face; bold: boolean }
export type Grid = { margin:number; columns:number; gutter:number; numbers:boolean }
export type Frame = {
  thread:string; order:number; align:'left'|'center'|'right'|'justify'
  leading:number; tracking:number; columns:number; gutter:number; balance?:boolean
}
export type Flow = { leading:number; align:Frame['align']; fixed:boolean }
export type Anchor = { quote:string; rects:Rect[]; target?:string; start?:number }
export type Row = { start?:number; x:number; y:number; text:string; spacing:number }
export type Mark = Box & Style & {
  id: string
  kind: Kind
  // Position is in the page orientation in which the object was created.
  turn: number
  text?: string
  paths?: Point[][]
  image?: string
  aspect?: number
  fit?: 'cover' | 'contain'
  crop?: {zoom:number;x:number;y:number}
  frame?: Frame
  flow?: Flow
  anchor?: Anchor
  rows?: Row[]
  overflow?: number
  locked?: boolean
  author?: string
  created?: number
  modified?: number
  flipX?: boolean
  flipY?: boolean
}
export type PDFImage = { key:string; rect:Rect; limit:Rect; full?:Rect }
export type ImageMove = { key:string; dx:number; dy:number; image?:PDFImage; crop?:Mark['crop'] }
export type NativeStrike={index:number;rects:Rect[];author:string;color:string;editable:boolean}
export type Page = Size & {
  sourceStrikes?: NativeStrike[]
  dismissedStrikes?: number[]
  imageMoves?: ImageMove[]
  highlights?: Rect[]
  id: string
  source: string
  index: number
  turn: number
  marks: Mark[]
  grid?: Grid
  folio?: Mark
  cuts: Rect[]
  archived?: boolean
  previous?: PDFHistory[]
}
export const hasRedactions=(pages:Page[])=>pages.some(p=>p.marks.some(m=>m.kind==='redact'))
export const isTextMarkup=(tool:Tool):tool is TextMarkup=>tool==='strike'||tool==='redact'||tool==='highlight'
export type TextLine = {
  text: string; rect: Rect; baseline: Point; size: number; stops: number[]
  face: Face; bold: boolean; color: string
}
export type Hit = { id: string; rect: Rect; turn: number }
export type Comment = { quote?:string; page: string; text: string; author: string; rect: Rect; mark?: Mark }
export type Raster = { width: number; height: number; pixels: Uint8ClampedArray<ArrayBuffer>; lines: TextLine[]; images: PDFImage[] }
export type RequestMap = {
  release: [{ keys: string[] }, void]
  missingGlyph: [{ face: Face; text: string }, string]
  fonts: [Record<Face, Uint8Array>, void]
  open: [{ key: string; data: Uint8Array<ArrayBuffer>; primary: boolean; expected?:Size[] }, { sizes: Size[]; forms: boolean; previous: PDFHistory[][]; highlights:Rect[][]; strikes:NativeStrike[][] }]
  structure: [Page, {lines:TextLine[];images:PDFImage[]}]
  images: [{source:string;index:number}, PDFImage[]]
  raster: [{ page: Page; scale: number; lines: boolean }, Raster]
  search: [{ pages: Page[]; query: string }, Hit[]]
  comments: [{ pages: Page[] }, Comment[]]
  preview: [{ page:Page; scale:number }, Uint8Array<ArrayBuffer>]
  print: [{ pages: Page[] }, Blob[]]
  export: [{ pages: Page[]; review?: Review; flatten?:boolean }, Uint8Array<ArrayBuffer>]
}

export const uid = () => crypto.randomUUID()
export const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high))
export const defaults: Style = { color: '#202632', width: 2, size: 16, face: 'gothic', bold: false }
export const palette = ['#202632', '#ffffff', '#e23735', '#ee8128', '#ffdf33', '#11966f', '#286fe6', '#8550d6']
export const isShape = (value: string): value is Shape => ['rect', 'ellipse', 'line', 'arrow'].includes(value)
export const sizeAt = (p: Size, angle: number): Size =>
  angle % 180 === 0 ? { w: p.w, h: p.h } : { w: p.h, h: p.w }
export const visibleSize = (p: Page) => sizeAt(p, p.turn)
export function rotate({ w, h }: Size, angle: number): Matrix {
  switch ((angle % 360 + 360) % 360) {
    case 90: return [0, 1, -1, 0, h, 0]
    case 180: return [-1, 0, 0, -1, w, h]
    case 270: return [0, -1, 1, 0, 0, w]
    default: return [1, 0, 0, 1, 0, 0]
  }
}
export function between(page: Page, from: number, to: number) {
  return rotate(sizeAt(page, from), to - from)
}
export function transform([x, y]: Point, [a, b, c, d, e, f]: Matrix): Point {
  return [a*x + c*y + e, b*x + d*y + f]
}
export function boxFor([x, y, right, bottom]: Rect): Box {
  return { x, y, w: right-x, h: bottom-y }
}
export function bounds({ x, y, w, h }: Box): Rect {
  return [x, y, x+w, y+h]
}
export function pathBounds(paths: Point[][]): Box {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const path of paths) for (const [x,y] of path) {
    left = Math.min(x, left); top = Math.min(top, y)
    right = Math.max(x, right); bottom = Math.max(y, bottom)
  }
  return { x: left, y: top, w: Math.max(1, right-left), h: Math.max(1, bottom-top) }
}
export const normalize = (paths: Point[][], box: Box) => paths.map(path =>
  path.map(([x,y]): Point => [(x-box.x)/box.w, (y-box.y)/box.h]))
export const denormalize = (mark: Mark) => mark.paths!.map(path =>
  path.map(([x,y]): Point => [x * mark.w + mark.x, y * mark.h + mark.y]))
export function vertices(mark: Mark): Point[] {
  const { x,y,w,h,flipX,flipY,kind } = mark
  const start: Point = [flipX ? x+w : x, flipY ? y+h : y]
  const end: Point = [flipX ? x : x+w, flipY ? y : y+h]
  if (kind === 'line') return [start, end]
  const dir = Math.atan2(end[1]-start[1],end[0]-start[0])
  const len = Math.min(Math.hypot(w,h)*.45, 7+mark.width*2.2)
  const wing = (a: number): Point => [end[0]-len*Math.cos(dir+a), end[1]-len*Math.sin(dir+a)]
  return [start, end, wing(.48), end, wing(-.48)]
}

export function parseRange(input: string, count: number): number[] {
  const result = new Set<number>()
  for (const part of input.normalize('NFKC').replaceAll('、',',').split(',')) {
    const match = /^\s*(\d+)\s*(?:[-–〜~]\s*(\d+))?\s*$/.exec(part)
    if (!match) return []
    const first = Number(match[1]), last = Number(match[2] ?? match[1])
    if (first < 1 || last > count || last < first) return []
    for (let i=first; i<=last; i++) result.add(i-1)
  }
  return Array.from(result)
}

// Frame and image coordinates use the same top-left origin as the editor.
export function imageBox(mark:Mark):Box {
  if (!mark.fit || !mark.aspect) return mark
  const crop=mark.fit==='cover'?mark.crop:undefined
  const scale=(mark.fit==='cover'?Math.max:Math.min)(mark.w/mark.aspect,mark.h)*(crop?.zoom??1)
  const w=scale*mark.aspect
  return {x:mark.x+(mark.w-w)*(crop?.x??.5),y:mark.y+(mark.h-scale)*(crop?.y??.5),w,h:scale}
}

export const rowsOf=(m:Mark):Row[]=>m.rows ?? (m.text??'').split('\n').map((text,i)=>({
  x:0,y:m.size*(1+1.35*i),spacing:0,text
}))
