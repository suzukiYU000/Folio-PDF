// A history entry names the transition between two adjacent snapshots.
// Apply just its inverse (or its forward change) to the CURRENT document.
// All updates are immutable. A conflict invalidates the whole operation.
import type { Book } from './tabs'
import type { ImageMove, Mark, Page } from './model'
import { compose, naturalWidth } from './layout'
import { sizeAt } from './model'

const conflict=(message='同じ箇所がその後に変更されています。'):never=>{throw Error(message)}
const derived=new Set(['modified','author','created','rows','overflow','folio'])
function object(value:unknown):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value)
}
function same(a:unknown,b:unknown):boolean {
  if (a===b) return true
  if (typeof a==='number' && typeof b==='number') return Math.abs(a-b)<.000001
  if (Array.isArray(a) && Array.isArray(b)) return a.length===b.length && a.every((v,i)=>same(v,b[i]))
  if (!object(a) || !object(b)) return false
  for (const key of new Set([...Object.keys(a),...Object.keys(b)])) {
    if (key==='imageMoves' || key==='dismissedStrikes') {
      if (!same(a[key]??[],b[key]??[])) return false
    } else if (!derived.has(key) && !same(a[key],b[key])) return false
  }
  return true
}
function merge(from:unknown,to:unknown,live:unknown):unknown {
  if (same(from,to)) return live
  if (same(from,live)) return to
  if (!object(from) || !object(to) || !object(live)) return conflict()
  const updated={...live}
  for (const key of new Set([...Object.keys(from),...Object.keys(to)])) {
    if (!derived.has(key)) updated[key]=merge(from[key],to[key],live[key])
  }
  return updated
}

type Identified={id:string}
const byId=<T extends Identified>(items:T[])=>new Map(items.map(m=>[m.id,m]))
// Insert beside the nearest surviving neighbour, even if other items have
// since been inserted or removed. Never replace a whole page with an old copy.
function ordered<T extends Identified>(from:T[],to:T[],live:T[],label:string,
  patch:(a:T,b:T,c:T)=>T):T[] {
  if (from===to) return live
  const a=byId(from),b=byId(to),current=byId(live)
  const changed=new Map<string,T>()
  const removed=new Set<string>()
  for (const old of from) {
    const next=b.get(old.id),now=current.get(old.id)
    if (old===next) continue
    if (!next) {
      if (!now || !same(old,now)) conflict('この'+label+'には後から加えた変更があります。')
      removed.add(old.id)
    } else if (now) {
      const result=patch(old,next,now)
      if (now!==result) changed.set(old.id,result)
    } else if (!same(old,next)) conflict('対象の'+label+'が見つかりません。')
  }
  const before=from.filter(m=>b.has(m.id)).map(m=>m.id)
  const after=to.filter(m=>a.has(m.id)).map(m=>m.id)
  const reorder=!same(before,after)
  if (!reorder && !removed.size && !changed.size && a.size===b.size) return live
  const result=live.filter(m=>!removed.has(m.id)).map(m=>changed.get(m.id)??m)
  if (reorder) {
    const positions=result.flatMap((m,i)=>a.has(m.id)&&b.has(m.id)?[i]:[])
    if (!same(before,positions.map(i=>result[i].id))) conflict(label+'の順序がその後に変わっています。')
    positions.forEach((pos,i)=>{result[pos]=changed.get(after[i])??current.get(after[i])!})
  }
  for (const [i,item] of to.entries()) {
    if (a.has(item.id)) continue
    if (current.has(item.id)) conflict()
    let at=-1
    for (let j=i-1;j>=0 && at<0;j--) {
      const prev=result.findIndex(m=>m.id===to[j].id)
      if (prev!==-1) at=prev+1
    }
    for (let j=i+1;j<to.length && at<0;j++) at=result.findIndex(m=>m.id===to[j].id)
    result.splice(at<0?0:at,0,item)
  }
  return result
}
function elements<T>(from:T[],to:T[],live:T[]) {
  if (same(from,to)) return live
  const result=live.slice()
  for (const cut of from) if (!to.some(r=>same(r,cut))) {
    const pos=result.findIndex(r=>same(r,cut))
    if (pos<0) conflict()
    result.splice(pos,1)
  }
  for (const cut of to) if (!from.some(r=>same(r,cut))) {
    if (result.some(r=>same(r,cut))) conflict()
    result.push(cut)
  }
  return result
}
function moves(from:ImageMove[]=[],to:ImageMove[]=[],live:ImageMove[]=[]) {
  if (same(from,to)) return live
  const result=new Map(live.map(m=>[m.key,m]))
  for (const key of new Set([...from,...to].map(m=>m.key))) {
    const a=from.find(m=>m.key===key),b=to.find(m=>m.key===key),c=result.get(key)
    if (same(a,b)) continue
    const dx=(c?.dx??0)+(b?.dx??0)-(a?.dx??0)
    const dy=(c?.dy??0)+(b?.dy??0)-(a?.dy??0)
    const image=a?.image??b?.image??c?.image
    if (image) {
      const [x,y,r,t]=image.rect, [l,top,right,bottom]=image.limit
      if (x+dx<l-.001 || y+dy<top-.001 || r+dx>right+.001 || t+dy>bottom+.001)
        conflict('この移動を戻すと画像が枠の外にはみ出します。')
    } else if (!same(a,c)) conflict()
    const crop=merge(a?.crop,b?.crop,c?.crop) as Mark['crop']
    if (!crop && Math.abs(dx)+Math.abs(dy)<.00001) result.delete(key)
    else result.set(key,{key,dx,dy,image,crop})
  }
  return Array.from(result.values())
}

