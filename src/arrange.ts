import { between, bounds, clamp, visibleSize } from './model'
import { imageArea, imageFrame } from './imageGeometry'
import { noteBox } from './selection'
import type { Box, Mark, Page, PDFImage, TextLine } from './model'
import type { Point } from 'mupdf'

export type Member={mark:Mark;line?:TextLine;image?:PDFImage}
export type Axis='left'|'center'|'right'|'top'|'middle'|'bottom'|'evenX'|'evenY'
export type Guides={x?:number;y?:number}

export function matches(a:Member,b:Member) {
  if (a.line && b.line) return a.line.text===b.line.text &&
    a.line.rect.every((v,i)=>Math.abs(v-b.line!.rect[i])<.01)
  return a.mark.id===b.mark.id
}
export const frames=(page:Page,items:Member[])=>items.map(m=>imageFrame(page,m.mark))
export const union=(boxes:Box[])=>noteBox(boxes.map(bounds))

export function guideMatch(target:Box,others:Box[],scale:number) {
  function closest(center:boolean) {
    const k=center?'x':'y',dim=center?'w':'h'
    let d=5/scale,offset=0,at:number|undefined
    const goals=others.flatMap(m=>[m[k],m[k]+m[dim]*.5,m[k]+m[dim]])
    for (const edge of [target[k],target[k]+target[dim]*.5,target[k]+target[dim]])
      for (const v of goals) if (Math.abs(v-edge)<d) {
        d=Math.abs(v-edge);at=v;offset=v-edge
      }
    return {offset,at}
  }
  const x=closest(true),y=closest(false)
  return {dx:x.offset,dy:y.offset,lines:{x:x.at,y:y.at}}
}
export function groupShift(page:Page,items:Member[],dx:number,dy:number):Point {
  let left=-Infinity,top=-Infinity,right=Infinity,bottom=Infinity
  for (const item of items) {
    const limit=imageArea(page,item.image),f=imageFrame(page,item.mark)
    left=Math.max(left,limit.x-f.x)
    top=Math.max(top,limit.y-f.y)
    right=Math.min(right,limit.x+limit.w-f.w-f.x)
    bottom=Math.min(bottom,limit.y+limit.h-f.h-f.y)
  }
  return [clamp(dx,left,right),clamp(dy,top,bottom)]
}

function translate(page:Page,item:Member,dx:number,dy:number):Member {
  const m=item.mark
  const [a,b,c,d]=between(page,page.turn,m.turn)
  const [u,v]=groupShift(page,[item],dx,dy)
  if (Math.abs(dx-u)+Math.abs(dy-v)>.01) throw Error('移動先が画像の枠や用紙の外にあります。')
  return {...item,mark:{...m,x:m.x+a*dx+c*dy,y:m.y+b*dx+d*dy}}
}
export function arrange(page:Page,items:Member[],action:Axis|Point) {
  if (Array.isArray(action)) {
    const [dx,dy]=groupShift(page,items,...action)
    return items.map(item=>translate(page,item,dx,dy))
  }
  const boxes=frames(page,items),outer=union(boxes)
  const horizontal=['left','right','center','evenX'].includes(action)
  const pos=horizontal?'x':'y',dim=horizontal?'w':'h'
  const targets:number[]=[]
  if (action==='evenX'||action==='evenY') {
    const order=boxes.map((_,i)=>i).sort((a,b)=>boxes[a][pos]-boxes[b][pos])
    const gap=(outer[dim]-boxes.reduce((sum,r)=>sum+r[dim],0))/(boxes.length-1)
    if (gap<-.005) throw Error('等間隔に並べるには、両端の要素をさらに離してください。')
    let origin=outer[pos]
    for (const i of order) {
      targets[i]=origin
      origin+=boxes[i][dim]+gap
    }
  } else {
    const factor=action==='left'||action==='top'?0:action==='center'||action==='middle'?.5:1
    for (const f of boxes) targets.push(outer[pos]+(outer[dim]-f[dim])*factor)
  }
  return items.map((item,i)=>{
    const d=targets[i]-boxes[i][pos]
    return translate(page,item,horizontal?d:0,horizontal?0:d)
  })
}
export const sheetBox=(page:Page)=>({x:0,y:0,...visibleSize(page)})
