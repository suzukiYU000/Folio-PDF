import { native } from './native'
import type { Handle } from './desktop'
import type { Transition } from './codex'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { demo, download, openSource, printDocument, ready, releaseSources, request } from './backend'
import { hasRedactions, uid, visibleSize } from './model'
import { library } from './faces'
import { magazine, typeSpecimen } from './magazine'
import { blankPage, compose, overflowPage } from './layout'
import { openProject, readProject } from './project'
import type { Project } from './project'
import type { Mark, Page } from './model'

import { selectiveChange } from './selectiveUndo'
import { useSession } from './session'
import type { Workspace } from './session'
import { dirtyBook, historyRecords, initialView, makeBook, newTab, projectBytes, recentLimit, references, snapshot } from './tabs'
import type { Book, Revision, Tab, TabView } from './tabs'
import type { Description, Edit } from './changes'

export type AcrobatSave = { includeHistory:boolean; share?:boolean }
const empty=makeBook('',[])
const makePage = (source='', index=0, w=595, h=842):Page =>
  ({ id:uid(), source, index, w, h, turn:0, cuts:[], marks:[] })

export type Load = {
  file?:File; disk?:Handle; blank?:boolean; after?:number; layout?:Page[]; magazine?:boolean; specimens?:boolean
  project?:Project; view?:TabView; tracking?:boolean
}

