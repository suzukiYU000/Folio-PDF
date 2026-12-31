import { uid } from './model'
import { activeEdits, importedEdits } from './changes'
import type { Edit } from './changes'
import type { Mark, Page } from './model'
import type { ReadingPosition } from './viewport'
import { packProject } from './project'

export type Snapshot = { pages:Page[]; sources:string[]; faces:string[]; focus:number; log:Edit[]; step?:string; conversion?:Mark }
export type Revision={id:string;name:string;time:number;snap:Snapshot}
export type Book = {
  base?:Snapshot; versions?:Revision[]
  name:string; forms:boolean; tracking:boolean
  current:Snapshot; saved:Snapshot; past:Snapshot[]; future:Snapshot[]
}
export type TabView = {
  position:ReadingPosition; side:boolean; guides:boolean; panel?:'layout'|'history'|'comments'
}
export type Tab = { id:string; book:Book; view:TabView }
export const recentLimit=8

export function snapshot(pages:Page[],focus=0,log:Edit[]=[],step?:string,conversion?:Mark):Snapshot {
  const faces=new Set<string>()
  for (const page of pages) for (const m of page.marks) if (m.kind==='text') faces.add(m.face)
  if (conversion) faces.add(conversion.face)
  return {pages,focus,log,step,conversion,faces:[...faces],sources:[...new Set(pages.map(p=>p.source).filter(Boolean))]}
}
export function makeBook(name:string,pages:Page[],forms=false,tracking=true):Book {
  const current=snapshot(pages)
  return {name,forms,tracking,current,base:current,saved:current,past:[],future:[]}
}
export function initialView(studio=false):TabView {
  return {position:{index:0,mode:studio?'page':'auto'},side:innerWidth>(studio?1100:810),
    guides:true,panel:studio?'layout':undefined}
}
export function newTab(book:Book,view:TabView):Tab {
  return {id:uid(),book,view}
}
export function dirtyBook(book:Book) {
  return book.saved.pages!==book.current.pages
}
export function historyRecords({pages,log}:Snapshot,showUndone=false) {
  return [...importedEdits(pages),...activeEdits(log,pages)].filter(e=>showUndone || !e.undone)
}
export async function projectBytes(book:Book) {
  const bytes=await packProject(book.current.pages,historyRecords(book.current))
  if (bytes.length>400*1024*1024) throw Error('編集用ファイルが400 MBを超えます。ページや画像を減らしてください。')
  return bytes
}

// Keep worker sources used by undo, redo, or the saved version for discard.
// Snapshots cache the keys so a keystroke never walks every page in history.
export function references(tabs:Tab[],field:'sources'|'faces') {
  const keys=new Set<string>()
  for (const {book} of tabs) {
    for (const snap of [book.current,book.saved,book.base??book.saved,...book.past,...book.future,...(book.versions??[]).map(v=>v.snap)])
      for (const key of snap[field]) keys.add(key)
  }
  return keys
}
