import { native } from './native'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle, Bookmark, Check, Pencil, CircleCheck, LoaderCircle, Download, FilePlus2, Files, FileText, FolderOpen, History, Plus, RectangleHorizontal, RotateCcw, Trash2, X } from 'lucide-react'
import { Button, Modal } from './controls'
import type { useDocument } from './useDocument'
import { hasRedactions } from './model'
import { dirtyBook, recentLimit } from './tabs'
import type { Tab, TabView } from './tabs'
import { listCopies, readCopy, removeCopy, storeCopy } from './tabCopies'
import type { Copy } from './tabCopies'

type Workspace=ReturnType<typeof useDocument>
type Props={app:Workspace;pick:()=>void;list:()=>void}

function labels(tabs:Tab[]) {
  const used=new Set<string>()
  return tabs.map(({book:{name}})=>{
    let label=name,count=1
    while (used.has(label)) label=name+' ('+(++count)+')'
    used.add(label)
    return label
  })
}

export function DocumentTabs({app,pick,list,rename}:Props & {rename:()=>void}) {
  const strip=useRef<HTMLDivElement>(null)
  const names=labels(app.tabs)
  useLayoutEffect(()=>{
    const row=strip.current, tab=row?.querySelector('.is-current')
    if (!row || !tab) return
    const reveal=()=>tab.scrollIntoView({block:'nearest',inline:'nearest'})
    reveal()
    // The available width also changes when a badge appears or a tab name grows.
    const observer=new ResizeObserver(reveal)
    observer.observe(row)
    for (const child of row.children) observer.observe(child)
    return ()=>observer.disconnect()
  },[app.active?.id,app.active?.book.name,app.tabs.length])
  return <nav className="tab-bar" aria-label="文書タブ">
    <div ref={strip} className="document-tabs" role="tablist" aria-label="開いている文書"
      onWheel={e=>{if (!e.ctrlKey && !e.deltaX) e.currentTarget.scrollLeft+=e.deltaY}}>
      {app.tabs.map((tab,i)=>{
        const current=app.active===tab,dirty=dirtyBook(tab.book)
        const name=names[i],title=name+'.pdf'+(dirty?' （未保存）':'')
        return <div key={tab.id} className={'document-tab'+(current?' is-current filename':'')} role="presentation"
          onAuxClick={e=>{if (e.button===1) app.closeTab(tab)}}>
          <button role="tab" aria-selected={current} tabIndex={current?0:-1} aria-controls="document-panel"
            id={'tab-'+tab.id} aria-label={name+'.pdf'} aria-description={dirty?'ファイルに未保存の変更あり':undefined} title={title} onClick={()=>app.activate(tab)}
            onKeyDown={e=>{
              const n=app.tabs.length
              const next=({ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1} as Record<string,number>)[e.key]
              if (next===undefined && e.key!=='Delete') return
              e.preventDefault();e.stopPropagation()
              if (e.key==='Delete') app.closeTab(tab)
              else {
                app.activate(app.tabs[next])
                strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus()
              }
            }}>
            <FileText/><span>{name}.pdf</span>{dirty && <b className="unsaved" aria-label="未保存"/>}
          </button>
          {current && <Button className="rename-tab" label="ファイル名を変更" onClick={rename}><Pencil/></Button>}
          <Button className="close-tab" label={name+' のタブを閉じる'} onClick={()=>app.closeTab(tab)}><X/></Button>
        </div>
      })}
    </div>
    <Button className="add-tab" label="新しいタブで開く" onClick={pick}><Plus/></Button>
    <Button className="list-tabs" label="タブ一覧" title="タブ一覧・最近閉じたタブ・保存したタブ" onClick={list}>
      <Files/><span>タブ一覧</span>{app.tabs.length>1 && <b>{app.tabs.length}</b>}
    </Button>
    <span className="fill"/>
    {app.redacted && <div className="redaction-badge" title="PDF保存時は全ページを画像化。編集用ファイルと自動復元データには元の内容が残ります。">
      <RectangleHorizontal/>黒塗り<span>· PDFは全ページ画像化</span></div>}
    {app.session.state!=='starting' && app.session.enabled && !app.session.warning &&
      <span className="auto-state" title="次回起動時にタブを復元します。ファイルの保存は「PDFを保存」から行ってください。">
        {app.session.state==='saving'?<><LoaderCircle/>復元用に保存中</>:<><CircleCheck/>復元用に保存済み</>}
      </span>}
    {app.session.warning && <Button className="auto-error" label="タブの自動保存を確認" title={app.session.warning} onClick={list}>
      <AlertTriangle/><span>自動保存を確認</span></Button>}
  </nav>
}

