import { native } from './native'
import { LocalEdit } from './LocalEdit'
import { Versions } from './Versions'
import { arrange, frames, matches, union } from './arrange'
import type { Member, Axis } from './arrange'
import { GroupBar } from './GroupBar'
import type { Point } from 'mupdf'
import { atPosition, imageAt, imageMoves } from './imageGeometry'
import { CropDialog } from './CropDialog'
import { ImagePosition } from './ImagePosition'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BookOpen, Sparkles, GitCompare, Columns2, PackageOpen, Check, ChevronDown, Download, FileOutput, FilePlus2, Files, CaseSensitive,
  FolderOpen, History, CircleHelp, MessagesSquare, FileCheck2, LoaderCircle, Pencil, Printer, Search, Upload, Save, SaveAll
} from 'lucide-react'
import { markEdit } from './changes'
import type { Description, Edit } from './changes'
import { AcrobatDialog, HistoryPanel } from './Review'
import { eraseStrike, newHighlights } from './ink'
import { attachSourceNotes, markRuns, pdfRuns, textMarkup, wholeText } from './selection'
import { loadTypeface, readImage, request } from './backend'
import { LayoutPanel, NewLayout, StoryDialog } from './LayoutPanel'
import { MissingFaces, ProjectSave, InDesignSave } from './SaveDialogs'
import { blankPage, contentBox, copyMark, gridFor, inMM, lineToMark, defaultFlow, overflowPage, updateStory, flowText, naturalWidth, placeText, resizeText } from './layout'
import type { Load } from './useDocument'
import { Button, Help, Menu, Modal, RangeDialog, RenameDialog, SignatureDialog, TextDialog } from './controls'
import { between, bounds, clamp, defaults, hasRedactions, sizeAt, uid, visibleSize } from './model'
import type { Grid, Hit, Mark, Page, PDFImage, Style, TextLine, TextMarkup, Tool } from './model'
import { CommentList, Find, Pager, Sidebar } from './Panels'
import type { PageAction } from './Panels'
import { Sheet } from './Sheet'
import type { Origin, TextDraft } from './Sheet'
import { FormatBar, Navigation, Toolbar } from './Toolbar'
import { useDocument } from './useDocument'
import { useViewport } from './viewport'
import { ConfirmClose, DocumentTabs, NoDocument, TabList } from './DocumentTabs'
import type { TabView } from './tabs'

