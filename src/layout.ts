import { measure } from './metrics'
import { followNotes } from './selection'
import { clamp, defaults, uid, visibleSize } from './model'
import type { Box, Flow, Frame, Grid, Mark, Page, Row, Size, TextLine } from './model'

export const mm=72/25.4
export const inMM=(pt:number)=>Number((pt/mm).toFixed(2))
export const gridDefaults:Grid={margin:16*mm,columns:2,gutter:6*mm,numbers:false}
export function gridFor(size:Size,grid=gridDefaults):Grid {
  const margin=Math.min(grid.margin,Math.min(size.w,size.h)*.4)
  const gutter=Math.min(grid.gutter,(size.w-2*margin)/(grid.columns*2))
  return {...grid,margin,gutter}
}
export function contentBox(size:Size,grid?:Grid):Box {
  const {margin}=gridFor(size,grid)
  return {x:margin,y:margin,w:size.w-2*margin,h:size.h-2*margin}
}
export function blankPage(size:Size,grid?:Grid):Page {
  return {id:uid(),source:'',index:0,w:size.w,h:size.h,turn:0,marks:[],cuts:[],grid}
}
export function textFrame(box:Box,turn:number,grid:Grid):Mark {
  return {...defaults,id:uid(),kind:'text',size:11,face:'mincho',turn,text:'',...box,
    frame:{thread:uid(),order:0,align:'justify',leading:170,tracking:0,
      columns:grid.columns,gutter:grid.gutter,balance:true}}
}

