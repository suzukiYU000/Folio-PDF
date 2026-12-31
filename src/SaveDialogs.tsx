import { native } from './native'
import { useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { addTypeface, download } from './backend'
import { Button, Modal } from './controls'
import { library } from './faces'
import { overflowPage } from './layout'
import { designPackage } from './idml'
import { hasRedactions } from './model'
import type { Page } from './model'
import type { Load } from './useDocument'

export function MissingFaces({load,cancel,retry}:{load:Load;cancel:()=>void;retry:()=>void}) {
  const project=load.project!
  const file=useRef<HTMLInputElement>(null)
  const [status,setStatus]=useState('')
  const [pending,setPending]=useState(false)
  const missing=project.faces.filter(id=>!library.has(id))
  async function loadFonts(files:File[]) {
    setPending(true)
    try {
      for (const f of files) await addTypeface(f)
      setStatus('同じ名前でもバージョンが違うと使えない場合があります。')
    } catch {setStatus('フォントを読み込めません。編集時と同じ .ttf を指定してください。')}
    finally {setPending(false)}
  }
  return <Modal title="追加のフォントが必要です" close={cancel}>
    <p>この文書を作成したときのフォントファイルを選択してください。</p>
    <ul>{missing.map(id=><li key={id}>{project.names[id]}</li>)}</ul>
    <input type="file" ref={file} aria-label="不足しているフォント" multiple accept=".ttf" hidden onChange={e=>{
      const files=Array.from(e.target.files??[]); e.target.value=''
      if (files.length) void loadFonts(files)
    }}/>
    {status && !!missing.length && <p>{status}</p>}
    <footer>
      <Button label="フォントを追加" onClick={()=>file.current?.click()} disabled={pending}><Upload/>フォントを追加</Button>
      <Button label="編集を再開" className="primary" disabled={pending || !!missing.length} onClick={retry}>編集を再開</Button>
    </footer>
  </Modal>
}
export function ProjectSave({close,save}:{close:()=>void;save:()=>void}) {
  return <Modal title="編集用に保存" close={close}>
    <p>原稿・画像・ページ・枠の連結を .folio ファイルにまとめます。次回は「開く」でこのファイルを選びます。追加したフォントは再度読み込んでください。</p>
    <p className="warning">黒塗り前の内容、変更履歴、削除した文章や編集者名も残ります。共有用には「PDFを保存」を使ってください。</p>
    <footer><Button label="キャンセル" onClick={close}>キャンセル</Button>
      <Button className="primary" label="編集用ファイルを保存" onClick={save}><Download/>.folio を保存</Button></footer>
  </Modal>
}

export function InDesignSave({pages,name,close}:{pages:Page[];name:string;close:()=>void}) {
  const [working,setWorking]=useState(false)
  const [error,setError]=useState('')
  const over=overflowPage(pages)
  async function save() {
    setWorking(true);setError('')
    try {
      const bytes=await designPackage(pages)
      if (native) {
        if (!await native.save(bytes,name+'_InDesign.zip')) return
      } else download(bytes,name+'_InDesign.zip','application/zip')
      close()
    } catch (e) {
      setError(e instanceof Error && /[ぁ-龠]/.test(e.message)?e.message:'書き出せません。書体や画像をご確認ください。')
    } finally {setWorking(false)}
  }
  return <Modal title="InDesign用に書き出す（試験版）" close={()=>{if(!working)close()}}>
    <p>ZIPを展開してから「Layout.idml」を開きます。テキストフレームと配置した画像を引き継ぎます。照合用のPDF、画像と使用した内蔵書体を同梱します。</p>
    {hasRedactions(pages)?<p className="warning">黒塗りを含むため全ページを画像化します。編集可能な原稿・元画像・コメント・履歴は含めません。</p>:
      <p>元のPDFと描画は背景画像にまとめます。Folioの変更履歴は除き、通常のコメントは照合用PDFに残します。追加書体は別途ご用意ください。</p>}
    <p className="warning">InDesign実機での動作は未確認です。改行・字間・画像リンク・重なり順を照合してください。</p>
    {over>=0 && <p className="warning">{over+1} ページの原稿があふれています。枠を広げるか、次のページに連結してください。</p>}
    {error && <p className="warning">{error}</p>}
    <footer><Button label="キャンセル" disabled={working} onClick={close}>キャンセル</Button>
      <Button label="IDML一式を保存" className="primary" onClick={()=>void save()} disabled={working||over>=0}>
        <Download/>{working?'書き出しています…':'IDML一式を保存'}</Button></footer>
  </Modal>
}