type Dialog='ai'|'versions'|'crop'|'tabs'|'layout'|'project'|'idml'|'help'|'rename'|'range'|'signature'|'acrobat'
function App() {
  const [message,setMessage]=useState('')
  const toastTimeout=useRef(0)
  function notify(text:string) {
    setMessage(text);window.clearTimeout(toastTimeout.current)
    toastTimeout.current=window.setTimeout(()=>setMessage(''),3200)
  }
  const [tool,setTool] = useState<Tool>('select')
  type SourceSelection={page:string;mark:Mark;line:TextLine;lines:TextLine[]}
  const [selection,setSelection]=useState<{id?:string;source?:SourceSelection;photo?:{page:string;item:PDFImage};group?:{page:string;items:Member[]}}>({})
  const {id:selected,source,photo,group}=selection
  function selectImage(page:Page,item:PDFImage) {
    setSelection({id:imageAt(page,item).id,photo:{page:page.id,item}})
    setTool('select');setActiveEdit(undefined)
  }
  const setSelected=(id?:string)=>setSelection({id})
  const [converting,setConverting]=useState(false)
  const [styles,setStyles] = useState<Partial<Record<Tool,Style>>>({
    highlight:{...defaults,color:'#ffdf33'},strike:{...defaults,color:'#e23735'},
    redact:{...defaults,color:'#000000'},pen:{...defaults,color:'#e23735'}
  })
  const [compact,setCompact]=useState(window.innerWidth<=810)
  const [side,setSide]=useState(window.innerWidth>810)
  const [layout,setLayout]=useState(false)
  const [guides,setGuides]=useState(true)
  const [historyOpen,setHistoryOpen]=useState(false)
  const [activeEdit,setActiveEdit]=useState<string>()
  const [comments,setComments]=useState(false)
  const [find,setFind]=useState(false)
  const [hits,setHits]=useState<Hit[]>([])
  const [hit,setHit]=useState<Hit>()
  const [draft,setDraft]=useState<TextDraft>()
  const [dialog,setDialog]=useState<Dialog>()
  const [dropping,setDropping]=useState(false)
  const pdfFile=useRef<HTMLInputElement>(null), imageFile=useRef<HTMLInputElement>(null)
  const after=useRef<number | undefined>(undefined)
  function capture():TabView {
    return {position:view.capture(),side,guides,
      panel:layout?'layout':historyOpen?'history':comments?'comments':undefined}
  }
  function resetSelection() {
    setActiveEdit(undefined);setSelected(undefined);setTool('select')
  }
  function display({position,side,guides,panel}:TabView) {
    resetSelection();toggleFind(false);setMessage('')
    setLayout(panel==='layout');setComments(panel==='comments');setHistoryOpen(panel==='history')
    setGuides(guides);setSide(side && innerWidth>810 && !(panel==='layout' && innerWidth<=1100))
    view.resume(position)
  }
  const app=useDocument(index=>{resetSelection();view.jump(index)},notify,capture,display)
  const {pages,book,open,save,busy,change,error}=app
  const view=useViewport(pages)
  useLayoutEffect(app.session.persist)
  const {current,pageIndex:index,jump}=view
  const originalPage=photo?.page??source?.page
  const owner=originalPage?pages.find(p=>p.id===originalPage):selected ? pages.find(p=>p.marks.some(m=>m.id===selected)):undefined
  const chosen=photo && owner ? imageAt(owner,photo.item) : source?.mark??owner?.marks.find(m=>m.id===selected)
  const record = activeEdit ? app.entries.find(e=>e.id===activeEdit) : undefined
  const highlight:Hit | undefined = record?.rect ? {id:record.page,rect:record.rect,turn:record.turn??0} : undefined
  const style=styles[tool] ?? defaults
  const blocked=!!(converting||dialog||draft||app.missing||app.pending||app.problem||busy)
  const mcp=native?.useMcp(app,index,blocked,notify)

  useEffect(()=>{
    const narrow = matchMedia('(max-width: 810px)')
    const resize=()=>{setSide(!narrow.matches);setCompact(narrow.matches)}
    narrow.addEventListener('change',resize)
    return ()=>narrow.removeEventListener('change',resize)
  },[])

  // A second launch and OS file drops arrive in the running instance. Do
  // not replace an in-progress edit, a file chooser or a Codex preview.
  const [openRequest,requestOpen]=useState(0)
  const handled=useRef(0)
  const closeCheck=useRef(async()=>false)
  closeCheck.current=async()=>{
    const restored=await app.session.finish()
    return !busy && !converting && !document.querySelector('dialog[open]') && (!app.anyDirty || restored)
  }
  useEffect(()=>{
    if (!native) return
    const wake=()=>requestOpen(n=>n+1)
    const opening=native.onOpen(wake)
    const closing=native.onClose(()=>closeCheck.current())
    void opening.then(wake)
    return ()=>{void opening.then(remove=>remove());void closing.then(remove=>remove())}
  },[])
  useEffect(()=>{
    const desktop=native
    if (!desktop || blocked || app.session.state==='starting' || handled.current===openRequest) return
    handled.current=openRequest
    void desktop.pending().then(async items=>{
      if (items.length===1 && items[0].mime.startsWith('image/') && current) {
        await insertImage((await desktop.read(items[0])).file)
      } else if (items.length) await open(items.map(disk=>({disk})))
    }).catch(error)
  },[openRequest,blocked,app.session.state])

  function choose(next:Tool) {
    if (next==='signature') { setDialog('signature');return }
    if (next==='image') { if(innerWidth<=810)setLayout(false);imageFile.current?.click();return }
    setTool(next);setSelected(undefined);setActiveEdit(undefined)
    if (next!=='select') toggleFind(false)
    if (window.innerWidth<=810) { setSide(false);setComments(false);setHistoryOpen(false);setLayout(false) }
  }
  function pickPDF(insertAfter?:number) {
    if (native) {
      void native.choose(insertAfter!==undefined).then(items=>{
        if (items.length) return open(items.map(disk=>({disk,after:insertAfter})))
      }).catch(error)
      return
    }
    after.current=insertAfter
    if (pdfFile.current) {
      pdfFile.current.multiple=insertAfter===undefined
      pdfFile.current.click()
    }
  }
  function openFiles(files:File[]) {
    if (files.length) void open(files.map(file=>({file})))
  }
  function stampMark(mark:Mark,old?:Mark) {
    const now=Date.now()
    return {...mark,author:app.author,created:old?.created ?? now,modified:now}
  }
  function pageChange(page:Page,patch:Partial<Page>,description:Description,original?:TextLine) {
    const i=pages.findIndex(p=>p.id===page.id)
    if (i<0) return
    const next=pages.slice()
    next[i]={...page,...patch}
    setActiveEdit(undefined)
    // Preserve the editable equivalent of a single source line for targeted
    // undo when later changes affect a different property of that line.
    const added=original?patch.marks?.find(m=>m.kind==='text' && !page.marks.some(v=>v.id===m.id)):undefined
    const conversion=added && original && original.face===added.face?
      {...lineToMark(original,page),id:added.id,flow:defaultFlow}:undefined
    change(next,i,description,false,page.id,conversion)
  }
  function movePage(from:number,to:number) {
    if (book.forms || from===to || to<0 || to>=pages.length) return
    const next=pages.slice()
    next.splice(to,0,...next.splice(from,1))
    change(next,to,{title:'ページを移動',before:(from+1)+' ページ',after:(to+1)+' ページ'},true)
  }
  function action(type:PageAction,i:number) {
    const next=pages.slice(), p=next[i]
    let description:Description
    if (book.forms && type!=='left' && type!=='right') return
    switch(type) {
      case 'blank': void open({blank:true,after:i});return
      case 'merge': pickPDF(i);return
      case 'up': movePage(i,i-1);return
      case 'down': movePage(i,i+1);return
      case 'left': case 'right':
        description={title:type==='right'?'ページを右に90°回転':'ページを左に90°回転'}
        next[i]={...p,turn:(p.turn+(type==='right'?90:270))%360}
        break
      case 'delete':
        if (next.length===1) return
        description={title:'ページを削除',detail:'操作時の '+(i+1)+' ページ目を削除'}
        next.splice(i,1)
        notify((i+1)+' ページ目を削除しました')
        break
      case 'duplicate':
        description={title:'ページを複製',detail:'操作時の '+(i+1)+' ページ目をコピー'}
        {
          const copies=p.marks.map(copyMark)
          const ids=new Map(p.marks.map((m,index)=>[m.id,copies[index].id]))
          for (const m of copies) if (m.anchor?.target) m.anchor={...m.anchor,target:ids.get(m.anchor.target)}
          next.splice(i+1,0,{...p,id:uid(),marks:copies})
        }
        i++
        break
    }
    change(next,Math.min(i,next.length-1),description,true,type==='delete'?'':next[i].id)
  }

  // Selecting PDF text is read-only. Only replace the source line after
  // a completed move, and only after checking that its glyphs can be drawn.
  async function adopt(page:Page,mark:Mark,line:TextLine,copy=false) {
    setConverting(true)
    try {
      await loadTypeface(mark.face)
      const bad=await request('missingGlyph',{face:mark.face,text:mark.text!})
      if (bad) throw Error('「'+bad+'」を表示できません。先に「編集」で対応する書体を選んでください。元の文字は残っています。')
      const width=mark.flow?.fixed?mark.w:Math.min(page.w-mark.x,naturalWidth(mark.text!,mark.face,mark.size))
      const next=flowText({...mark,w:width,x:clamp(mark.x,0,page.w-width)})
      if (next.overflow || next.h>page.h) throw Error('この幅には文字が収まりません。幅を広げてください。')
      next.y=clamp(next.y,0,page.h-next.h)
      const marks=copy?page.marks:attachSourceNotes(page.marks,line,next)
      pageChange(page,{marks:[...marks,stampMark(next)],cuts:copy?page.cuts:[...page.cuts,line.rect]},
        copy?markEdit(undefined,next):markEdit(undefined,next,line),copy?undefined:line)
      setTool('select');setSelected(next.id)
    } catch(e) {error(e)}
    finally {setConverting(false)}
  }

  function toggleMember(page:Page,item:Member) {
    if (item.mark.locked || item.mark.anchor || item.mark.kind==='redact') {
      notify('ロック中の要素や文章に付けた印・黒塗りはまとめて移動できません')
      return
    }
    const first=owner===page && chosen && !chosen.anchor && !chosen.locked && chosen.kind!=='redact'
      ?[{mark:chosen,line:source?.line,image:photo?.item}]:[]
    const prev=group?.page===page.id?group.items:first
    const index=prev.findIndex(m=>matches(item,m))
    const items=index>=0?prev.filter((_,i)=>i!==index):[...prev,item]
    setSelection(items.length?{group:{page:page.id,items}}:{})
    setActiveEdit(undefined);setTool('multi')
  }
  async function arrangeGroup(action:Axis|Point) {
    if (!group || converting) return
    const page=pages.find(p=>p.id===group.page)
    if (!page) return
    const moving=Array.isArray(action)
    setConverting(true)
    try {
      const positions=arrange(page,group.items,action)
      const next={...page}
      let changed=false
      const items:Member[]=[]
      for (const [i,entry] of positions.entries()) {
        const prev=group.items[i].mark
        const {mark:m,image,line}=entry
        if (Math.abs(m.x-prev.x)+Math.abs(m.y-prev.y)<.0001) {items.push(entry);continue}
        changed=true
        if (image) {
          next.imageMoves=imageMoves(next,image,m)
          items.push(entry)
        } else if (line) {
          await loadTypeface(m.face)
          const bad=await request('missingGlyph',{face:m.face,text:m.text!})
          if (bad) throw Error('「'+bad+'」を表示できないため、まとめて移動できません。')
          const text=stampMark(flowText({...m,w:Math.min(page.w-m.x,naturalWidth(m.text!,m.face,m.size))}))
          if (text.overflow || text.y+text.h>page.h+.001) throw Error('移動先に文章が収まりません。')
          next.marks=[...attachSourceNotes(next.marks,line,text),text]
          next.cuts=[...next.cuts,line.rect]
          items.push({mark:text})
        } else {
          const nextMark=stampMark(m,prev)
          next.marks=next.marks.map(mark=>mark.id===m.id?nextMark:mark)
          items.push({mark:nextMark})
        }
      }
      if (!changed) return
      pageChange(page,next,{title:moving?'複数の要素を移動':'複数の要素を整列',detail:items.length+' 件',
        rect:bounds(union(frames(page,items))),turn:page.turn})
      setSelection({group:{page:page.id,items}})
    } catch(e) {error(e)}
    finally {setConverting(false)}
  }

  function commentOnText() {
    if (!chosen || !owner || chosen.kind!=='text') return
    const passage=wholeText(chosen,source?.line)
    if (passage) setDraft({page:owner,point:[0,0],note:true,passage})
  }

  function markText(kind:TextMarkup) {
    if (!chosen || !owner || chosen.kind!=='text') return
    const range=wholeText(chosen,source?.line)
    if (range) commit(owner,textMarkup(kind,range,styles[kind]??defaults),'create',{runs:source?pdfRuns([source.line]):markRuns(chosen)})
  }

  function commit(page:Page,mark:Mark,mode:'create'|'move',{line,image:item,runs}:Origin={}) {
    const image=item??(photo && selected===mark.id?photo.item:undefined)
    if (image) {
      const old=imageAt(page,image)
      const next=atPosition(page,{...old,crop:mark.crop},mark.x,mark.y,image)
      if (old.crop===mark.crop && Math.abs(next.x-old.x)+Math.abs(next.y-old.y)<.00001) return
      pageChange(page,{imageMoves:imageMoves(page,image,next)},markEdit(old,next))
      selectImage(page,image)
      return
    }
    const original=line??(mark.id===source?.mark.id?source.line:undefined)
    if (original) {void adopt(page,mark,original);return}
    if (mode==='create' && mark.kind==='strike') {
      const result=eraseStrike(page,mark,runs)
      if (result?.blocked) {notify('ロックやコメントのある取り消し線は保護されています');return}
      if (result) {
        pageChange(page,{marks:result.marks,dismissedStrikes:result.dismissedStrikes},{
          title:result.partial?'取り消し線の一部を削除':'取り消し線を削除',
          detail:mark.anchor!.quote || '手動で範囲を指定',rect:bounds(mark),turn:mark.turn
        })
        return
      }
    }
    if (mode==='create' && mark.kind==='highlight') {
      const additions=newHighlights(page,mark,runs)
      if (!additions.length) {notify('この範囲にはすでに蛍光ペンが付いています');return}
      pageChange(page,{marks:[...page.marks,...additions.map(m=>stampMark(m))]},markEdit(undefined,additions[0]))
      if (tool!=='highlight') {setTool('select');setSelected(mark.id)}
      return
    }
    const old=page.marks.find(m=>m.id===mark.id)
    if (old?.kind==='image' && old.x===mark.x && old.y===mark.y && old.w===mark.w && old.h===mark.h &&
      old.fit===mark.fit && old.crop===mark.crop && old.locked===mark.locked) return
    const stamped=stampMark(mark,old)
    const marks=mode==='create'?[...page.marks,stamped]:page.marks.map(m=>m.id===mark.id?stamped:m)
    if (old?.frame && stamped.frame) {
      const next=updateStory(pages,stamped)
      change(next,pages.indexOf(page),markEdit(old,mark))
    } else pageChange(page,{marks},markEdit(old,mark))
    if (mode==='create' && mark.kind==='redact' && !hasRedactions(pages))
      notify('PDF保存時に黒塗りを適用します。編集用ファイルと復元データには元の内容が残ります。')
    if (mode==='create' && (mark.kind==='pen' || mark.kind==='strike' && tool==='strike')) return
    setTool('select');setSelected(mark.id)
  }
  function update(patch:Partial<Style>) {
    if (chosen?.locked) return
    if (owner && chosen) commit(owner,{...chosen,...patch},'move')
    else setStyles({...styles,[tool]:{...style,...patch}})
  }
  function duplicate() {
    if (photo || !owner || !chosen || chosen.anchor) return
    const {w,h}=sizeAt(owner,chosen.turn)
    const next={...copyMark(chosen),locked:false,x:clamp(chosen.x+14,0,w-chosen.w),y:clamp(chosen.y+14,0,h-chosen.h)}
    if (source) void adopt(owner,next,source.line,true)
    else commit(owner,next,'create')
  }
  function remove() {
    if (photo || !owner || !chosen || chosen.locked) return
    if (source) pageChange(owner,{cuts:[...owner.cuts,source.line.rect]},markEdit(undefined,undefined,source.line))
    else pageChange(owner,{marks:owner.marks.filter(m=>m.id!==selected)},markEdit(chosen,undefined))
    setSelected(undefined)
  }
  function edit() {
    if (chosen?.kind==='image' && !chosen.locked && (photo?.item.full || chosen.image)) {setDialog('crop');return}
    if (source && owner) {setDraft({page:owner,line:source.line,lines:source.lines,point:[0,0]});return}
    if (chosen && owner && !chosen.locked) setDraft({page:owner,point:[0,0],note:chosen.kind==='note',mark:chosen})
  }
  function apply(mark?:Mark,more:TextLine[]=[]) {
    if (!draft) return
    const {page,line,mark:old}=draft
    if (mark?.frame) {
      commit(page,mark,page.marks.some(m=>m.id===mark.id)?'move':'create')
      setDraft(undefined)
      if (innerWidth>810) {setLayout(true);setHistoryOpen(false);setComments(false)}
      return
    }
    let marks=old?page.marks.flatMap(m=>m.id===old.id?(mark?[stampMark(mark,old)]:[]):[m]):page.marks.slice()
    if (mark && !old) marks.push(stampMark(mark))
    if (line && mark) for (const original of [line,...more]) marks=attachSourceNotes(marks,original,mark)
    const prior=line && more.length?{...line,text:[line,...more].map(v=>v.text).join('\n')}:line
    pageChange(page,{marks,cuts:line?[...page.cuts,line.rect,...more.map(v=>v.rect)]:page.cuts},markEdit(old,mark,prior),more.length?undefined:line)
    if (mark?.kind==='text' && !line) {
      const {face,color,bold,size}=mark
      setStyles(old=>({...old,text:{...defaults,face,color,bold,size}}))
    }
    setDraft(undefined);setTool('select');setSelected(mark?.id)
  }
  async function insertImage(file:File) {
    setConverting(true)
    try { place(await readImage(file)) }
    catch(e) { error(e) }
    finally { setConverting(false) }
  }
  function place(data:Partial<Mark>) {
    const sig=data.kind==='signature'
    const scale=Math.min((sig?180:view.w*.46)/data.w!,view.h*.52/data.h!,view.w*.85/data.w!)
    const w=data.w!*scale, h=data.h!*scale, [cx,cy]=view.center()
    commit(current,{...defaults,id:uid(),kind:'image',turn:current.turn,...data,fit:!sig && layout?'cover':undefined,
      x:clamp(cx-w/2,0,view.w-w),y:clamp(cy-h/2,0,view.h-h),w,h},'create')
    setDialog(undefined)
  }

  function toggleLayout() {
    if (layout) {setLayout(false);if (tool==='frame') setTool('select');return}
    setLayout(true);setHistoryOpen(false);setComments(false);toggleFind(false);setActiveEdit(undefined)
    if (window.innerWidth<=1100) setSide(false)
  }
  function startLayout(load:Load) {close();void open(load)}
  function applyGrid(grid:Grid,all=false) {
    const page=owner??current, i=pages.indexOf(page)
    change(pages.map(p=>all||p===page?{...p,grid:gridFor(visibleSize(p),grid)}:p),i,{
      title:all?'全ページの設定を変更':'ページ設定を変更',
      detail:'余白 '+inMM(grid.margin)+' mm · '+grid.columns+' 段 · 段間 '+inMM(grid.gutter)+' mm · ページ番号'+(grid.numbers?'あり':'なし')
    })
  }
  function patchMark(patch:Partial<Mark>) {
    if (!owner || !chosen || (chosen.locked && patch.locked!==false)) return
    if (chosen.kind==='text' && !chosen.frame && patch.w!==undefined) {
      const resized=resizeText(chosen,patch.w)
      const size=sizeAt(owner,chosen.turn)
      if (resized.overflow || resized.h>size.h) {app.setProblem('この幅には文字が収まりません。');return}
      commit(owner,{...resized,y:Math.min(resized.y,size.h-resized.h)},'move')
      return
    }
    const next={...chosen,...patch}
    if (next.kind==='image' && !next.fit && (patch.w!==undefined || patch.h!==undefined)) next.fit='cover'
    if (patch.face && patch.face!==chosen.face) {
      setConverting(true)
      void request('missingGlyph',{face:patch.face,text:chosen.text??''}).then(bad=>{
        if (bad) app.setProblem('「'+bad+'」はこの書体にありません。別の書体を選んでください。')
        else commit(owner,next,'move')
      }).catch(error).finally(()=>setConverting(false))
    } else commit(owner,next,'move')
  }
  function orderMark(front:boolean) {
    if (photo || !owner || !chosen || chosen.locked) return
    const marks=owner.marks.filter(m=>m.id!==chosen.id)
    if (front) marks.push(chosen);else marks.unshift(chosen)
    pageChange(owner,{marks},{title:front?'最前面へ移動':'最背面へ移動',rect:bounds(chosen),turn:chosen.turn})
  }
  function extend() {
    if (!owner || !chosen?.frame || chosen.locked) return
    const i=pages.indexOf(owner)+1,next=pages.slice()
    if (i===pages.length) {
      if (book.forms) return
      next.push(blankPage(visibleSize(owner),gridFor(visibleSize(owner),owner.grid)))
    }
    const p=next[i], size=visibleSize(p)
    const follow=stampMark({...chosen,id:uid(),...contentBox(size,p.grid),turn:p.turn,
      frame:{...chosen.frame,order:chosen.frame.order+1}})
    next[i]={...p,marks:[...p.marks,follow]}
    change(next,i,{title:'テキストフレームを連結',detail:i+' ページから原稿を流し込み',rect:bounds(follow),turn:p.turn})
    jump(i);setSelected(follow.id);setTool('select')
  }
  function openOverflow() {
    const i=overflowPage(pages)
    if (i<0) return
    const mark=pages[i].marks.find(m=>m.overflow)!
    jump(i,{id:pages[i].id,rect:bounds(mark),turn:mark.turn});setTool('select');setSelected(mark.id)
  }

  function toggleComments() {
    setLayout(false)
    setComments(!comments);setHistoryOpen(false);setActiveEdit(undefined)
    if (window.innerWidth<=810) setSide(false)
  }
  function toggleHistory() {
    setLayout(false);setHistoryOpen(!historyOpen)
    setActiveEdit(undefined)
    if (historyOpen) return
    setComments(false);setTool('select');setSelected(undefined);toggleFind(false)
    if (window.innerWidth<=810) setSide(false)
  }
  function locateEdit(edit:Edit) {
    const pos=pages.findIndex(p=>p.id===edit.page)
    if (pos<0) return
    setSelected(undefined); setTool('select'); toggleFind(false)
    setActiveEdit(edit.id)
    jump(pos,edit.rect?{id:edit.page,rect:edit.rect,turn:edit.turn??0}:undefined)
    if (window.innerWidth<=1140) setHistoryOpen(false)
  }
  function toggleFind(show:boolean) {
    setFind(show)
    if (show) { setTool('select'); setSelected(undefined); setActiveEdit(undefined) }
    else {setHits([]);setHit(undefined)}
  }
  function showResults(results:Hit[],pos:number) {
    const target=results[pos]
    setHits(results);setHit(target)
    if (target) jump(pages.findIndex(p=>p.id===target.id),target)
  }
  function close() {setDialog(undefined);setDraft(undefined)}

  useEffect(()=>{
    function hotkey(event:KeyboardEvent) {
      if (blocked || document.querySelector('dialog[open]') || event.isComposing || (event.target as Element)?.matches('input,textarea,select')) return
      const key=event.key.toLowerCase()
      if (!current && !((event.ctrlKey||event.metaKey) && key==='o')) return
      if (event.ctrlKey||event.metaKey) {
        if (native && key==='w' && app.active) {event.preventDefault();app.closeTab(app.active);return}
        if (!['o','s','z','y','f','p','+','=','-','0','d'].includes(key)) return
        event.preventDefault()
        if (key==='o') pickPDF()
        if (key==='s') void save(undefined,false,undefined,!!native && event.shiftKey)
        if (key==='z'||key==='y') app.history(event.shiftKey||key==='y')
        if (key==='p') void save(undefined,true)
        if (key==='d') duplicate()
        if (key==='f') toggleFind(true)
        if (key==='+'||key==='=') view.step(1)
        if (key==='-') view.step(-1)
        if (key==='0') view.adjust('auto')
        return
      }
      if (key==='escape') {choose('select');toggleFind(false)}
      if (key==='delete'||key==='backspace') remove()
      if (key==='enter' && chosen && ['text','note'].includes(chosen.kind)) edit()
      if (key==='pageup'||key==='pagedown') {
        event.preventDefault()
        jump(clamp(index+(key==='pageup'?-1:1),0,pages.length-1))
      }
      if (group && key.startsWith('arrow')) {
        event.preventDefault()
        const d=event.shiftKey?10:1
        void arrangeGroup([key==='arrowright'?d:key==='arrowleft'?-d:0,key==='arrowdown'?d:key==='arrowup'?-d:0])
        return
      }
      if (owner && chosen && !chosen.locked && !chosen.anchor && key.startsWith('arrow')) {
        event.preventDefault()
        const amount=event.shiftKey?10:1
        const delta={arrowright:[1,0],arrowleft:[-1,0],arrowdown:[0,1],arrowup:[0,-1]}[key]!
        const {w,h}=sizeAt(owner,chosen.turn)
        const [a,b,c,d]=between(owner,owner.turn,chosen.turn)
        const left=chosen.x+(a*delta[0]+c*delta[1])*amount
        const top=chosen.y+(b*delta[0]+d*delta[1])*amount
        commit(owner,placeText(chosen,{w,h},left,top),'move')
      }
      const keys:Record<string,Tool>={s:'passage',g:'multi',v:'select',h:'hand',t:'text',p:'pen',m:'highlight'}
      if (keys[key]) choose(keys[key])
    }
    window.addEventListener('keydown',hotkey)
    return ()=>window.removeEventListener('keydown',hotkey)
  })

  const tabs=<DocumentTabs app={app} pick={()=>pickPDF()} list={()=>setDialog('tabs')} rename={()=>setDialog('rename')}/>
  const navigation=current && <Navigation side={side} toggleSide={()=>{
    if (!side && innerWidth<=1100) setLayout(false)
    setSide(!side)
  }} undo={()=>app.history()} redo={()=>app.history(true)} canUndo={!!book.past.length} canRedo={!!book.future.length}/>
  return <div className="app"
    onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();if(!blocked)setDropping(true)}}}
    onDragLeave={e=>{if(!e.relatedTarget)setDropping(false)}}
    onDrop={e=>{
      e.preventDefault();setDropping(false)
      const files=Array.from(e.dataTransfer.files), file=files[0]
      if (!file || blocked) return
      if (files.length===1 && file.type.startsWith('image/') && current) void insertImage(file)
      else openFiles(files)
    }}>
    <input hidden type="file" multiple accept=".pdf,.folio,application/pdf" ref={pdfFile} aria-label="PDFファイル" onChange={e=>{
      const files=Array.from(e.target.files??[]),insertAfter=after.current
      e.target.value='';e.target.multiple=true;after.current=undefined
      if (insertAfter===undefined) openFiles(files)
      else if (files.length) void open({file:files[0],after:insertAfter})
    }}/>
    <input hidden type="file" accept="image/png,image/jpeg,image/webp" ref={imageFile} aria-label="挿入する画像"
      onChange={e=>{ const file=e.target.files?.[0];e.target.value='';if(file) void insertImage(file) }}/>
    <div className="workspace" inert={!!busy||converting}>
    <header className="top">
      <div className="group file">
        <strong className="brand" aria-label="Folio PDF">Folio</strong>
        <div className="split open">
          <Button label="PDFを開く (Ctrl+O)" onClick={()=>pickPDF()}><FolderOpen/><span>開く</span></Button>
          <Menu label="ファイルメニュー" trigger={<ChevronDown className="small"/>}>
            <button onClick={()=>pickPDF()}><FolderOpen/>PDF・編集ファイルを開く<kbd>Ctrl O</kbd></button>
            <button onClick={()=>void open({blank:true})}><FilePlus2/>白紙のPDFを作成</button>
            <button onClick={()=>setDialog('layout')}><Columns2/>新規レイアウト</button>
            <button disabled={!current || book.forms} onClick={()=>pickPDF(pages.length-1)}><Files/>PDFを末尾に結合</button>
            {current && (compact || !side) && <>
              <hr/>
              <button onClick={toggleLayout}><Columns2/>レイアウト</button>
              <button onClick={()=>setDialog('versions')}><GitCompare/>版管理・比較</button>
              {compact && <>
                <button onClick={toggleHistory}><History/>変更履歴</button>
                <button onClick={toggleComments}><MessagesSquare/>コメント一覧</button>
              </>}
            </>}
            <hr/>
            <button onClick={()=>void open({})}><BookOpen/>サンプルを開く</button>
            <button onClick={()=>void open({specimens:true})}><CaseSensitive/>書体見本帳を開く</button>
            {(compact || !current) && <button onClick={()=>setDialog('help')}><CircleHelp/>使い方</button>}
          </Menu>
        </div>
      </div>
      {!compact && tabs}
      <div className="group actions">
        <Button disabled={!current} label="検索 (Ctrl+F)" active={find} onClick={()=>toggleFind(!find)}><Search/></Button>
        <Button label="AIに依頼" className={'ask-ai'+(mcp?.connected?' mcp-active':'')} disabled={!current} onClick={()=>setDialog('ai')}><Sparkles/>{mcp?.connected?<span>Codex 接続中</span>:<span>AI<span>に依頼</span></span>}</Button>
        <div className="split save">
          <Button label="PDFを保存 (Ctrl+S)" disabled={!current} onClick={()=>void save()}>
            {native?<Save/>:<Download/>}<span><span>PDFを</span>保存</span></Button>
          <Menu label="保存オプション" align="right" disabled={!current} trigger={<ChevronDown className="small"/>}>
            <button onClick={()=>void save()}>{native?<Save/>:<Download/>}PDFを保存<kbd>Ctrl S</kbd></button>
            {native && <button onClick={()=>void save(undefined,false,undefined,true)}><SaveAll/>名前を付けてPDFを保存<kbd>Ctrl Shift S</kbd></button>}
            <button onClick={()=>setDialog('acrobat')}><FileCheck2/>Acrobat用に保存</button>
            <button onClick={()=>setDialog('project')}><PackageOpen/>編集用に保存（.folio）</button>
            <button onClick={()=>setDialog('idml')}><Columns2/>InDesign用に書き出す</button>
            <hr/><button onClick={()=>setDialog('rename')}><Pencil/>名前を変更</button>
            <button disabled={book.forms} onClick={()=>setDialog('range')}><FileOutput/>ページを抽出</button>
            <button onClick={()=>void save(undefined,true)}><Printer/>印刷<kbd>Ctrl P</kbd></button>
          </Menu>
        </div>
      </div>
    </header>
    {compact && <div className="compact-nav">{tabs}{navigation}</div>}
    {current && <Toolbar tool={tool} choose={choose} navigation={!compact && navigation}
      comments={comments} toggleComments={toggleComments} help={()=>setDialog('help')}
      showHistory={historyOpen} toggleHistory={toggleHistory} count={app.entries.length}/>}
    <main id="document-panel" role="tabpanel" aria-labelledby={app.active?'tab-'+app.active.id:undefined}>
      {current && side && <Sidebar key={'Sidebar-'+app.active?.id} pages={pages} index={index} forms={book.forms} jump={i=>{
        jump(i);setSelected(undefined); if(window.innerWidth<=810)setSide(false)
      }} action={action} move={movePage} layout={layout} openLayout={toggleLayout} versions={()=>setDialog('versions')}/>}
      <section className="desk" aria-label="編集エリア">
        <div className="scroll-area" ref={view.scroll} onScroll={()=>{view.track();app.session.scrolled()}}
          onPointerDown={e=>{if (e.target===e.currentTarget) setSelected(undefined)}}>
          <div className="paper-stack" key={app.active?.id} onPointerDown={e=>{if (e.target===e.currentTarget) setSelected(undefined)}}>
            {pages.map((page,i)=><article className="paper" key={page.id} aria-label={`文書 ${i+1} ページ`}>
              <Sheet page={page} scale={view.scale} ui={{ tool, style, selected, pages, notify, original:source?.page===page.id?source:undefined,
                group:group?.page===page.id?group.items:undefined,toggle:item=>toggleMember(page,item),arrange:delta=>void arrangeGroup(delta),
                ink:k=>styles[k]??defaults,guides:layout && guides,selectImage:item=>selectImage(page,item),select:(m,line,lines)=>{
                  if (m && line && lines) setSelection({id:m.id,source:{page:page.id,mark:m,line,lines}})
                  else setSelected(m?.id)
                  setActiveEdit(undefined)
                },
                edit:setDraft,commit,hits:highlight?[highlight]:hits,hit:highlight??hit }}/>
            </article>)}
          </div>
        </div>
        {!current && !busy && <NoDocument app={app} pick={()=>pickPDF()} list={()=>setDialog('tabs')}/>}
        {!!pages.length && <Pager key={app.active?.id} view={view} count={pages.length}/>}
        {group && <GroupBar count={group.items.length} apply={a=>void arrangeGroup(a)} close={()=>choose('select')}/>}
        {!group && !chosen?.locked && !(layout && (chosen?.frame || chosen?.kind==='image')) && (chosen || !['select','hand'].includes(tool)) &&
          <FormatBar tool={tool} mark={chosen} style={chosen??style} update={update}
            crop={!!(photo?.item.full || chosen?.image)} photo={!!photo} position={owner && chosen?.kind==='image' &&
              <ImagePosition page={owner} mark={chosen} item={photo?.item} move={m=>commit(owner,m,'move')}/>}
            duplicate={duplicate} remove={remove} edit={edit} comment={commentOnText} markup={markText} close={()=>choose('select')}/>}
        {find && <Find pages={pages} close={()=>toggleFind(false)} show={showResults} error={error}/>}
        {message && <div className="toast" role="status"><Check/>{message}</div>}
      </section>
      {layout && current && <LayoutPanel key={'LayoutPanel-'+app.active?.id} page={owner??current} pages={pages} mark={chosen} tool={tool} choose={choose}
        guides={guides} toggle={()=>setGuides(!guides)} forms={book.forms} close={toggleLayout}
        source={!!source} photo={photo?.item} selectImage={item=>selectImage(owner??current,item)} comment={commentOnText} markup={markText} setGrid={applyGrid} patch={patchMark} select={m=>{setSelected(m?.id);setTool('select')}}
        duplicate={duplicate} remove={remove} edit={edit} move={orderMark} extend={extend} goOverflow={openOverflow}
        newBook={()=>setDialog('layout')} sample={()=>startLayout({magazine:true})}
        project={()=>setDialog('project')} idml={()=>setDialog('idml')}/>}
      {historyOpen && current && <HistoryPanel key={'HistoryPanel-'+app.active?.id} app={app} current={current?.id} selected={activeEdit} locate={locateEdit}
        close={toggleHistory} exportReview={()=>setDialog('acrobat')}/>}
      {comments && current && <CommentList key={'CommentList-'+app.active?.id} pages={pages} close={()=>setComments(false)} error={error} choose={c=>{
        const i=pages.findIndex(p=>p.id===c.page)
        if (i<0) return
        jump(i,{id:c.page,rect:c.rect,turn:c.mark?.turn??0})
        if (c.mark) setDraft({page:pages[i],mark:c.mark,note:true,point:[0,0]})
        if(window.innerWidth<=810)setComments(false)
      }}/>}
    </main>
    </div>
    {dropping && <div className="drop"><Upload/>PDF・編集ファイル・画像をドロップ</div>}
    {converting && <div className="adopting" aria-label="編集を反映中"/>}
    {busy && <div className="busy" role="status"><LoaderCircle/>{busy}</div>}
    {dialog==='tabs' && <TabList app={app} capture={capture} close={close}/>}
    {dialog==='acrobat' && <AcrobatDialog redacted={app.redacted} count={app.records.length} close={close}
      save={options=>{close();void save(undefined,false,options)}}/>}
    {dialog==='crop' && owner && chosen && <CropDialog page={owner} mark={chosen} item={photo?.item}
      close={close} apply={m=>{commit(owner,m,'move');close()}}/>}
    {dialog==='signature' && <SignatureDialog close={close} apply={place}/>}
    {dialog==='ai' && current && <LocalEdit key={app.active?.id} mcp={mcp} app={app} focus={index} close={close} open={()=>pickPDF()}/>}
    {dialog==='versions' && current && <Versions app={app} focus={index} close={close}/>}
    {dialog==='help' && <Help close={close}/>}
    {dialog==='rename' && <RenameDialog name={book.name} close={close} save={name=>{app.rename(name);close()}}/>}
    {dialog==='range' && <RangeDialog close={close} count={pages.length} index={index} save={ids=>{close();void save(ids)}}/>}
    {!busy && !app.problem && app.missing && <MissingFaces key={app.missing.file?.name}
      load={app.missing} cancel={()=>app.finishMissing()} retry={()=>app.finishMissing(true)}/>}
    {dialog==='layout' && <NewLayout start={startLayout} close={close}/>}
    {dialog==='project' && <ProjectSave close={close} save={()=>{close();void app.projectSave()}}/>}
    {dialog==='idml' && <InDesignSave close={close} pages={pages} name={book.name}/>}
    {draft?.mark?.frame && <StoryDialog mark={draft.mark} existing={draft.page.marks.some(m=>m.id===draft.mark!.id)} close={close} apply={apply}/>}
    {draft && !draft.mark?.frame && <TextDialog close={close} apply={apply} draft={draft} style={styles.text??defaults}/>}
    {app.pending && !busy && !app.problem && <ConfirmClose app={app} tab={app.pending}/>}
    {app.problem && <Modal title="操作を完了できません" close={()=>app.setProblem('')}>
      <p className="tab-confirm">{app.problem}</p>
      <footer><Button label="OK" className="primary" onClick={()=>app.setProblem('')}>OK</Button></footer>
    </Modal>}
  </div>
}

createRoot(document.getElementById('app')!).render(<App/>)