const opening=/[「『（〔〈《【［｛“‘(［｟〖〘〚]/
const closing=/[、。，．？！：；」』）〕〉》】］｝ーぁぃぅぇぉっゃゅょァィゥェォッャュョヵヶ々…!?.,:;”’)\]｠〗〙〛％%]/
const word=/[\p{Script=Latin}\p{N}'’_]/u
function canBreak(a:string,b:string) {
  if (opening.test(a) || closing.test(b) || b===' ' || b==='\u00a0' || a==='\u00a0') return false
  if (word.test(a) && word.test(b) || /[.,]/.test(a) && /\d/.test(b)) return false
  return !/[\p{M}\u200d]/u.test(b) && a!=='\u200d'
}

export const normalizeText=(text:string)=>text.replace(/\r\n?/g,'\n').replaceAll('\t','    ').normalize('NFC')
export const joinBreaks=(text:string)=>text.replace(/([^\n])\n(?=[^\n])/gu,(_,a:string,i:number)=>{
  const b=text[i+a.length+1]
  return a+(word.test(a) && word.test(b)?' ':'')
})

// Soft breaks never enter the original story. Return the offset after a
// hard newline or separator so consecutive blank lines survive recomposition.
function nextRow(chars:string[],pos:number,limit:number,widthOf:(char:string)=>number,gap:number) {
  let end=pos,width=0,good=pos,goodWidth=0
  while (end<chars.length && chars[end]!=='\n') {
    const step=widthOf(chars[end])+(end>pos?gap:0)
    if (width+step>limit+.001) break
    width+=step
    end++
    if (canBreak(chars[end-1],chars[end]??'')) {good=end;goodWidth=width}
  }
  if (end===pos && chars[pos]!=='\n') return
  const wrapped=end<chars.length && chars[end]!=='\n'
  if (wrapped && chars[end]!==' ' && good>pos) {end=good;width=goodWidth}
  let next=end
  if (wrapped) {
    while (chars[next]===' ') next++
    while (end>pos+1 && chars[end-1]===' ') {
      width-=widthOf(' ')+gap
      end--
    }
  }
  const soft=next<chars.length && chars[next]!=='\n'
  if (chars[next]==='\n') next++
  return {end,width,next,soft}
}

function typeset(mark:Mark,chars:string[],start:number) {
  const {size,w,h,face}=mark
  const {align,columns,gutter,leading,tracking}=mark.frame!
  const column=(w-(columns-1)*gutter)/columns
  const advance=measure(face)
  const widthOf=(c:string)=>advance(c)*size
  const gap=tracking/1000*size
  const rows:Row[]=[]
  let pos=start
  for (let c=0;c<columns && pos<chars.length;c++) {
    for (let y=size;y+size*.2<=h+.001 && pos<chars.length;y+=size*leading/100) {
      const line=nextRow(chars,pos,column,widthOf,gap)
      if (!line) return {rows,pos}
      const {end,width,next,soft}=line
      const extra=Math.max(0,column-width)
      const x=c*(column+gutter)+(align==='right'?extra:align==='center'?extra/2:0)
      const justify=align==='justify' && soft && end-pos>1 && extra/(end-pos-1)<size*.6
      const spacing=gap+(justify?extra/(end-pos-1):0)
      rows.push({x,y,text:chars.slice(pos,end).join(''),spacing,start:pos})
      pos=next
    }
  }
  if (mark.frame!.balance && columns>1 && pos===chars.length && rows.length) {
    // Only the final, partially filled frame needs balancing. Line breaks
    // stay intact because all columns in a frame have equal widths.
    const step=size*leading/100
    const capacity=1+Math.floor((h+.001-size*1.2)/step)
    const base=Math.floor(rows.length/columns), extra=rows.length%columns
    let index=0
    for (let c=0;c<columns;c++) {
      for (let j=0;j<base+Number(c<extra);j++,index++) {
        rows[index].x+=(c-Math.floor(index/capacity))*(column+gutter)
        rows[index].y=size+j*step
      }
    }
  }
  return {rows,pos}
}


export const defaultFlow:Flow={leading:135,align:'left',fixed:false}
export function naturalWidth(text:string,face:string,size:number) {
  const advance=measure(face)
  let line=0,max=0
  for (const ch of text) {
    if (ch==='\n') line=0
    else line+=advance(ch)*size
    max=Math.max(max,line)
  }
  return Math.max(1,max)
}

// Single-column text uses the same line breaking and PDF baselines as frames.
// Its height follows the text, while dragging an edge only changes the width.
export function flowText(m:Mark):Mark {
  const flow=m.flow??defaultFlow
  const chars=Array.from(m.text??'')
  const frame:Frame={...flow,thread:'',order:0,columns:1,gutter:0,tracking:0}
  const {rows,pos}=typeset({...m,h:Infinity,frame},chars,0)
  const h=m.size*(1.2+Math.max(0,rows.length-1)*flow.leading/100)
  return {...m,h,flow,rows,overflow:chars.length-pos}
}
export function lineToMark(line:TextLine,page:Size):Mark {
  const {text,size,face,color,bold,baseline}=line
  const w=Math.min(page.w,Math.max(1,line.rect[2]-line.rect[0]))
  const h=1.2*size
  return {...defaults,kind:'text',id:uid(),text,size,face,color,bold,turn:0,w,h,
    x:clamp(baseline[0],0,page.w-w),y:clamp(baseline[1]-size,0,page.h-h)}
}
// Auto width follows the space to the right of the insertion point. A
// manually sized box keeps its requested width as the user moves it.
export function placeText(m:Mark,page:Size,left:number,top:number):Mark {
  if (m.kind==='text' && !m.frame && !m.flow?.fixed) {
    const x=clamp(left,0,page.w-m.size)
    const w=Math.min(naturalWidth(m.text!,m.face,m.size),page.w-x)
    const reflow=flowText({...m,x,w})
    if (!reflow.overflow && reflow.h<=page.h) return {...reflow,y:clamp(top,0,page.h-reflow.h)}
  }
  return {...m,x:clamp(left,0,page.w-m.w),y:clamp(top,0,page.h-m.h)}
}
export function resizeText(m:Mark,width:number):Mark {
  return flowText({...m,w:width,flow:{...(m.flow??defaultFlow),fixed:true}})
}
export function previewFrame(pages:Page[],mark:Mark) {
  const chars=Array.from(mark.text??'')
  const group=threads(pages).get(mark.frame!.thread)??[]
  let start=0
  for (const m of group) {
    if (m.id===mark.id) break
    start=typeset(m,chars,start).pos
  }
  const {rows,pos}=typeset(mark,chars,start)
  return {...mark,rows,overflow:group.at(-1)?.id===mark.id?chars.length-pos:0}
}

export function threads(pages:Page[]) {
  const groups=new Map<string,Mark[]>()
  for (const page of pages) for (const m of page.marks) if (m.frame) {
    const key=m.frame.thread
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(m)
  }
  for (const group of groups.values()) group.sort((a,b)=>a.frame!.order-b.frame!.order)
  return groups
}
export function compose(pages:Page[]):Page[] {
  const replacements=new Map<string,Mark>()
  for (const group of threads(pages).values()) {
    const chars=Array.from(group[0].text??'')
    let cursor=0
    for (const item of group) {
      const {rows,pos}=typeset(item,chars,cursor)
      cursor=pos
      replacements.set(item.id,{...item,rows,overflow:item===group.at(-1)?chars.length-cursor:0})
    }
  }
  return pages.map((page,i)=>{
    if (!page.grid && !page.folio && !page.marks.some(m=>m.frame||m.flow||m.anchor)) return page
    const {w,h}=visibleSize(page)
    const folio:Mark|undefined=page.grid?.numbers ? {
      ...defaults,id:'number'+page.id,kind:'text',turn:page.turn,text:String(i+1).padStart(2,'0'),
      face:'gothic',color:'#555d62',size:9,x:w/2-(i<99?5:8),y:h-clamp(page.grid.margin*.6,13,26),w:22,h:11
    }:undefined
    const marks=page.marks.map(m=>replacements.get(m.id)??(m.flow?flowText(m):m))
    return {...page,marks:followNotes(marks),folio}
  })
}

export function overflowPage(pages:Page[]) {
  return pages.findIndex(p=>p.marks.some(m=>m.overflow))
}
// The text and paragraph settings belong to the story. A frame's geometry,
// number of columns and gutter are local to that frame.
export function updateStory(pages:Page[],mark:Mark) {
  const {face,color,size,bold,text,frame}=mark
  const {align,leading,tracking}=frame!
  return pages.map(p=>({...p,marks:p.marks.map(m=>{
    if (m.id===mark.id) return mark
    if (m.frame?.thread!==frame!.thread) return m
    return {...m,face,color,size,bold,text,frame:{...m.frame,align,leading,tracking}}
  })}))
}
export function copyMark(mark:Mark) {
  const frame=mark.frame?{...mark.frame,thread:uid(),order:0}:undefined
  return {...mark,id:uid(),frame}
}
export function columnEdges(w:number,{columns,gutter}:Pick<Frame,'columns'|'gutter'>) {
  const step=(w+gutter)/columns
  return Array.from({length:columns-1},(_,i)=>(i+1)*step).flatMap(x=>[x-gutter,x])
}
