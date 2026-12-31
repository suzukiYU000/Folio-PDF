import { request, loadTypeface, openSource } from './backend'
import { familyName, library } from './faces'
import type { Edit, PDFHistory } from './changes'
import { kinds } from './changes'
import { uid } from './model'
import type { Mark, Page } from './model'

const format='Folio/1'
const fail=()=>{throw Error('編集用ファイルの形式または内容を確認してください。')}
const string=(s:unknown,max=100000)=>typeof s==='string' && s.length<=max
const finite=(v:unknown,min=-100000,max=100000)=>typeof v==='number' && Number.isFinite(v) && v>=min && v<=max
const data64=(s:string)=>/^[a-zA-Z0-9+/]+=*$/.test(s)
const angle=(n:number)=>[0,90,180,270].includes(n)
function encode(bytes:Uint8Array) {
  let binary=''
  for (let i=0;i<bytes.length;i+=32768) binary+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(binary)
}

// Store one clean background for the current page order. Redactions are
// already applied, annotations from this session remain separate editable marks.
export async function packProject(pages:Page[],records:Edit[]) {
  const faces=Object.fromEntries(pages.flatMap(p=>p.marks.filter(m=>m.kind==='text').map(m=>[m.face,familyName(m.face)])))
  const source=pages.some(p=>p.source)?encode(await request('export',{
    pages:pages.map(p=>({...p,turn:0,folio:undefined,marks:[]}))
  })):''
  const data=pages.map((p,index)=>({
    id:p.id,w:p.w,h:p.h,turn:p.turn,grid:p.grid,index,
    previous:records.filter(e=>e.page===p.id).map(({page,imported,...history})=>({...history,id:uid()})),
    marks:p.marks.map(({rows,overflow,...m})=>m)
  }))
  return new TextEncoder().encode(JSON.stringify({format,source,faces,pages:data}))
}

function validateMark(m:Mark) {
  if (typeof m.kind!=='string' || !Object.hasOwn(kinds,m.kind) || !angle(m.turn) ||
    ![m.x,m.y].every(n=>finite(n)) || ![m.w,m.h,m.width,m.size].every(n=>finite(n,0,100000)) ||
    !/^#[a-f0-9]{6}$/i.test(m.color) || !string(m.color) || !string(m.face,80) ||
    !/^[a-z][a-z0-9]+$/.test(m.face) || (m.author!==undefined && !string(m.author,200)) ||
    (m.modified!==undefined && !finite(m.modified,0,8e15)) || (m.created!==undefined && !finite(m.created,0,8e15))) fail()
  if (m.text!==undefined && !string(m.text,400000) ||
      m.fit!==undefined && !['cover','contain'].includes(m.fit) ||
      ![m.bold,m.flipX,m.flipY,m.locked,m.frame?.balance].every(v=>v===undefined || typeof v==='boolean')) fail()
  if (['text','note'].includes(m.kind) && (!string(m.text,400000) || m.size<=0)) fail()
  if (m.kind==='image' && (typeof m.image!=='string' || !/^data:image\/(jpeg|png);base64,/.test(m.image) ||
    !data64(m.image.slice(m.image.indexOf(',')+1)) || !finite(m.aspect,1/10000,10000))) fail()
  if (m.kind==='pen' || m.kind==='signature') {
    if (!Array.isArray(m.paths) || !m.paths.every(path=>Array.isArray(path) && path.length &&
      path.every(p=>Array.isArray(p) && p.length===2 && p.every(v=>finite(v))))) fail()
  }
  if (m.crop!==undefined && (m.kind!=='image' || !m.crop || !finite(m.crop.zoom,1,8) ||
     !finite(m.crop.x,0,1) || !finite(m.crop.y,0,1))) fail()
  const flow=m.flow
  if (flow && (m.frame || m.kind!=='text' || !finite(flow.leading,100,400) || typeof flow.fixed!=='boolean' ||
    !['left','center','right','justify'].includes(flow.align))) fail()
  const a=m.anchor
  if (m.kind==='strike' && !a) fail()
  if (a && (!['note','strike','redact','highlight'].includes(m.kind) || !string(a.quote,400000) || !Array.isArray(a.rects) || !a.rects.length ||
    a.rects.length>100000 || !a.rects.every(r=>Array.isArray(r) && r.length===4 && r.every(v=>finite(v)) &&
      r[0]<r[2] && r[1]<r[3]) || a.target!==undefined && !string(a.target,80) ||
    a.start!==undefined && (!Number.isInteger(a.start) || !finite(a.start,0,400000)))) fail()
  const f=m.frame
  if (f && (m.kind!=='text'|| !string(f.thread,80) || !finite(f.order,0) || !finite(m.size,3,300) ||
    !finite(f.leading,100,400) || !finite(f.tracking,-80,1000) || !Number.isInteger(f.columns) ||
    !finite(f.columns,1,6) || !finite(f.gutter,0,120) || !['left','right','center','justify'].includes(f.align))) fail()
  m.rows=undefined;m.overflow=undefined
}
function validateHistory(e:PDFHistory) {
  if (!string(e.title,300) || !string(e.author,200) || !string(e.id,1000) || !finite(e.time,0,8e15) ||
    ![e.before,e.after,e.detail].every(v=>v===undefined || string(v,500000)) || (e.turn!==undefined && !angle(e.turn)) ||
    (e.rect!==undefined && (!Array.isArray(e.rect) || e.rect.length!==4 || !e.rect.every(v=>finite(v,-1e6,1e6))))) fail()
}