export function useDocument(jump:(index:number)=>void, notify:(s:string)=>void,
  capture:()=>TabView, display:(view:TabView)=>void) {
  const [tabs,setTabs]=useState<Tab[]>([])
  const [activeId,setActiveId]=useState('')
  const [closed,setClosed]=useState<Tab[]>([])
  const active=tabs.find(t=>t.id===activeId)
  const book=active?.book??empty
  const tracking=book.tracking
  const [editor,setEditor] = useState('')
  const author=editor.trim() || 'Folio'
  const [busy,setBusy] = useState('PDFを開いています…')
  const [problem,setProblem] = useState('')
  const [pendingId,setPendingId]=useState('')
  const pending=tabs.find(t=>t.id===pendingId)
  const [waiting,setWaiting]=useState<Load[]>([])
  const pages=book.current.pages, dirty=dirtyBook(book)
  const redacted=useMemo(()=>hasRedactions(pages),[pages])
  const anyDirty=tabs.some(t=>dirtyBook(t.book))
  const entries=useMemo(()=>historyRecords(book.current,true),[book.current])
  const records=useMemo(()=>entries.filter(e=>!e.undone),[entries])
  const sources=useRef(new Set<string>())
  // Only live tabs may retain native write handles. Never restore old disk
  // authority from a project file or a previous process.
  const targets=useRef(new Map<string,Handle>())
  useEffect(()=>{
    const live=new Set([...tabs,...closed].map(t=>t.id))
    for (const id of targets.current.keys()) if (!live.has(id)) targets.current.delete(id)
  },[tabs,closed])
  const error = useCallback((e:unknown) => {
    const reason = e instanceof Error ? e.message : String(e)
    setProblem(/[ぁ-んァ-ヶ一-龠]/.test(reason) ? reason : 'PDFを処理できませんでした。ファイルの形式や内容を確認してください。')
  },[])

  useEffect(()=>{
    const live=references([...tabs,...closed],'sources')
    const keys=[...sources.current].filter(key=>!live.has(key))
    sources.current=live
    if (keys.length) void releaseSources(keys).catch(error)
  },[tabs,closed,error])

  function setBook(update:Book|((prev:Book)=>Book)) {
    setTabs(prev=>prev.map(t=>t.id===activeId ?
      {...t,book:typeof update==='function'?update(t.book):update} : t))
  }
  function setTracking(tracking:boolean) { setBook(prev=>({...prev,tracking})) }
  function addVersion(name:string,focus:number) {
    const item={name:name.trim(),id:uid(),time:Date.now(),snap:{...book.current,focus}}
    setBook(prev=>({...prev,versions:[item,...prev.versions??[]]}))
    return item.id
  }
  function editVersion(id:string,name?:string) {
    setBook(prev=>({...prev,versions:(prev.versions??[]).flatMap(v=>v.id!==id?[v]:name?[{...v,name}]:[])}))
  }
  function restoreVersion(v:Revision) {
    const current={...v.snap,step:undefined}
    setBook(prev=>({...prev,current,future:[],past:[...prev.past.slice(-79),prev.current]}))
    jump(current.focus)
    notify('「'+v.name+'」に戻しました。元に戻す操作もできます。')
  }
  async function exportVersion(v:Revision) {
    try {
      setBusy('版を保存しています…')
      const bytes=await projectBytes({...book,current:v.snap})
      const name=book.name+'_'+v.name.replace(/[\\/:*?"<>|]/g,'_')+'.folio'
      if (native) await native.save(bytes,name)
      else download(bytes,name,'application/octet-stream')
    } catch(e) {error(e)}
    finally {setBusy('')}
  }
  function markSaved() { setBook(prev=>({...prev,saved:book.current})) }

  function activate(target:Tab,added:Tab[]=[]) {
    if (target.id===activeId) return
    const view=capture()
    setTabs(prev=>[...prev.map(t=>t.id===activeId?{...t,view}:t),...added])
    setActiveId(target.id)
    display(target.view)
  }
  function reopen(tab:Tab) {
    setClosed(items=>items.filter(t=>t.id!==tab.id))
    activate(tab,[tab])
  }
  function closeTab(tab:Tab,decision?:'discard'|'save') {
    if (dirtyBook(tab.book) && !decision) { setPendingId(tab.id);return }
    setPendingId('')
    const current=activeId===tab.id
    const closing={...tab,view:current?capture():tab.view}
    if (decision==='save') closing.book={...tab.book,saved:tab.book.current}
    if (decision==='discard') {
      // Nothing from the discarded branch can reappear through redo.
      closing.book={...tab.book,current:tab.book.saved,past:[],future:[]}
      closing.view={...closing.view,position:{mode:closing.view.position.mode,
        index:Math.min(closing.view.position.index,tab.book.saved.pages.length-1)}}
    }
    setClosed(items=>[closing,...items].slice(0,recentLimit))
    setTabs(prev=>prev.filter(t=>t.id!==tab.id))
    if (current) {
      const i=tabs.indexOf(tab)
      const next=tabs[i+1]??tabs[i-1]
      setActiveId(next?.id??'')
      display(next?.view??initialView())
    }
  }

  function change(next:Page[],focus:number,description:Description,go=false,page=next[focus].id,conversion?:Mark) {
    const edit:Edit | undefined = tracking ?
      { ...description, id:uid(), page, author, time:Date.now() } : undefined
    setBook(prev=>({
      ...prev,
      current:snapshot(compose(next),focus,edit?[...prev.current.log,edit]:prev.current.log,edit?.id,conversion),
      past:[...prev.past.slice(-79),{...prev.current,focus}], future:[],
    }))
    if (go) jump(focus)
  }

  function applyCodex(original:Page[],changes:Transition[]) {
    if (!changes.length || original!==pages || redacted) {
      setProblem('依頼中に文書が変わりました。現在の内容で依頼し直してください。')
      return
    }
    const focus=changes[0].index
    setBook(prev=>{
      if (prev.current.pages!==original) return prev
      let current=prev.current
      const past=prev.past.slice()
      for (const {pages,edit,index} of changes) {
        past.push({...current,focus:index})
        current=snapshot(pages,index,prev.tracking?[...current.log,edit]:current.log,prev.tracking?edit.id:undefined)
      }
      return {...prev,past:past.slice(-80),current,future:[]}
    })
    jump(focus)
    notify('Codex の変更を '+changes.length+' 件反映しました')
  }

  // An entry refers to the transition *into* a snapshot. Restoring its
  // predecessor also moves all dependent edits onto the ordinary redo stack.
  function stepsBack(id:string) {
    const timeline=[...book.past,book.current]
    const i=timeline.findIndex(s=>s.step===id)
    return i>0 ? timeline.length-i : 0
  }
  function restore(id:string) {
    const count=stepsBack(id)
    if (!count) return
    const timeline=[...book.past,book.current]
    const dest=timeline[timeline.length-count-1]
    setBook({...book,current:dest,past:timeline.slice(0,-count-1),
      future:[...book.future,...timeline.slice(-count).reverse()]})
    jump(Math.min(dest.focus,dest.pages.length-1))
    notify(count+' 件の操作を取り消しました')
  }
  async function prepareSelective(id:string) {
    const {pages,focus,log,check}=selectiveChange(book,id)
    if (check) {
      const bad=await request('missingGlyph',{face:check.face,text:check.text!})
      if (bad) throw Error('「'+bad+'」は現在の書体で表示できません。')
    }
    return ()=>{
      setBook(prev=>prev.current===book.current ? {...prev,current:snapshot(pages,focus,log),
        past:[...prev.past.slice(-79),{...prev.current,focus}],future:[]} : prev)
      jump(focus)
      notify(log.find(e=>e.id===id)?.undone?'選んだ変更だけを取り消しました':'選んだ変更を再適用しました')
    }
  }
  async function selective(id:string) {
    try {
      setBusy('復元する変更を確認しています…')
      const apply=await prepareSelective(id)
      apply()
    } catch (e) {
      const reason=e instanceof Error?e.message:'変更の内容を確認できません。'
      setProblem(reason+' 他の編集を保つため、文書は変更していません。関連する後の変更を先に取り消してください。')
    } finally {setBusy('')}
  }
  function history(redo=false) {
    const dest = (redo ? book.future : book.past).at(-1)
    if (!dest) return
    setBook({...book,current:dest,
      past:redo ? [...book.past,book.current] : book.past.slice(0,-1),
      future:redo ? book.future.slice(0,-1) : [...book.future,book.current]})
    jump(Math.min(dest.focus,dest.pages.length-1))
  }

  async function load(config:Load) {
    const {blank,after,disk}=config
    const file=config.file??(disk && native?(await native.read(disk)).file:undefined)
    const primary=after===undefined
    if (!primary && book.forms) throw Error('フォームがある文書にはページを挿入できません。')
    let incoming: Page[], forms=false
    const projectFile=file && /\.folio$/i.test(file.name)
    if (projectFile) {
      if (!primary) throw Error('編集用ファイルは「開く」から単独で開いてください。')
      const project=config.project??await readProject(file)
      if (project.faces.some(id=>!library.has(id))) {
        setWaiting(prev=>[...prev,{...config,project,file}])
        return
      }
      const opened=await openProject(project)
      incoming=compose(opened.pages)
      forms=opened.forms
    } else if (config.magazine || config.layout || config.specimens) {
      if (config.specimens) setBusy('24書体の見本帳を開いています…')
      incoming=compose(config.layout??await (config.specimens?typeSpecimen():magazine()))
    } else if (blank) {
      const prev=after===undefined?undefined:pages[after]
      incoming=[prev?.grid?blankPage(visibleSize(prev),prev.grid):makePage()]
    } else {
      const key=uid()
      const data = file ? new Uint8Array(await file.arrayBuffer()) : demo()
      if (!data.length || !new TextDecoder().decode(data.subarray(0,1024)).includes('%PDF-'))
        throw Error('PDFファイルを選んでください。')
      const info = await openSource({key,data,primary})
      incoming = info.sizes.map(({w,h},i)=>({...makePage(key,i,w,h),previous:info.previous[i],highlights:info.highlights[i],sourceStrikes:info.strikes[i]}))
      forms=info.forms
    }
    if (after!==undefined) {
      const result=pages.slice()
      result.splice(after+1,0,...incoming)
      change(result,after+1,{title:blank?'白紙を挿入':'PDFを挿入',
        detail:(after+1)+' ページの後に '+incoming.length+' ページを追加'},true)
      notify(incoming.length+' ページを挿入しました')
      return
    }
    const name=file ? file.name.replace(/\.(pdf|folio)$/i,'') : config.specimens?'Folio 書体見本帳':config.magazine?'山と水のあいだ':config.layout?'無題のレイアウト':blank ? '無題の文書' : '上高地 旅のしおり'
    const studio=config.magazine || config.layout || config.specimens ||
      projectFile && incoming.some(p=>p.grid || p.marks.some(m=>m.frame))
    const view=config.view??initialView(!!studio)
    const tab=newTab(makeBook(name,incoming,forms,config.tracking),view)
    if (disk) targets.current.set(tab.id,disk)
    return tab
  }

  async function open(input:Load|Load[]) {
    const items=Array.isArray(input)?input:[input]
    const added:Tab[]=[],failures:string[]=[]
    setBusy('PDFを開いています…')
    try {
      await ready
      for (const [i,config] of items.entries()) {
        if (items.length>1) setBusy('ファイルを開いています… '+(i+1)+' / '+items.length)
        try {
          const tab=await load(config)
          if (tab) added.push(tab)
        } catch (e) {
          const message=e instanceof Error && /[ぁ-んァ-ヶ一-龠]/.test(e.message)?e.message:'ファイルを読み込めません。'
          failures.push((items.length>1?config.file?.name+'　':'')+message)
        }
      }
      const next=added.at(-1)
      if (next) {
        activate(next,added)
        if (added.length>1) notify(added.length+' 件の文書を新しいタブで開きました')
        else if (next.book.current.pages.some(p=>p.previous?.length)) notify('変更履歴を読み込みました。履歴を残す場合は「Acrobat用に保存」を選んでください。')
        else if (next.book.forms) notify('フォームのあるPDFです。ページ構成の変更はできません。')
      }
      if (failures.length) setProblem(failures.join('\n'))
    } catch(e) { error(e) }
    finally { setBusy('') }
  }
  function finishMissing(retry=false) {
    setWaiting(prev=>prev.slice(1))
    if (retry) void open(waiting[0])
  }
  async function initialize(previous?:Workspace) {
    if (!previous) {
      const launch=native?await native.pending():[]
      return open(launch.length?launch.map(disk=>({disk})):{})
    }
    const target=previous.tabs.find(t=>t.id===previous.activeId)??previous.tabs[0]
    setTabs(previous.tabs.map(t=>t.book.base?t:{...t,book:{...t.book,base:t.book.past[0]??t.book.saved}}))
    setActiveId(target?.id??'')
    setEditor(previous.editor)
    display(target?.view??initialView())
    setBusy('')
  }
  const session=useSession({tabs,activeId,editor},capture,initialize)
  useEffect(()=>{
    document.title=(dirty?'• ':'')+(book.name?book.name+'.pdf — ':'')+'Folio PDF'
    if (native) {void native.title(document.title);return}
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault(); event.returnValue=true}
    if (anyDirty) window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[book.name,dirty,anyDirty])

  async function projectSave(closing?:Tab,external?:AbortSignal) {
    const target=closing??active
    if (busy || !target) return false
    setBusy('編集用ファイルを作成しています…')
    try {
      const bytes=await projectBytes(target.book)
      const name=target.book.name+'.folio'
      if (native) {
        if (!await native.save(bytes,name,undefined,external)) return false
      } else download(bytes,name,'application/octet-stream')
      if (closing) closeTab(closing,'save')
      else markSaved()
      notify(native?'編集用ファイルを保存しました':'編集用ファイルのダウンロードを開始しました')
      return true
    } catch(e) {error(e);return false}
    finally {setBusy('')}
  }
  async function save(indexes?:number[],print=false,acrobat?:AcrobatSave,saveAs=false,external?:AbortSignal) {
    if (busy || !pages.length) return
    if (book.forms && indexes) { setProblem('フォームがある文書ではページを抽出できません。'); return }
    const over=overflowPage(indexes?indexes.map(i=>pages[i]):pages)
    if (over>=0) {
      const i=indexes?indexes[over]:over
      setProblem((i+1)+' ページの枠に収まらない原稿があります。レイアウトで枠を広げるか、次ページに連結してください。編集用ファイルには原稿全体を保存できます。')
      return
    }
    setBusy(redacted?'黒塗りを適用して各ページを画像化しています…':print?'印刷用のPDFを準備しています…':'PDFを作成しています…')
    try {
      if (print) {
        await printDocument(pages)
      } else {
        // A .folio keeps its review log outside of the PDF background.
        const archived=new Set(pages.filter(p=>p.archived).map(p=>p.id))
        const review=redacted?undefined:acrobat && {includeHistory:acrobat.includeHistory,
          edits:acrobat.includeHistory?records.filter(e=>!e.imported || archived.has(e.page)):[]}
        const bytes = await request('export',{ pages:indexes?indexes.map(i=>pages[i]):pages,review,flatten:redacted })
        const suffix=redacted?(indexes?'_抽出_黒塗り':'_黒塗り'):indexes?'_抽出':acrobat?(acrobat.includeHistory?'_履歴付き':'_Acrobat'):''
        const name=book.name+suffix+'.pdf'
        if (acrobat?.share) {
          try { await navigator.share({files:[new File([bytes],name,{type:'application/pdf'})]}) }
          catch(e) {
            if (e instanceof DOMException && e.name==='AbortError') return
            throw Error('アプリを選択できません。PDFをダウンロードしてAcrobatで開いてください。')
          }
          return
        }
        if (native && active) {
          const regular=!suffix
          const target=targets.current.get(active.id)
          const same=regular && !saveAs && target?.name.replace(/\.pdf$/i,'.pdf')===name
          const file=await native.save(bytes,name,same?target:undefined,external)
          if (!file) return
          if (regular) {
            targets.current.set(active.id,file)
            setBook(prev=>({...prev,saved:book.current,name:file.name.replace(/\.pdf$/i,'')}))
          } else if (!indexes) markSaved()
          notify('「'+file.name+'」を保存しました')
          return true
        }
        download(bytes,name)
        if (!indexes) markSaved()
        notify(redacted?'黒塗りを適用した画像PDFのダウンロードを開始しました':acrobat?.includeHistory ? '変更履歴付きPDFのダウンロードを開始しました'
          : !acrobat && pages.some(p=>p.marks.some(m=>m.frame)) ? 'PDFを作成しました。枠を残すには「編集用に保存」も行ってください。'
          : records.length ? 'Folioの変更履歴を除いたPDFのダウンロードを開始しました'
          : 'PDFのダウンロードを開始しました')
      }
    } catch(e) {error(e)}
    finally {setBusy('')}
  }

  return {anyDirty,addVersion,editVersion,restoreVersion,exportVersion,session,redacted,tabs,active,activate,closed,reopen,clearClosed:()=>setClosed([]),closeTab,pending,cancelClose:()=>setPendingId(''),
    missing:waiting[0],finishMissing,projectSave,tracking,setTracking,editor,setEditor,author,records,entries,stepsBack,restore,selective,prepareSelective,
    book,dirty,pages,busy,open,save,history,change,applyCodex,error,problem,setProblem,
    rename:(name:string)=>setBook(prev=>({...prev,name}))}
}
