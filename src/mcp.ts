// Only the desktop build imports this file. A grant belongs to one live tab,
// never to a file name, a restored workspace, or the next tab in the window.
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { inspectPages, previewPlan } from './codex'
import type { Context } from './codex'
import { pageLimit, validatePlan } from './codexPlan'
import { uid } from './model'
import { library } from './faces'
import type { useDocument } from './useDocument'

type App=ReturnType<typeof useDocument>
type Live={app:App;index:number;blocked:boolean}
type Call={id:string;grant:string;name:string;args:Record<string,unknown>}
type Grant={
  key:string;tab:string;revision:string;inspections:Map<string,Context>;edits:Set<string>
  pending?:{id:string;abort:AbortController}
}
const stale='文書が変わったか接続が切れました。対象のタブを確認して folio_inspect をやり直してください。'
const busy='Folio で操作中です。入力やダイアログを閉じてから再試行してください。'
const invalid='操作の引数を確認してください。'
const fonts=Array.from(library.values()).filter(f=>f.group!=='追加').map(({id,family,tag})=>({id,family,tag}))

function status({app,index}:Live,session:Grant) {
  const recent=app.book.current.log.filter(e=>session.edits.has(e.id)).slice(-80)
  return {connected:true,page:index+1,pageCount:app.pages.length,revision:session.revision,
    unsaved:app.dirty,tracking:app.tracking,changes:recent.map(e=>({
      changeId:e.id,title:e.title,page:app.pages.findIndex(page=>page.id===e.page)+1,
      undone:!!e.undone,canUndo:!e.undone && app.stepsBack(e.id)>0
    }))}
}

async function execute(call:Call,session:Grant,get:()=>Live,signal:AbortSignal) {
  const {app,index}=get()
  const {name,args}=call
  const revision=session.revision
  function check(){
    signal.throwIfAborted()
    const live=get()
    if (session.key!==call.grant || session.tab!==live.app.active?.id || live.app.redacted ||
        revision!==session.revision || app.book.current!==live.app.book.current) throw Error(stale)
    if (live.blocked || document.querySelector('dialog[open], .paper:active') ||
        document.activeElement?.matches('input,textarea,[contenteditable="true"]')) throw Error(busy)
  }
  if (name==='folio_status') return status(get(),session)
  check()
  if (name==='folio_inspect') {
    const pages=args.pages===undefined?[index+1]:args.pages
    if (!Array.isArray(pages) || !pages.length || pages.length>pageLimit ||
        new Set(pages).size!==pages.length ||
        !pages.every(p=>Number.isInteger(p) && p>0 && p<=app.pages.length)) throw Error('ページ番号を確認してください。')
    const ctx=await inspectPages(app.pages,pages.map(p=>p-1),signal)
    check()
    const inspection=uid()
    // Keep four recent reads of the same revision.
    if(session.inspections.size>=4) session.inspections.delete(session.inspections.keys().next().value!)
    session.inspections.set(inspection,ctx)
    return {inspection,revision,pageCount:app.pages.length,pages:ctx.pages,excluded:ctx.hidden,fonts}
  }
  if (name==='folio_save_as') {
    if (args.revision!==revision) throw Error(stale)
    if (args.format!==undefined && args.format!=='pdf' && args.format!=='folio') throw Error(invalid)
    const saved=args.format==='folio'?await app.projectSave(undefined,signal):await app.save(undefined,false,undefined,true,signal)
    if(!saved) throw Error('保存はキャンセルされたか完了していません。Folio の画面を確認してください。')
    return {saved:true,format:args.format??'pdf'}
  }
  if (!app.tracking) throw Error('Folio の「履歴」で変更の記録をオンにしてください。')
  if (name==='folio_edit') {
    const ctx=typeof args.inspection==='string'?session.inspections.get(args.inspection):undefined
    if (!ctx || ctx.original!==app.pages) throw Error(stale)
    if (args.dryRun!==undefined && typeof args.dryRun!=='boolean') throw Error(invalid)
    const plan=validatePlan({summary:'',steps:args.steps},ctx.pages)
    const transitions=await previewPlan(ctx,plan,signal)
    check()
    if (!get().app.tracking) throw Error(stale)
    if(args.dryRun) return {applied:false,revision,preview:transitions.map(c=>({page:c.index+1,title:c.edit.title}))}
    flushSync(()=>get().app.applyCodex(ctx.original,transitions))
    if (get().app.pages!==transitions.at(-1)!.pages) throw Error(stale)
    for (const t of transitions) session.edits.add(t.edit.id)
    return {applied:true,revision:session.revision,changes:transitions.map(c=>({
      changeId:c.edit.id,title:c.edit.title,page:c.index+1
    }))}
  }
  if (name==='folio_undo') {
    if (args.revision!==revision) throw Error(stale)
    const id=args.changeId
    if(typeof id!=='string' || !session.edits.has(id) || !app.records.some(e=>e.id===id))
      throw Error('今回の接続で行った、未取消の変更を指定してください。')
    const apply=await app.prepareSelective(id)
    check()
    if (!get().app.tracking) throw Error(stale)
    flushSync(apply)
    if (!get().app.entries.some(e=>e.id===id && e.undone)) throw Error(stale)
    return {undone:true,revision:session.revision,changeId:id}
  }
  throw Error(invalid)
}

