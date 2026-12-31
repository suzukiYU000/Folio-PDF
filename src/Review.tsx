import { useState } from 'react'
import { Download, FileCheck2, History, RotateCcw, Redo2, Undo2, Share2, X } from 'lucide-react'
import { Button, Modal } from './controls'
import type { Edit } from './changes'
import type { AcrobatSave, useDocument } from './useDocument'

const dateFormat=new Intl.DateTimeFormat('ja-JP',{
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',
})

type PanelProps = {
  app:ReturnType<typeof useDocument>
  current:string
  selected?:string
  locate:(e:Edit)=>void
  close:()=>void
  exportReview:()=>void
}
export function HistoryPanel({app,current,selected,locate,close,exportReview}:PanelProps) {
  const [local,setLocal]=useState(false)
  const [restore,setRestore]=useState<Edit>()
  const {pages,entries,records,tracking,editor}=app
  const items=entries.filter(e=>!local || e.page===current).reverse()
  const numbers=new Map(pages.map((p,i)=>[p.id,i+1]))
  return <aside className="review-panel" aria-label="変更履歴パネル">
    <header><h2>変更履歴</h2><span className="count">{entries.length}</span><span className="fill"/>
      <Button label="変更履歴を閉じる" onClick={close}><X/></Button></header>
    <div className="tracking-settings">
      <label>編集を記録
        <button role="switch" aria-checked={tracking} aria-label="編集を記録" onClick={()=>app.setTracking(!tracking)}>
          <span/>
        </button>
      </label>
      <label>編集者<input aria-label="編集者" value={editor} placeholder="Folio" maxLength={60}
        onChange={e=>app.setEditor(e.target.value)}/></label>
      {!tracking && <p>記録を一時停止中です。これまでの履歴は残ります。</p>}
    </div>
    <div className="review-filter">
      <button aria-pressed={!local} onClick={()=>setLocal(false)}>すべて</button>
      <button aria-pressed={local} onClick={()=>setLocal(true)}>このページ</button>
    </div>
    <div className="review-list">
      {items.length===0 && <div className="no-edits"><History/>
        <strong>{local?'このページに履歴はありません':'まだ変更はありません'}</strong>
        <p>記録中の編集がここに並びます。項目を選ぶと該当箇所を表示します。</p>
      </div>}
      {items.map(e=><article key={e.id} className={(selected===e.id?'located ':'')+(e.undone?'undone':'')}>
        <button className="review-item" onClick={()=>locate(e)}>
          {e.undone && <span className="undone-status">取り消し済み</span>}
          <span className="entry-heading"><strong>{e.title}</strong><small>{numbers.get(e.page)} ページ</small></span>
          <span className="entry-time">{e.author}{e.time?'　'+dateFormat.format(e.time):''}</span>
          {e.before!==undefined && <span className="before"><b>前</b><span>{e.before}</span></span>}
          {e.after!==undefined && <span className="after"><b>後</b><span>{e.after}</span></span>}
          {e.detail && <span className="entry-detail">{e.detail}</span>}
        </button>
        {app.stepsBack(e.id)>0 ? <div className="history-actions">
          <button type="button" className="undo-one" onClick={()=>app.selective(e.id)}
            title={e.undone?'この変更をもう一度適用します':'ほかの編集を残して、この1件を取り消します'}>
            {e.undone?<><Redo2/>この変更を再適用</>:<><Undo2/>この変更だけ取り消す</>}
          </button>
          {!e.undone && <button className="restore" onClick={()=>setRestore(e)}>
            <RotateCcw/>この変更の前に戻す</button>}
        </div> : <small className="imported">{e.imported?'ファイルから読み込み · 閲覧のみ':'取り消し期間外 · 閲覧のみ'}</small>}
      </article>)}
    </div>
    <footer>
      <Button label="Acrobat用に保存" className="primary" onClick={exportReview}>
        <FileCheck2/>Acrobat用に保存</Button>
      {entries.length>records.length && <p>取り消し済みの変更は書き出す履歴に含めません。</p>}
      <p>{app.redacted?'黒塗りを適用したPDFに変更履歴は含まれません。':'通常の「PDFを保存」では、Folioの変更履歴を除いて保存します。'}</p>
    </footer>
    {restore && <Modal title="この変更の前に戻しますか？" close={()=>setRestore(undefined)}>
      <p>「{restore.title}」と、それ以降の編集を合わせて {app.stepsBack(restore.id)} 件取り消します。新しい操作をするまでは「やり直す」で再適用できます。</p>
      <footer><Button label="キャンセル" onClick={()=>setRestore(undefined)}>キャンセル</Button>
        <Button label="変更前に戻す" className="primary" onClick={()=>{
          app.restore(restore.id);setRestore(undefined)
        }}>変更前に戻す</Button></footer>
    </Modal>}
  </aside>
}

function supportsFileShare() {
  try {
    return !!navigator.canShare?.({files:[new File([''],'Folio.pdf',{type:'application/pdf'})]})
  } catch {return false}
}

export function AcrobatDialog({count,save,close,redacted}:{
  redacted:boolean;count:number;save:(options:AcrobatSave)=>void;close:()=>void
}) {
  const [include,setInclude]=useState(!redacted && count>0)
  return <Modal title="Acrobat用に保存" close={close}>
    <div className="review-options">
      {redacted?<p className="notice">黒塗りを適用し、全ページを画像化します。文字検索・コピー・注釈の編集はできません。変更履歴は含めません。</p>:<>
      <p>マーカー、取り消し線、ペン、図形、コメントをPDF標準の注釈として保存します。本文には編集後の文字が入ります。</p>
      <label><input type="checkbox" checked={include} disabled={!count}
        onChange={e=>setInclude(e.target.checked)}/>変更履歴をコメントに含める（{count} 件）</label>
      {include
        ? <p className="notice">変更前の文章や削除した文字、編集者名、日時が相手にも見えます。</p>
        : <p>Folioの履歴を除き、通常の注釈とその作成者情報は残します。</p>}
      <h3>Acrobat・Reader で確認するには</h3>
      <p>保存したPDFをAdobe AcrobatまたはReaderで開き、吹き出しの「コメント」を選びます。</p></>}
      <footer>
        <Button label="キャンセル" onClick={close}>キャンセル</Button>
        {supportsFileShare() && <Button label="アプリを選択" onClick={()=>save({includeHistory:include,share:true})}>
          <Share2/>アプリを選択</Button>}
        <Button label="PDFをダウンロード" className="primary" onClick={()=>save({includeHistory:include})}>
          <Download/>ダウンロード</Button>
      </footer>
    </div>
  </Modal>
}
