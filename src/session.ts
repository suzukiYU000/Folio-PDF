import { native } from './native'
import { useEffect, useRef, useState } from 'react'
import { addTypeface, loadTypeface, localFonts, openSource, pdfInputs, ready, releaseSources } from './backend'
import type { PDFInput } from './backend'
import { references } from './tabs'
import type { Book, Tab, TabView } from './tabs'

export type Workspace={tabs:Tab[];activeId:string;editor:string}
type WindowState={tabs:{id:string;view:TabView}[];activeId:string;editor:string}
type State='starting'|'off'|'saving'|'saved'|'unavailable'|'failed'

function indexOf(work:Workspace|null) {
  const tabs=work?.tabs??[]
  const view:WindowState|null=work && {...work,tabs:tabs.map(({id,view})=>({id,view}))}
  const records=new Map<string,Book|PDFInput|File>()
  for (const tab of tabs) records.set('book:'+tab.id,tab.book)
  for (const id of references(tabs,'sources')) {
    const pdf=pdfInputs.get(id)
    if (!pdf) throw Error()
    records.set('pdf:'+id,pdf)
  }
  for (const id of references(tabs,'faces')) if (id.startsWith('local')) {
    const file=localFonts.get(id)
    if (!file) throw Error()
    records.set('font:'+id,file)
  }
  return {view,layout:JSON.stringify(view),records}
}

function connect() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    // Independent of the manual copies. Different copies of Folio.html on
    // the same machine must not automatically open each other's documents.
    const open=indexedDB.open('Folio.AutoTabs:'+location.pathname,1)
    open.onupgradeneeded=()=>open.result.createObjectStore('session')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      open.result.onversionchange=()=>open.result.close()
      resolve(open.result)
    }
  })
}

async function readAll(db:IDBDatabase) {
  return new Promise<Map<IDBValidKey,unknown>>((resolve,reject)=>{
    const tx=db.transaction('session')
    const store=tx.objectStore('session')
    const keys=store.getAllKeys(),values=store.getAll()
    tx.onabort=()=>reject(tx.error)
    tx.oncomplete=()=>resolve(new Map(keys.result.map((key,i)=>[key,values.result[i]])))
  })
}

class Recovery {
  private last?:ReturnType<typeof indexOf>
  private pending=new Map<string,Promise<void>>()
  constructor(private db?:IDBDatabase) {}

  async read() {
    const records=native?await native.readSession():await readAll(this.db!)
    const layout=records.get('window') as WindowState|null|undefined
    if (layout===undefined) return {} // first launch
    if (!layout) {
      this.last=indexOf(null)
      return {off:true}
    }
    await ready
    const tabs=layout.tabs.map(({id,view})=>({id,view,book:records.get('book:'+id) as Book}))
    const work={...layout,tabs}
    // One failed input must not prevent the other documents from opening.
    const loaded=new Set<string>(),failed=new Set<string>()
    for (const face of references(tabs,'faces')) {
      try {
        if (face.startsWith('local')) {
          const info=await addTypeface(records.get('font:'+face) as File)
          if (info.id!==face) throw Error()
        } else await loadTypeface(face)
      } catch {failed.add(face)}
    }
    for (const key of references(tabs,'sources')) {
      try {
        const {primary,file}=records.get('pdf:'+key) as PDFInput
        await openSource({key,primary,data:new Uint8Array(await file.arrayBuffer())},file)
        loaded.add(key)
      } catch {failed.add(key)}
    }
    if (failed.size) {
      work.tabs=tabs.filter(tab=>(['sources','faces'] as const).every(field=>{
        const keys=references([tab],field)
        return ![...keys].some(id=>failed.has(id))
      }))
      const live=references(work.tabs,'sources')
      await releaseSources([...loaded].filter(id=>!live.has(id)))
      return {work,partial:true}
    }
    this.last=indexOf(work)
    return {work}
  }

