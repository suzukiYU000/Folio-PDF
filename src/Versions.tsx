import { useState } from 'react'
import { Archive, Bookmark, Clock3, Download, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import { Button, Modal } from './controls'
import { hasRedactions } from './model'
import { Compare, pairs } from './Compare'
import type { Revision } from './tabs'
import type { useDocument } from './useDocument'

export function Versions({app,focus,close}:{app:ReturnType<typeof useDocument>;focus:number;close:()=>void}) {
  const {book,active,tabs,session}=app
  const base:Revision={id:'base',time:0,name:'編集開始時',snap:book.base??book.saved}
  const versions=book.versions??[]
  const others=tabs.filter(t=>t!==active)
  const [id,setId]=useState('base')
  const [name,setName]=useState('')
  const [confirm,setConfirm]=useState<'delete'|'rename'|'restore'>()
  const [rename,setRename]=useState('')
  const [index,setIndex]=useState<number>()
  const other=others.find(t=>t.id===id)
  const chosen=versions.find(v=>v.id===id)??base
  const list=pairs((other?.book.current??chosen.snap).pages,app.pages,!!other)
  const current=index??Math.max(0,list.findIndex(p=>p.right===focus+1))
  function select(next:string) {
    setId(next);setConfirm(undefined);setIndex(undefined)
  }
  return <Modal title="版管理・比較" close={close}>
    <div className="versions">
      <div className="revision-library">
        <form onSubmit={e=>{
          e.preventDefault()
          if (name.trim()) {select(app.addVersion(name,focus));setName('')}
        }}>
          <input aria-label="版の名前" value={name} placeholder="例　初校" maxLength={60} onChange={e=>setName(e.target.value)}/>
          <button aria-label="版を記録" className="btn primary" disabled={!name.trim()}><Bookmark/>記録</button>
        </form>
        <h3>比較する版</h3>
        <div className="revision-list">
          {[base,...versions].map(v=><button key={v.id} className="revision" aria-pressed={id===v.id}
            onClick={()=>select(v.id)}>{v===base?<Clock3/>:<Archive/>}
            <span><b>{v.name}</b><small>{v.time?new Date(v.time).toLocaleString('ja-JP',{dateStyle:'short',timeStyle:'short'})+' · ':''}{v.snap.pages.length} ページ</small></span>
          </button>)}
        </div>
        {!!others.length && <select aria-label="別のタブと比較" value={other?.id??''} onChange={e=>select(e.target.value||'base')}>
          <option value="">別のタブと比較</option>
          {others.map(t=><option key={t.id} value={t.id}>{t.book.name}</option>)}
        </select>}
        {other?<p>別のタブはページ番号で照合します。</p>:<>
          {confirm==='rename'?<form onSubmit={e=>{
            e.preventDefault()
            if (rename.trim()) {app.editVersion(id,rename.trim());setConfirm(undefined)}
          }}><input aria-label="新しい版名" autoFocus maxLength={60} value={rename} onChange={e=>setRename(e.target.value)}/>
            <button className="btn primary" disabled={!rename.trim()}>変更</button>
            <Button label="キャンセル" onClick={()=>setConfirm(undefined)}>中止</Button>
          </form>:confirm?<div className="revision-confirm">
            <p>{confirm==='delete'?'この版を削除しますか？ 削除は取り消せません。':'この版に戻しますか？ 直前の状態には「元に戻す」で戻れます。'}</p>
            <div className="group"><Button label="キャンセル" onClick={()=>setConfirm(undefined)}>キャンセル</Button>
              {confirm==='delete'?<Button label="削除する" className="danger" onClick={()=>{app.editVersion(id);select('base')}}>削除する</Button>
                :<Button label="戻す" className="primary" onClick={()=>{close();app.restoreVersion(chosen)}}>戻す</Button>}</div>
          </div>:<div className="revision-actions">
            <Button label="この版に戻す" disabled={chosen.snap.pages===app.pages} onClick={()=>setConfirm('restore')}><RotateCcw/>この版に戻す</Button>
            {chosen!==base && <div className="group">
              <Button label="版名を変更" onClick={()=>{setRename(chosen.name);setConfirm('rename')}}><Pencil/></Button>
              <Button label="版を削除" className="trash" onClick={()=>setConfirm('delete')}><Trash2/></Button>
            </div>}
            <Button label="この版を保存" onClick={()=>{close();void app.exportVersion(chosen)}}><Download/>この版を保存（.folio）</Button>
          </div>}
        </>}
        <small>{session.enabled && !session.warning?'記録した版は開いているタブと一緒に復元されます。':'タブの自動保存が停止中です。'}残したい版はタブを閉じる前にファイルに保存してください。{(app.redacted || hasRedactions(chosen.snap.pages)) && '版と編集用ファイルには黒塗り前の内容も残ります。'}</small>
      </div>
      <Compare list={list} index={current} onIndex={setIndex} label={other?.book.name??chosen.name}/>
    </div>
  </Modal>
}