export async function readProject(file:File) {
  if (file.size>400*1024*1024) throw Error('編集用ファイルは400 MB以下にしてください。')
  try {
    const data=JSON.parse(await file.text())
    const pages:Page[]=data.pages
    if (data.format!==format || !Array.isArray(pages) || !pages.length || pages.length>10000 ||
      typeof data.source!=='string' || data.source && !data64(data.source)) fail()
    const ids=new Set<string>(),faces=new Set<string>(),stories=new Map<string,string>()
    function checkId(id:string) {
      if (!string(id,80) || !/^[\da-f-]+$/i.test(id) || ids.has(id)) fail()
      ids.add(id)
    }
    for (const [index,p] of pages.entries()) {
      checkId(p.id)
      if (!finite(p.w,.01) || !finite(p.h,.01) || !angle(p.turn) || !Array.isArray(p.marks) || !Array.isArray(p.previous)) fail()
      p.previous!.forEach(validateHistory)
      const g=p.grid
      if (g && (typeof g.numbers!=='boolean' || !finite(g.columns,1,6)|| !Number.isInteger(g.columns)||!finite(g.margin,0)||!finite(g.gutter,0,120))) fail()
      for (const m of p.marks) {
        checkId(m.id)
        validateMark(m)
        if (m.kind==='text') faces.add(m.face)
        if (m.frame) {
          const key=m.frame.thread
          if (stories.has(key) && stories.get(key)!==m.text) fail()
          stories.set(key,m.text!)
        }
      }
      p.imageMoves=undefined;p.highlights=undefined;p.sourceStrikes=undefined;p.dismissedStrikes=undefined
      p.cuts=[];p.source='';p.archived=true;p.index=index;p.folio=undefined
    }
    for (const id of faces) {
      if (!library.has(id) && (!/^local[0-9a-f]{32}$/.test(id)||!string(data.faces?.[id],250))) fail()
    }
    return {pages,source:data.source as string,names:data.faces as Record<string,string>,faces:[...faces]}
  } catch { throw Error('Folioの編集用ファイルを開けません。ファイルの形式と内容を確認してください。') }
}
export type Project=Awaited<ReturnType<typeof readProject>>
export async function openProject(project:Project) {
  const {pages,source,faces}=project
  await Promise.all(faces.map(loadTypeface))
  let forms=false
  if (source) {
    const key=uid()
    const data=Uint8Array.from(atob(source),c=>c.charCodeAt(0))
    const info=await openSource({key,data,primary:true,expected:pages.map(({w,h})=>({w,h}))})
    forms=info.forms
    for (const p of pages) {p.source=key;p.highlights=info.highlights[p.index];p.sourceStrikes=info.strikes[p.index]}
  }
  return {pages,forms}
}
