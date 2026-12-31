import type { Point, Rect } from 'mupdf'
import { measure } from './metrics'
import { boxFor, rowsOf, uid } from './model'
import type { Anchor, Mark, Style, TextLine, TextMarkup } from './model'

export type Run={ rect:Rect; stops:number[]; text:string; start:number }
type Cursor={row:number; char:number}
export type SelectionText={runs:Run[];turn:number;source?:Mark}
export type SelectedPassage={anchor:Anchor; turn:number}

// Measure text inserted by the user using the same individual glyph widths
// as the line breaker. Existing PDFs provide actual glyph edges via MuPDF.
export function markRuns(m:Mark):Run[] {
  const width=measure(m.face)
  let index=0
  return rowsOf(m).map(row=>{
    const left=m.x+row.x,baseline=m.y+row.y
    let right=left
    const stops=[left]
    for (const ch of row.text) {
      right+=width(ch)*m.size
      stops.push(right)
      right+=row.spacing
    }
    const start=row.start??index
    index=start+stops.length
    const rect:Rect=[left,baseline-m.size*.89,stops.at(-1)!,baseline+m.size*.16]
    return {rect,stops,text:row.text,start}
  }).filter(r=>r.text.length>0)
}
export const pdfRuns=(lines:TextLine[]):Run[]=>lines.map(({text,rect,stops})=>({text,rect,stops,start:0}))

export function cursorAt(runs:Run[],[x,y]:Point):Cursor {
  let row=0,best=Infinity
  for (let i=0;i<runs.length;i++) {
    const [l,t,r,b]=runs[i].rect
    const score=Math.abs((t+b)/2-y)+Math.max(0,l-x,x-r)*.2
    if (score<best) {best=score;row=i}
  }
  const stops=runs[row].stops
  let char=0
  while (char+1<stops.length && x>(stops[char]+stops[char+1])/2) char++
  return {row,char}
}
function sliceRect(run:Run,from:number,to:number):Rect {
  const [,y,,b]=run.rect
  return [run.stops[from],y,run.stops[to],b]
}
export function passage(text:SelectionText,a:Cursor,b:Cursor):SelectedPassage|undefined {
  if (a.row>b.row || (a.row===b.row && a.char>b.char)) [a,b]=[b,a]
  const {runs,turn,source}=text
  const rects:Rect[]=[],selected:string[]=[]
  for (let i=a.row;i<=b.row;i++) {
    const run=runs[i],from=i===a.row?a.char:0,to=i===b.row?b.char:run.stops.length-1
    if (from>=to) continue
    const rect=sliceRect(run,from,to)
    if (rect[2]<=rect[0]) continue
    rects.push(rect)
    selected.push(Array.from(run.text).slice(from,to).join(''))
  }
  const start=runs[a.row].start+a.char,end=runs[b.row].start+b.char
  const quote=source?Array.from(source.text!).slice(start,end).join(''):selected.join('\n')
  if (!quote.trim() || !rects.length) return
  return {anchor:{quote,rects,target:source?.id,start:source?start:undefined},turn}
}
export function wholeText(m:Mark,line?:TextLine) {
  const runs=line?pdfRuns([line]):markRuns(m)
  if (!runs.length) return
  return passage({runs,turn:m.turn,source:line?undefined:m},
    {row:0,char:0},{row:runs.length-1,char:runs.at(-1)!.stops.length-1})
}
export const noteBox=(rects:Rect[])=>boxFor(rects.reduce<Rect>((a,r)=>[
  Math.min(a[0],r[0]),Math.min(a[1],r[1]),Math.max(a[2],r[2]),Math.max(a[3],r[3])
],[Infinity,Infinity,-Infinity,-Infinity]))

export function textMarkup(kind:TextMarkup,{anchor,turn}:SelectedPassage,style:Style):Mark {
  return {...style,...noteBox(anchor.rects),id:uid(),kind,turn,anchor,color:kind==='redact'?'#000000':style.color}
}

// Re-anchor highlights by source offsets, not the old line numbers. If a
// quotation was edited away, keep its last location for the reviewer.
export function followNotes(marks:Mark[]) {
  if (!marks.some(m=>m.anchor?.target)) return marks
  const targets=new Map(marks.filter(m=>m.kind==='text').map(m=>[m.id,m]))
  return marks.map(note=>{
    const anchor=note.anchor
    if (!anchor?.target) return note
    const target=targets.get(anchor.target)
    if (!target) return note
    const chars=Array.from(target.text!),length=Array.from(anchor.quote).length
    let start=anchor.start??0
    if (chars.slice(start,start+length).join('')!==anchor.quote) {
      const offset=target.text!.indexOf(anchor.quote)
      if (offset<0) return note
      start=Array.from(target.text!.slice(0,offset)).length
    }
    const rects:Rect[]=[]
    for (const run of markRuns(target)) {
      const from=Math.max(0,start-run.start),to=Math.min(run.stops.length-1,start+length-run.start)
      if (to>from) rects.push(sliceRect(run,from,to))
    }
    if (!rects.length) return note
    return {...note,...noteBox(rects),turn:target.turn,anchor:{...anchor,start,rects}}
  })
}

export function attachSourceNotes(marks:Mark[],line:TextLine,target:Mark) {
  return marks.flatMap((note):Mark|Mark[]=>{
    const a=note.anchor
    if (!a || a.target || note.turn!==0 || !a.quote) return note
    const index=a.rects.findIndex(([x,y,r,b])=>
      Math.abs(y-line.rect[1])<=.1 && Math.abs(b-line.rect[3])<=.1 && x>=line.rect[0]-.5 && r<=line.rect[2]+.5)
    if (index<0) return note
    const start=line.stops.findIndex(n=>Math.abs(n-a.rects[index][0])<.1)
    const quote=a.quote.replaceAll('\n','')
    if (target.text?.includes(quote))
      return {...note,anchor:{...a,quote,start:Math.max(0,start),target:target.id}}
    // When only one PDF line moves, split its part of a multi-line mark.
    // A written comment stays a single note with the original quotation.
    const parts=a.quote.split('\n')
    if (note.kind==='note' || parts.length!==a.rects.length || !target.text?.includes(parts[index])) return note
    const rest=a.rects.filter((_,i)=>i!==index)
    const moved={...note,id:uid(),anchor:{quote:parts[index],rects:[a.rects[index]],target:target.id,start:Math.max(0,start)}}
    return [{...note,...noteBox(rest),anchor:{rects:rest,quote:parts.filter((_,i)=>i!==index).join('\n')}},moved]
  })
}