export function NoDocument({app,pick,list}:Props) {
  return <div className="no-document">
    <Files/><h2>文書を開く</h2>
    <p>PDFや .folio をここにドロップして、タブに追加できます。</p>
    <div className="group">
      <Button label="ファイルを選択" className="primary" onClick={pick}><FolderOpen/>ファイルを選択</Button>
      <Button label="白紙から作成" onClick={()=>void app.open({blank:true})}><FilePlus2/>白紙から作成</Button>
    </div>
    {!!app.closed.length && <div className="closed-preview">
      <h3>最近閉じたタブ</h3>
      {app.closed.slice(0,3).map(tab=><button key={tab.id} onClick={()=>app.reopen(tab)}>
        <RotateCcw/><span>{tab.book.name}.pdf</span><small>{tab.view.position.index+1} ページ目</small>
      </button>)}
    </div>}
    <Button label="保存したタブを表示" onClick={list}><Bookmark/>保存したタブを表示</Button>
  </div>
}

export function ConfirmClose({app,tab}:{app:Workspace;tab:Tab}) {
  return <Modal title="保存していない変更があります" close={app.cancelClose}>
    <p className="tab-confirm">「{labels(app.tabs)[app.tabs.indexOf(tab)]}.pdf」の変更を保存してからタブを閉じますか？</p>
    {hasRedactions(tab.book.current.pages) && <p className="warning">黒塗り前の文字・画像は編集用ファイルに残ります。</p>}
    <p>編集用ファイル（.folio）には、原稿やコメントのほか、変更履歴にある削除済みの文章や編集者名も含まれます。</p>
    <footer className="close-tab-actions">
      <Button label="変更を破棄して閉じる" className="danger" onClick={()=>app.closeTab(tab,'discard')}>変更を破棄</Button>
      <span className="fill"/><Button label="キャンセル" onClick={app.cancelClose}>キャンセル</Button>
      <Button label="編集用に保存して閉じる" className="primary" onClick={()=>void app.projectSave(tab)}>
        <Download/>保存して閉じる</Button>
    </footer>
  </Modal>
}