function patchMark(page:Page,from:Mark,to:Mark,live:Mark) {
  if (same(from,to)) return live
  // Row geometry of a linked quote and the dimensions of a flowing text
  // box are recalculated by compose. Do not treat reflow as a manual edit.
  const automatic=from.flow && to.flow && !from.flow.fixed && !to.flow.fixed
  const ignoreSize=from.flow && to.flow
  const linked=from.anchor?.target && from.anchor.target===to.anchor?.target &&
    from.anchor.quote===to.anchor?.quote
  const a={...from},b={...to}
  if (linked) Object.assign(a,{x:b.x,y:b.y,w:b.w,h:b.h,turn:b.turn,anchor:b.anchor})
  if (ignoreSize) a.h=b.h
  if (automatic) a.w=b.w
  // Position changes are translations. Keep subsequent independent nudges.
  if (!a.anchor && a.turn===b.turn && a.turn===live.turn) {
    for (const k of ['x','y'] as const) if (a[k]!==b[k]) {
      b[k]=live[k]+(b[k]-a[k])
      a[k]=live[k]
    }
  }
  const result=merge(a,b,live) as Mark
  if (result===live) return live
  const size=sizeAt(page,result.turn)
  const mark={...result}
  if (mark.flow && !mark.flow.fixed)
    mark.w=Math.min(size.w-mark.x,naturalWidth(mark.text!,mark.face,mark.size))
  if (!mark.anchor && (mark.x<-.01 || mark.y<-.01 || mark.x+mark.w>size.w+.01 ||
      !mark.flow && mark.y+mark.h>size.h+.01)) conflict('この変更を戻すと用紙からはみ出します。')
  return mark
}
function patchPage(a:Page,b:Page,c:Page):Page {
  const marks=ordered(a.marks,b.marks,c.marks,'要素',(from,to,live)=>patchMark(c,from,to,live))
  const grid=merge(a.grid,b.grid,c.grid) as Page['grid']
  const imageMoves=moves(a.imageMoves,b.imageMoves,c.imageMoves)
  const newCuts=elements(a.cuts,b.cuts,c.cuts)
  const dismissedStrikes=elements(a.dismissedStrikes??[],b.dismissedStrikes??[],c.dismissedStrikes??[])
  const turn=(c.turn+b.turn-a.turn+360)%360
  if (same(dismissedStrikes,c.dismissedStrikes??[]) && marks===c.marks && grid===c.grid && same(imageMoves,c.imageMoves??[]) && newCuts===c.cuts && turn===c.turn)
    return c
  const kept=byId(marks)
  for (const m of marks) {
    const target=m.anchor?.target
    if (target && !kept.has(target) && c.marks.some(v=>v.id===target))
      conflict('この文字には、後から付けたコメントや印があります。')
  }
  return {...c,marks,grid,turn,imageMoves,dismissedStrikes,cuts:newCuts}
}

export function selectiveChange(book:Book,id:string) {
  const steps=[...book.past,book.current]
  const i=steps.findIndex(s=>s.step===id)
  const entry=book.current.log.find(e=>e.id===id)
  if (i<=0 || !entry) return conflict('この変更の前後のデータが残っていません。')
  const from=steps[entry.undone?i-1:i]
  const to=steps[entry.undone?i:i-1]
  const current=book.current.pages
  const conversion=steps[i].conversion
  let check:Mark|undefined
  const next=ordered(from.pages,to.pages,current,'ページ',(a,b,c)=>{
    if (conversion && entry.page===c.id) {
      // Normally undo drops the added text and restores the original PDF
      // glyphs. If the user subsequently moved or styled that same line,
      // retain the conversion and reverse only the changed properties.
      const after=entry.undone?b:a
      const mark=after.marks.find(m=>m.id===conversion.id)
      const live=c.marks.find(m=>m.id===conversion.id)
      if (mark && live && (entry.undone || !same(mark,live) ||
          c.marks.some(m=>m.anchor?.target===live.id && !after.marks.some(v=>v.id===m.id)))) {
        const before={...after,marks:after.marks.map(m=>m===mark?conversion:m)}
        const result=entry.undone?patchPage(before,after,c):patchPage(after,before,c)
        check=result.marks.find(m=>m.id===conversion.id)
        return result
      }
    }
    return patchPage(a,b,c)
  })
  if (!next.length) conflict('文書には1ページ以上必要です。')
  if (next===current) conflict('対象の変更を確認できませんでした。')
  const pages=compose(next)
  const stories=new Map<string,string>()
  for (const p of pages) for (const m of p.marks) {
    if (m.frame) {
      const text=stories.get(m.frame.thread)
      if (text!==undefined && text!==m.text) conflict('連結した原稿がその後に編集されています。')
      stories.set(m.frame.thread,m.text!)
    }
    if (m.flow && (m.overflow || m.y+m.h>sizeAt(p,m.turn).h+.01))
      conflict('この変更を戻すと文章が枠に収まりません。')
  }
  const pos=pages.findIndex(p=>p.id===entry.page)
  const focus=pos<0?Math.min(steps[i].focus,pages.length-1):pos
  const log=book.current.log.map(e=>e.id===id?{...e,undone:!entry.undone}:e)
  return {pages,focus,log,check}
}