  // Structured clone preserves shared page arrays (including the saved/dirty
  // distinction). Write only changed books. Panning never rewrites PDF bytes.
  write(work:Workspace|null,force=false) {
    const prev=force?undefined:this.last
    const next=indexOf(work)
    const changed=new Set<string>()
    for (const [key,value] of next.records) if (prev?.records.get(key)!==value) changed.add(key)
    if (prev) for (const key of prev.records.keys()) if (!next.records.has(key)) changed.add(key)
    if (prev && prev.layout===next.layout && !changed.size) return
    // A previous write might still fail (e.g. quota). Include all of its
    // outstanding changes so the next commit is self-contained.
    for (const key of this.pending.keys()) changed.add(key)
    if (!prev || !work) changed.add('clear')
    if (changed.has('clear')) for (const key of next.records.keys()) changed.add(key)
    const commit=()=>{
      if (native) return native.writeSession(changed,next.records,next.view)
      const tx=this.db!.transaction('session','readwrite')
      const store=tx.objectStore('session')
      try {
        if (changed.has('clear')) store.clear()
        for (const key of changed) {
          if (key==='clear') continue
          if (next.records.has(key)) store.put(next.records.get(key),key)
          else store.delete(key)
        }
        store.put(next.view,'window')
        tx.commit()
      } catch(e) { tx.abort();throw e }
      return new Promise<void>((resolve,reject)=>{
        tx.oncomplete=()=>resolve()
        tx.onabort=()=>reject(tx.error)
      })
    }
    const pending=commit()
    this.last=next
    for (const key of changed) this.pending.set(key,pending)
    return pending.catch(error=>{
      if (this.last===next) this.last=undefined
      throw error
    }).finally(()=>{
      for (const key of changed) if (this.pending.get(key)===pending) this.pending.delete(key)
    })
  }
}

export function useSession(work:Workspace,capture:()=>TabView,initialize:(previous?:Workspace)=>Promise<void>) {
  const [state,setState]=useState<State>('starting')
  const [warning,setWarning]=useState('')
  const store=useRef<Recovery|undefined>(undefined)
  const sequence=useRef(0)
  const flush=useRef(()=>{})
  const timer=useRef(0)
  const enabled=state!=='off' && state!=='unavailable'
  const started=useRef(false)
  function fail(message:string) {
    setWarning(message)
    setState(store.current?'failed':'unavailable')
  }
  useEffect(()=>{
    if (started.current) return
    started.current=true
    async function boot() {
      try {
        store.current=new Recovery(native?undefined:await connect())
        const {work,off,partial}=await store.current.read()
        await initialize(work)
        if (partial) fail('復元できない文書があります。再保存すると、開けたタブだけが次回の復元対象になります。')
        else setState(off?'off':'saved')
      } catch {
        await initialize()
        fail(store.current?'前回のタブを読み込めません。再保存すると、今のタブで復元データを置き換えます。':
          'ブラウザの保存領域を利用できません。文書はファイルに保存してください。')
      }
    }
    void boot()
    const save=()=>flush.current()
    const visibility=()=>{if (document.hidden) save()}
    window.addEventListener('pagehide',save)
    document.addEventListener('visibilitychange',visibility)
    return ()=>{
      clearTimeout(timer.current)
      window.removeEventListener('pagehide',save)
      document.removeEventListener('visibilitychange',visibility)
    }
  },[])

  function save(on:boolean,force=false) {
    if (!store.current) return
    const snapshot=on?{...work,tabs:work.tabs.map(t=>t.id===work.activeId?{...t,view:capture()}:t)}:null
    const failed=()=>fail('タブを保存できませんでした。保存先の空き容量を確認し、文書をファイルにも保存してください。')
    try {
      const pending=store.current.write(snapshot,force)
      if (!pending) return
      const id=++sequence.current
      setWarning('')
      setState(on?'saving':'off')
      pending.then(()=>{if (sequence.current===id) setState(on?'saved':'off')},
        ()=>{if (sequence.current===id) failed()})
    } catch {sequence.current++;failed()}
  }
  function persist() {
    flush.current=()=>{if (state==='saved'||state==='saving') save(true)}
    flush.current()
  }
  function scrolled() {
    if (timer.current) return
    timer.current=window.setTimeout(()=>{timer.current=0;flush.current()},120)
  }
  async function finish() {
    flush.current()
    const complete=await native?.drained()
    return !!complete && state!=='failed' && state!=='starting' && enabled
  }
  return {state,enabled,warning,persist,finish,scrolled,toggle:()=>save(!enabled,true),retry:()=>save(true,true)}
}