const date=new Intl.DateTimeFormat('ja-JP',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
export function TabList({app,capture,close}:{app:Workspace;capture:()=>TabView;close:()=>void}) {
  const [copies,setCopies]=useState<Copy[]>([])
  const [working,setWorking]=useState(false)
  const [ready,setReady]=useState(false)
  const [failure,setFailure]=useState('')
  const [notice,setNotice]=useState('')
  const [deleting,setDeleting]=useState<Copy>()
  const [clearing,setClearing]=useState(false)
  const names=labels(app.tabs)
  useEffect(()=>{
    let live=true
    listCopies().then(entries=>{if (live) {setCopies(entries);setReady(true)}})
      .catch(()=>{if (live) setFailure(native?'アプリの保存領域を利用できません。':'このブラウザでは文書の保存領域を利用できません。')})
    return ()=>{live=false}
  },[])
  async function run(action:()=>Promise<void>) {
    setFailure('');setNotice('');setWorking(true)
    try { await action() }
    catch(e) {
      setFailure(e instanceof Error && /[ぁ-んァ-ヶ一-龠]/.test(e.message)?e.message:
        '保存領域を利用できません。設定と空き容量を確認してください。')
    } finally { setWorking(false) }
  }
  async function remember() {
    if (!app.active) return
    const entry=await storeCopy(app.book,capture())
    setCopies([entry,...copies])
    setNotice(native?'アプリにコピーを保存しました。':'このブラウザにコピーを保存しました。')
  }
  async function forget(entry:Copy) {
    await removeCopy(entry.id)
    setCopies(copies.filter(c=>c.id!==entry.id))
  }
  async function restore(copy:Copy) {
    const config=await readCopy(copy)
    close()
    await app.open(config)
  }
  return <Modal title="タブ一覧" close={()=>{if (!working) close()}}>
    <div className="tab-library" aria-busy={working}>
      <section className="auto-setting">
        <label>次回起動時にタブを復元
          <button role="switch" aria-label="次回起動時にタブを復元" aria-checked={app.session.enabled}
            disabled={working||app.session.state==='unavailable'} onClick={app.session.toggle}><span/></button>
        </label>
        {app.session.warning && <p className="warning" role="alert">{app.session.warning}</p>}
        {app.session.state==='failed' && <Button label="復元用に再保存" onClick={app.session.retry}>復元用に再保存</Button>}
        {app.session.enabled?<p>開いている文書・変更履歴・使用中の追加書体を{native?'このPC':'このブラウザ'}に保存します。オフにすると自動保存分を削除します。</p>:
          !app.session.warning && <p>自動保存はオフです。手動で保存したコピーは下の一覧から開けます。</p>}
      </section>
      {!!app.tabs.length && <section>
        <h3><Files/>開いているタブ<span className="count">{app.tabs.length}</span></h3>
        <div className="tab-entries">
          {app.tabs.map((tab,i)=><button key={tab.id} title={names[i]+'.pdf'} aria-current={tab===app.active} disabled={working}
            onClick={()=>{close();app.activate(tab)}}>
            {tab===app.active?<Check/>:<FileText/>}<span>{names[i]}.pdf</span>
            {dirtyBook(tab.book) && <b className="unsaved" title="未保存"/>}
            <small>{tab.book.current.pages.length} ページ</small>
          </button>)}
        </div>
      </section>}
      <section>
        <h3><History/>最近閉じたタブ<span className="fill"/>
          {!!app.closed.length && <button className="clear" disabled={working} onClick={()=>setClearing(true)}>一覧を消去</button>}
        </h3>
        {app.closed.length?<div className="tab-entries">
          {app.closed.map(tab=><button key={tab.id} title={tab.book.name+'.pdf'} disabled={working} onClick={()=>{close();app.reopen(tab)}}>
            <RotateCcw/><span>{tab.book.name}.pdf</span><small>{tab.view.position.index+1} ページ目</small>
          </button>)}
        </div>:<p>Folioを開いている間、直近{recentLimit}件のタブを開き直せます。</p>}
      </section>
      <section>
        <h3><Bookmark/>{native?'アプリ':'ブラウザ'}に保存したタブ</h3>
        {app.active && <div className="remember">
          <p>今の文書を手動で保存します。タブを閉じた後も、この時点の文書と変更履歴が残ります。</p>
          {app.redacted && <p className="warning">黒塗り前の内容も保存されます。</p>}
          <Button label={native?'このタブをアプリに保存':'このタブをブラウザに保存'} disabled={!ready||working} onClick={()=>void run(remember)}>
            <Plus/>このタブを{native?'アプリ':'ブラウザ'}に保存</Button>
        </div>}
        {working && <p role="status">処理しています…</p>}
        {notice && <p className="copied" role="status"><Check/>{notice}</p>}
        {failure && <p className="warning" role="alert">{failure}</p>}
        {copies.length>0 && <div className="tab-entries copies">
          {copies.map(c=><div className="group" key={c.id}>
            <button disabled={working} title={c.name+'.pdf'} onClick={()=>void run(()=>restore(c))}>
              <FileText/><span>{c.name}.pdf<small>{date.format(c.time)}　·　{c.view.position.index+1} / {c.count} ページ</small></span>
            </button>
            <Button className="trash" label={c.name+' の保存したコピーを削除'} disabled={working} onClick={()=>setDeleting(c)}>
              <Trash2/></Button>
          </div>)}
        </div>}
        <p>手動のコピーは自動更新されません。{native?'アプリのデータ':'ブラウザのデータ'}を消去すると復元用データとコピーも消えます。大切な文書はファイルにも保存してください。</p>
      </section>
    </div>
    {(deleting||clearing) && <Modal title={deleting?'保存したコピーを削除しますか？':'最近閉じたタブを消去しますか？'}
      close={()=>{setDeleting(undefined);setClearing(false)}}>
      <p className="tab-confirm">{deleting?'「'+deleting.name+'.pdf」の保存したコピーを削除します。':'最近閉じたタブは開き直せなくなります。'}
        開いているタブとダウンロード済みのファイルは残ります。</p>
      <footer>
        <Button label="キャンセル" onClick={()=>{setDeleting(undefined);setClearing(false)}}>キャンセル</Button>
        <Button label="削除" className="primary" onClick={()=>{
          if (deleting) {setDeleting(undefined);void run(()=>forget(deleting))}
          else {setClearing(false);app.clearClosed()}
        }}>削除</Button>
      </footer>
    </Modal>}
  </Modal>
}
