import { between, bounds, boxFor, defaults, transform, uid } from './model'
import type { Mark, Page } from './model'
import { passage, textMarkup } from './selection'
import type { Run } from './selection'
import type { Rect } from 'mupdf'

// Draw only previously uncovered parts. Compare in the new stroke's coordinate
// system so a page rotation between strokes does not change the result.
function coverage(page:Page,mark:Mark) {
  const result:Rect[]=[]
  function append(rect:Rect,turn:number) {
    if (turn===mark.turn) {result.push(rect);return}
    const mat=between(page,turn,mark.turn)
    const [x,y]=transform([rect[0],rect[1]],mat)
    const [r,b]=transform([rect[2],rect[3]],mat)
    result.push([Math.min(x,r),Math.min(y,b),Math.max(x,r),Math.max(y,b)])
  }
  for (const box of page.highlights??[]) append(box,0)
  for (const m of page.marks) {
    if (m.kind!=='highlight' && !(m.kind==='note' && m.anchor)) continue
    for (const rect of m.anchor?.rects??[bounds(m)]) append(rect,m.turn)
  }
  return result
}
function touches([x,y,r,b]:Rect,[l,t,u,v]:Rect) {
  return Math.min(r,u)-Math.max(x,l)>.01 && Math.min(b,v)-Math.max(y,t)>.01
}
function subtract(rect:Rect,block:Rect):Rect[] {
  if (!touches(rect,block)) return [rect]
  const [x,y,r,b]=rect
  const t=Math.max(y,block[1]),u=Math.min(b,block[3])
  const parts:Rect[]=[[x,y,r,t],[x,u,r,b],[x,t,block[0],u],[block[2],t,r,u]]
  return parts.filter(([l,t,r,b])=>r-l>.01 && b-t>.01)
}
export function newHighlights(page:Page,m:Mark,runs?:Run[]):Mark[] {
  const occupied=coverage(page,m).filter(box=>touches(box,bounds(m)))
  if (!occupied.length) return [m]
  if (!m.anchor) {
    let cells=[bounds(m)]
    for (const block of occupied) {
      cells=cells.flatMap(cell=>subtract(cell,block))
      if (cells.length>1000) return []
    }
    return cells.map((box,i)=>({...m,...boxFor(box),id:i?uid():m.id}))
  }
  return remaining(page,m,occupied,runs)
}

// Split around the erased intervals, retaining real character offsets for
// text, and the actual un-erased line fragments for scanned pages.
function remaining(page:Page,m:Mark,occupied:Rect[],runs?:Run[],manual=false):Mark[] {
  const source=page.marks.find(mark=>mark.id===m.anchor!.target)
  const parts:Mark[]=[]
  let changed=false
  for (const rect of m.anchor!.rects) {
    const [x,y,r,b]=rect
    let cells=[rect]
    for (const block of occupied) {
      if (!touches(rect,block)) continue
      const overlap=Math.min(b,block[3])-Math.max(y,block[1])
      if (overlap<Math.min(b-y,block[3]-block[1])*(manual?.38:.48)) continue
      changed=true
      const l=manual && Math.abs(x-block[0])<4?x:block[0]
      const right=manual && Math.abs(r-block[2])<4?r:block[2]
      cells=cells.flatMap(box=>subtract(box,[l,y,right,b]))
    }
    if (!cells.length) continue
    const run=runs?.find(row=>Math.abs(y-row.rect[1])<.01 && Math.abs(b-row.rect[3])<.01 &&
      row.stops[0]<=x+.01 && row.stops.at(-1)!>=r-.01)
    if (!run) {
      for (const cell of cells) parts.push(textMarkup(m.kind==='strike'?'strike':'highlight',
        {turn:m.turn,anchor:{quote:'',rects:[cell]}},m))
      continue
    }
    // Keep complete glyphs and real text offsets so each remaining segment
    // can still follow a reflow or a change of font.
    for (const [left,,right] of cells) {
      let from=0,to=run.stops.length-1
      while (from<to && run.stops[from]<left-.01) from++
      while (from<to && run.stops[to]>right+.01) to--
      if (from===to) continue
      const selected=passage({runs:[run],source,turn:m.turn},{row:0,char:from},{row:0,char:to})
      if (selected) parts.push(textMarkup(m.kind==='strike'?'strike':'highlight',selected,m))
    }
  }
  if (!changed) return [m]
  if (parts.length) parts[0].id=m.id
  return parts
}

// When a stroke intersects existing strikeout, the gesture erases. A slightly
// longer return stroke must not leave two new scraps beyond the old endpoints.
export function eraseStrike(page:Page,stroke:Mark,runs?:Run[]) {
  const erase=stroke.anchor!
  const dismissed=[...page.dismissedStrikes??[]]
  let changed=false,partial=false,blocked=false
  function trim(m:Mark,protectedMark=false):Mark[] {
    if (m.kind!=='strike' || m.turn!==stroke.turn || m.anchor?.target!==erase.target ||
        !touches(bounds(m),bounds(stroke))) return [m]
    const parts=remaining(page,m,erase.rects,runs,!runs)
    if (parts[0]===m) return parts
    if (m.locked || protectedMark) {
      blocked=true
      return [m]
    }
    changed=true
    if (parts.length) partial=true
    return parts.map(part=>({...part,modified:Date.now()}))
  }
  const marks=page.marks.flatMap(m=>trim(m))
  if (!erase.target && stroke.turn===0) for (const old of page.sourceStrikes??[]) {
    if (dismissed.includes(old.index)) continue
    const m=textMarkup('strike',{turn:0,anchor:{quote:'',rects:old.rects}},
      {...defaults,color:old.color})
    m.author=old.author
    const parts=trim(m,!old.editable)
    if (parts[0]!==m) {
      dismissed.push(old.index)
      marks.push(...parts)
    }
  }
  if (blocked) return {blocked:true} as const
  if (!changed) return
  return {blocked:false,marks,dismissedStrikes:dismissed,partial} as const
}
