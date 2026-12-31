import { native } from './native'
import { Editor } from '../cli/actions.mjs'
import { request, loadTypeface } from './backend'
import { library } from './faces'
import { compose, threads } from './layout'
import { hasRedactions } from './model'
import type { Page, TextLine, PDFImage } from './model'
import type { Edit } from './changes'
import { dataLimit, origin, pageLimit, validatePlan } from './codexPlan'
import type { PageInfo, Plan } from './codexPlan'

const meta=document.querySelector<HTMLMetaElement>('meta[name="folio-codex"]')
let key=location.origin===origin ? meta?.content : undefined
meta?.remove()
export const connected=()=>!!native || !!key
export const standalone=location.protocol==='file:'
export const connectionError='連携を開始できません。Folio-Codex を起動してから、もう一度お試しください。'

// Bind a file window explicitly. Only the public readiness signal uses "*"
// in connect.html. The capability travels on a private MessageChannel.
export function connect(signal:AbortSignal,show:(code:string)=>void) {
  if (native || key) return Promise.resolve()
  if (!standalone) return Promise.reject(Error('連携版を開き直してください。'))
  return new Promise<void>((resolve,reject)=>{
    const popup=window.open(origin+'/connect','_blank','popup,width=500,height=400')
    if (!popup) return reject(Error('接続画面を開けません。Folio のポップアップを許可してください。'))
    const code=String(1000+crypto.getRandomValues(new Uint32Array(1))[0]%9000)
    const {port1,port2}=new MessageChannel()
    let ready=false
    function finish(message?:string) {
      clearInterval(timer)
      window.removeEventListener('message',listener)
      signal.removeEventListener('abort',abort)
      port1.close()
      popup?.close()
      if (message) reject(Error(message))
      else resolve()
    }
    const abort=()=>finish('依頼を中止しました。')
    const listener=(e:MessageEvent)=>{
      if (ready || e.origin!==origin || e.source!==popup || e.data!=='folio-ready') return
      ready=true
      popup.postMessage({code},origin,[port2])
    }
    port1.onmessage=e=>{
      if (typeof e.data!=='string' || !/^[a-f0-9]{64}$/.test(e.data)) return finish(connectionError)
      key=e.data
      finish()
    }
    const started=Date.now()
    const timer=setInterval(()=>{
      if (popup.closed) return finish('接続をキャンセルしました。')
      if (Date.now()-started>(ready?90000:4500)) finish(connectionError)
    },250)
    signal.addEventListener('abort',abort,{once:true})
    window.addEventListener('message',listener)
    show(code)
  })
}
export async function askCodex(task:string,pages:PageInfo[],signal:AbortSignal) {
  signal.throwIfAborted()
  const body=JSON.stringify({task,pages})
  if (new Blob([body]).size>dataLimit) throw Error('情報量が多すぎます。対象ページを減らしてください。')
  if (native) return validatePlan(await native.propose(task,pages,signal),pages)
  if (!key) throw Error(connectionError)
  let res
  try {
    res=await fetch(origin+'/plan',{method:'POST',headers:{'Content-Type':'application/json','X-Folio-Key':key},
      credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',body,signal})
  } catch {
    if (standalone && !signal.aborted) key=undefined
    throw Error(connectionError)
  }
  if (res.status===403) {
    if (standalone) key=undefined
    throw Error(standalone?'接続が切れました。もう一度「Codexに依頼」を押してください。':'連携版を再起動しました。作業を保存して画面を再読み込みしてください。')
  }
  const result=await res.json()
  if (!res.ok) throw Error(result.error||connectionError)
  return validatePlan(result,pages)
}

type NativePage={lines:TextLine[];images:PDFImage[]}
export type Context={original:Page[];pages:PageInfo[];native:Map<string,NativePage>;hidden:number}
export type Transition={pages:Page[];edit:Edit;index:number}
function editorFor(ctx:Context,checks:{face:string;text:string}[]) {
  // Keep the same page and object IDs as the file-based CLI. Source PDF
  // bytes, bitmap data and undo history never leave this browser.
  return new Editor({pages:ctx.original.slice(),records:[]},'Codex',new Map(),{
    textLines:p=>ctx.native.get(p.id)?.lines??[],
    listImages:p=>ctx.native.get(p.id)?.images??[],
    comments:()=>[],
    loadTypeface:face=>{if (!library.has(face)) throw Error('指定の書体が見つかりません。')},
    missingGlyph:data=>{checks.push(data);return ''} // checked asynchronously before showing the proof
  })
}
export async function inspectPages(original:Page[],indexes:number[],signal:AbortSignal) {
  if (hasRedactions(original)) throw Error('黒塗りを含む文書は依頼できません。')
  if (!indexes.length) throw Error('ページ番号を確認してください。')
  if (indexes.length>pageLimit) throw Error('一度に指定できるのは'+pageLimit+'ページまでです。')
  const ctx:Context={original,pages:[],native:new Map(),hidden:0}
  const editor=editorFor(ctx,[])
  const groups=threads(original)
  let bytes=0
  for (const i of indexes) {
    signal.throwIfAborted()
    const page=original[i]
    if (page.source) ctx.native.set(page.id,await request('structure',page))
    const {page:n,width,height,rotation,objects}=editor.inspect(i+1)
    const visible:PageInfo={page:n,width,height,rotation,objects:[]}
    let images=0,lines=0
    for (const item of objects) {
      if (!['text','image'].includes(item.kind)) continue
      const mark=page.marks[Number(item.id.split('.m')[1])-1]
      // Every linked frame contains the whole story (including other pages).
      if (item.locked || mark?.frame && (groups.get(mark.frame.thread)!.length>1 || mark.overflow)) {
        ctx.hidden++;continue
      }
      const {id,kind,x,y,width,height}=item
      const label=kind==='image'?'画像'+(++images):'文章'+(++lines)
      const box={id,label,kind,x,y,width,height}
      if (kind==='image') visible.objects.push({...box,canCrop:item.canCrop})
      else {
        const {text,face,size,bold,color}=item
        visible.objects.push({...box,text,face:face?.startsWith('local')?'custom':face,size,bold,color})
      }
    }
    bytes+=new Blob([JSON.stringify(visible)]).size
    if (bytes>dataLimit) throw Error('ページの情報量が多すぎます。範囲を絞ってください。')
    ctx.pages.push(visible)
  }
  return ctx
}
export async function previewPlan(ctx:Context,plan:Plan,signal:AbortSignal) {
  if (!plan.steps.length) throw Error(plan.summary||'変更箇所が見つかりません。対象の文章を指定してください。')
  const checks:{face:string;text:string}[]=[]
  const editor=editorFor(ctx,checks)
  const changes:Transition[]=[]
  const objects=new Map(ctx.pages.flatMap(p=>p.objects.map(o=>[o.id,o] as const)))
  for (const step of plan.steps) {
    signal.throwIfAborted()
    const target=step.id?objects.get(step.id):undefined
    const face=step.face??target?.face
    if (face && face!=='custom') {
      if (!library.has(face)) throw Error('指定の書体が見つかりません。')
      await loadTypeface(face)
    }
    if (step.op==='replace' && step.text===target?.text && Object.keys(step).length===3) continue
    const count=editor.records.length
    try {editor.apply(step)} catch(e) {
      const why=e instanceof Error && /[ぁ-んァ-ヶ一-龠]/.test(e.message)?e.message:'変更内容を確認してください。'
      throw Error('編集案を適用できません。'+why)
    }
    if (count===editor.records.length) continue
    const edit=editor.records[count]
    const index=editor.pages.findIndex(p=>p.id===edit.page)
    editor.pages=compose(editor.pages)
    if (editor.pages[index].marks.some(m=>m.overflow)) throw Error('文字が枠に収まりません。文章を短くするか、枠を広げてください。')
    changes.push({pages:editor.pages.slice(),edit,index})
  }
  for (const check of checks) {
    signal.throwIfAborted()
    const bad=await request('missingGlyph',check)
    if (bad) throw Error('「'+bad+'」を表示できない書体です。別の書体を指定してください。')
  }
  if (!changes.length) throw Error('変更する箇所がありませんでした。')
  return changes
}
