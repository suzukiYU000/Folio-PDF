import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { parse, stringify } from 'flatted'
import type { PDFInput } from './backend'
import type { PageInfo } from './codexPlan'

export { useMcp } from './mcp'

export type Handle={id:string;name:string;mime:string}
export type Source={file:File;disk:Handle}

const windowHandle=getCurrentWindow()
const encoder=new TextEncoder()
const decoder=new TextDecoder()
function failure(reason:unknown):never {
  throw reason instanceof Error ? reason : new Error(String(reason))
}

export const title=(name:string)=>windowHandle.setTitle(name)
export const onOpen=(fn:()=>void)=>listen('folio-open',fn)
export const pending=()=>invoke<Handle[]>('take_documents')
export const choose=(insert:boolean)=>invoke<Handle[]>('pick_documents',{insert}).catch(failure)
export async function read(disk:Handle):Promise<Source>{
  const data=await invoke<ArrayBuffer>('read_document',{id:disk.id}).catch(failure)
  return {file:new File([data],disk.name,{type:disk.mime}),disk}
}
export async function save(bytes:Uint8Array<ArrayBuffer>,name:string,disk?:Handle,external?:AbortSignal) {
  if (external?.aborted) return null
  const ticket=await invoke<string|null>('prepare_save',{name,id:disk?.id??null,newOnly:!!external}).catch(failure)
  if (!ticket || external?.aborted) return null
  return invoke<Handle>('write_document',bytes,{headers:{'x-folio-ticket':ticket}}).catch(failure)
}
export async function propose(task:string,pages:PageInfo[],signal:AbortSignal) {
  signal.throwIfAborted()
  const id=crypto.randomUUID()
  const cancel=()=>void invoke('cancel_proposal',{id}).catch(()=>{})
  signal.addEventListener('abort',cancel,{once:true})
  try {return await invoke<unknown>('propose',{id,task,pages}).catch(failure)}
  finally {signal.removeEventListener('abort',cancel)}
}

let closing=false
export const onClose=(check:()=>Promise<boolean>)=>windowHandle.onCloseRequested(async event=>{
  if (closing) {event.preventDefault();return}
  closing=true
  try {
    if (!await check() && !await invoke<boolean>('confirm_exit')) event.preventDefault()
  } catch {event.preventDefault()}
  finally {closing=false}
})

// A book shares most pages with its undo stack. Preserve object identity (and
// the saved/current equality test), keeping PDF and font bytes outside JSON.
function encode(key:string,value:unknown):Blob {
  if (key.startsWith('font:')) {
    const file=value as File
    return new Blob([JSON.stringify(file.name),'\n',file])
  }
  if (key.startsWith('pdf:')) {
    const input=value as PDFInput
    return new Blob([input.primary?'1':'0',input.file])
  }
  return new Blob([stringify(value)])
}
function decode(key:string,data:Uint8Array<ArrayBuffer>) {
  if (key.startsWith('font:')) {
    const split=data.indexOf(10)
    return new File([data.subarray(split+1)],JSON.parse(decoder.decode(data.subarray(0,split))))
  }
  if (key.startsWith('pdf:')) {
    return {key:key.slice(4),primary:data[0]===49,file:new Blob([data.subarray(1)])}
  }
  return parse(decoder.decode(data))
}
export async function readSession(){
  const keys=await invoke<string[]>('session_keys')
  const records=new Map<string,unknown>()
  for(const key of keys) {
    const data=await invoke<ArrayBuffer>('session_read',{key})
    records.set(key,decode(key,new Uint8Array(data)))
  }
  return records
}

let tail:Promise<void>=Promise.resolve()
export function writeSession(changed:Set<string>,records:Map<string,unknown>,view:unknown){
  const write=async()=>{
    const entries:[string,number|null][]=[]
    const blobs:Blob[]=[]
    for (const key of [...changed,'window']) {
      if (key==='clear') continue
      if (key!=='window' && !records.has(key)) {entries.push([key,null]);continue}
      const bytes=encode(key,key==='window'?view:records.get(key))
      entries.push([key,bytes.size])
      blobs.push(bytes)
    }
    const header=encoder.encode(JSON.stringify({clear:changed.has('clear'),entries}))
    const prefix=new ArrayBuffer(4)
    new DataView(prefix).setUint32(0,header.length)
    const data=await new Blob([prefix,header,...blobs]).arrayBuffer()
    await invoke('session_write',data)
  }
  tail=tail.then(write,write)
  return tail
}
export async function drained(){
  for (;;) {
    const last=tail
    try {await last} catch {return false}
    if (tail===last) return true
  }
}