export function useMcp(app:App,index:number,blocked:boolean,notify:(s:string)=>void) {
  const live=useRef({app,index,blocked})
  const grant=useRef<Grant|undefined>(undefined)
  const [connected,setConnected]=useState(false)
  function disconnect(){
    grant.current?.pending?.abort.abort()
    grant.current=undefined
    setConnected(false)
    void invoke('mcp_access',{grant:null}).catch(app.error)
  }
  useLayoutEffect(()=>{
    const previous=live.current.app
    live.current={app,index,blocked}
    const session=grant.current
    if (!session) return
    if (session.tab!==app.active?.id || app.redacted) {
      disconnect()
      notify('Codex との接続を解除しました')
    } else if (previous.book.current!==app.book.current) {
      session.inspections.clear()
      session.revision=uid()
    }
  })
  useEffect(()=>{
    const cancels=listen<string>('folio-mcp-cancel',({payload})=>{
      const job=grant.current?.pending
      if(job?.id===payload) job.abort.abort()
    })
    const requests=listen<Call>('folio-mcp',async({payload:call})=>{
      const session=grant.current
      const reply=(ok:boolean,data:unknown)=>invoke('mcp_reply',{id:call.id,ok,data}).catch(()=>{})
      if(!session || session.key!==call.grant || live.current.app.redacted ||
          live.current.app.active?.id!==session.tab) return reply(false,{error:stale})
      if(session.pending) return reply(false,{error:busy})
      // Release the slot before the client can send another call after a reply.
      const abort=new AbortController()
      session.pending={id:call.id,abort}
      try {
        const data=await execute(call,session,()=>live.current,abort.signal)
        if (!abort.signal.aborted && grant.current===session) void reply(true,data)
      } catch (e) {
        const reason=e instanceof Error && /[ぁ-龠]/.test(e.message)?e.message:invalid
        if(!abort.signal.aborted) void reply(false,{error:reason.slice(0,300)})
      } finally {session.pending=undefined}
    })
    return ()=>{void requests.then(remove=>remove());void cancels.then(remove=>remove())}
  },[])

  function toggle(){
    if (grant.current) {disconnect();notify('Codex との接続を解除しました');return}
    if (!app.active || app.redacted) return
    const session:Grant={key:uid(),tab:app.active.id,revision:uid(),inspections:new Map(),edits:new Set()}
    grant.current=session
    setConnected(true)
    void invoke('mcp_access',{grant:session.key}).then(()=>{
      if (grant.current===session) notify('このタブを Codex に接続しました')
    }).catch(e=>{
      if(grant.current===session) {grant.current=undefined;setConnected(false);app.error(e)}
    })
  }
  return {connected,toggle}
}
