import { uid } from './model'
import { projectBytes } from './tabs'
import type { Book, TabView } from './tabs'

export type Copy = {id:string; name:string; time:number; count:number; tracking:boolean; view:TabView}

// The list only reads small summaries. Both stores are updated in the same
// transaction, so a failed write never leaves a filename without its content.
async function query<T>(mode:IDBTransactionMode, run:(tx:IDBTransaction)=>IDBRequest<T>) {
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open('Folio.TabCopies',1)
    open.onupgradeneeded=()=>{
      open.result.createObjectStore('entries',{keyPath:'id'})
      open.result.createObjectStore('projects')
    }
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>resolve(open.result)
  })
  try {
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(['entries','projects'],mode)
      tx.onabort=()=>reject(tx.error)
      try {
        const request=run(tx)
        tx.oncomplete=()=>resolve(request.result)
      } catch (e) {tx.abort();reject(e)}
    })
  } finally {db.close()}
}

export async function listCopies():Promise<Copy[]> {
  const entries:Copy[]=await query('readonly',tx=>tx.objectStore('entries').getAll())
  return entries.sort((a,b)=>b.time-a.time)
}
export async function storeCopy(book:Book,view:TabView) {
  const bytes=await projectBytes(book)
  const copy:Copy={id:uid(),name:book.name,time:Date.now(),count:book.current.pages.length,tracking:book.tracking,view}
  const file=new File([bytes],book.name+'.folio',{type:'application/octet-stream'})
  await query('readwrite',tx=>{
    tx.objectStore('projects').add(file,copy.id)
    return tx.objectStore('entries').add(copy)
  })
  return copy
}
export async function readCopy(copy:Copy) {
  const file:File=await query('readonly',tx=>tx.objectStore('projects').get(copy.id))
  if (!file) throw Error('この文書は見つかりません。タブ一覧を開き直してください。')
  return {file,view:copy.view,tracking:copy.tracking}
}
export async function removeCopy(id:string) {
  await query('readwrite',tx=>{
    tx.objectStore('projects').delete(id)
    return tx.objectStore('entries').delete(id)
  })
}
