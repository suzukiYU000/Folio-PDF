import { resetMetrics } from './metrics'
import { inspectFont, library } from './faces'
import { visibleSize } from './model'
import type { Page, RequestMap } from './model'

const embedded = (name: string) => document.getElementById(name)!.textContent!
function decode(name: string) {
  const source = atob(embedded(name))
  const bytes = new Uint8Array(source.length)
  for (let i=0; i<bytes.length; i++) bytes[i]=source.charCodeAt(i)
  return bytes
}
export const bridgeCommand = () => decode('bridge')
export const localCommand = () => decode('cli')
export const demo = () => decode('sample')
export const notices = () => embedded('notices')

// A blob worker keeps the complete editor usable via file:// without a server.
const url = URL.createObjectURL(new Blob([
  'const backlog=[];self.onmessage=e=>backlog.push(e);(async()=>{',
  'let binary=atob("',embedded('wasm'),'");const bytes=new Uint8Array(binary.length);',
  'for(let i=0;i<bytes.length;i++) bytes[i]=binary.charCodeAt(i);binary=null;',
  'globalThis.$libmupdf_wasm_Module={locateFile:()=>"",wasmBinary:bytes};\n', embedded('worker'),
  '\nfor(const event of backlog) self.onmessage(event);backlog.length=0})().catch(e=>{console.error(String(e));self.postMessage({failed:true})})'
], { type: 'text/javascript' }))
const worker = new Worker(url)
document.getElementById('wasm')!.remove()
document.getElementById('worker')!.remove()
let sequence = 0
let failure: Error | undefined
const requests = new Map<number,{ resolve: (value: unknown) => void; reject: (e: Error) => void }>()
worker.onmessage = ({ data: { id, result, error, failed } }) => {
  if (failed) return onFailure()
  const pending = requests.get(id)
  requests.delete(id)
  if (error) pending?.reject(new Error(error))
  else pending?.resolve(result)
}
worker.onerror = onFailure
function onFailure() {
  failure = new Error('PDFエンジンを起動できません。Chrome または Edge で開き直してください。')
  for (const request of requests.values()) request.reject(failure)
  requests.clear()
}
export function request<K extends keyof RequestMap>(op: K, payload: RequestMap[K][0]): Promise<RequestMap[K][1]> {
  return new Promise((resolve,reject) => {
    if (failure) return reject(failure)
    const id = ++sequence
    requests.set(id,{ resolve: value => resolve(value as RequestMap[K][1]), reject })
    worker.postMessage({ id, op, payload })
  })
}

// Keep immutable inputs separate from the changing workspace. IndexedDB
// can share these blobs across writes without re-encoding a PDF on each edit.
export type PDFInput={key:string; primary:boolean; file:Blob}
export const pdfInputs=new Map<string,PDFInput>()
export const localFonts=new Map<string,File>()
export async function openSource(input:RequestMap['open'][0],file?:Blob) {
  const {key,primary,data}=input
  const result=await request('open',input)
  pdfInputs.set(key,{key,primary,file:file??new Blob([data])})
  return result
}
export function releaseSources(keys:string[]) {
  for (const key of keys) pdfInputs.delete(key)
  return request('release',{keys})
}

// Only send fonts used for typesetting to MuPDF. The font browser can
// display specimens without loading the whole collection into the worker.
const previews=new Map<string,Promise<Uint8Array<ArrayBuffer>>>()
const registered=new Map<string,Promise<void>>()
export function previewFace(id:string,custom?:Uint8Array<ArrayBuffer>) {
  if (!previews.has(id)) {
    previews.set(id,(async()=>{
      const bytes=custom ?? new Uint8Array(await new Response(
        new Blob([decode('font-'+id)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
      const font=await new FontFace(id,bytes).load()
      document.fonts.add(font)
      resetMetrics(id)
      document.getElementById('font-'+id)?.remove()
      return bytes
    })().catch(err=>{previews.delete(id);throw err}))
  }
  return previews.get(id)!
}
export function loadTypeface(id:string) {
  if (!registered.has(id)) registered.set(id,previewFace(id)
    .then(bytes=>request('fonts',{[id]:bytes})).catch(e=>{registered.delete(id);throw e}))
  return registered.get(id)!
}
export async function addTypeface(file:File) {
  const {data,info}=await inspectFont(file)
  await previewFace(info.id,data)
  await loadTypeface(info.id)
  localFonts.set(info.id,new File([data],file.name))
  library.set(info.id,info)
  return info
}
export const ready=Promise.all(['gothic','mincho','caslon'].map(loadTypeface)).then(()=>URL.revokeObjectURL(url))
export const sampleImage=(id:'mountain'|'forest')=>'data:image/jpeg;base64,'+embedded(id)

export function withoutImages(pages: Page[]) {
  return pages.map(p => ({...p, marks: p.marks.filter(m=>m.text)}))
}

export function download(bytes: Uint8Array<ArrayBuffer>, name: string,type='application/pdf') {
  const url = URL.createObjectURL(new Blob([bytes], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export async function readImage(file: File) {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type))
    throw Error('PNG、JPEG、WebP のいずれかを選んでください。')
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  const ratio = Math.min(1,3000/Math.max(image.width,image.height))
  canvas.width = Math.max(1, Math.round(image.width*ratio))
  canvas.height = Math.max(1, Math.round(image.height*ratio))
  canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height)
  image.close()
  const data = canvas.toDataURL(file.type === 'image/jpeg' ? file.type : 'image/png', .96)
  return { image:data, aspect:canvas.width/canvas.height, w:canvas.width, h:canvas.height }
}

export async function printDocument(pages: Page[]) {
  const sheets = await request('print',{pages})
  const container = document.createElement('section')
  container.className='print-pages'
  const style = document.createElement('style')
  const urls = sheets.map(sheet=>URL.createObjectURL(sheet))
  const cleanup = () => {
    container.remove()
    style.remove()
    urls.forEach(url=>URL.revokeObjectURL(url))
    window.removeEventListener('afterprint',cleanup)
  }
  try {
    const loading=pages.map((page,i)=>{
      const {w,h} = visibleSize(page)
      style.textContent += '@page sheet'+i+' { size: '+w+'pt '+h+'pt; margin: 0 }\n'
      const image = new Image()
      image.style.page = 'sheet'+i
      image.style.height = h+'pt'
      image.src=urls[i]
      container.append(image)
      return image.decode()
    })
    document.head.append(style)
    document.body.append(container)
    await Promise.all(loading)
    window.addEventListener('afterprint',cleanup)
    window.print()
  } catch {
    cleanup()
    throw Error('印刷画面を開けません。PDFを保存して印刷してください。')
  }
}
