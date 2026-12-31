import { ImagePosition } from './ImagePosition'
import { useEffect, useRef, useState } from 'react'
import {
  Crop, MessageSquare, Strikethrough, Highlighter, RectangleHorizontal, AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowDownToLine, ArrowUpToLine,
  Bold, BookOpen, Check, Columns2, Copy, Eye, EyeOff, FilePlus2, ImagePlus, Layers,
  Link2, Lock, LockOpen, PenLine, Plus, ScanText, Trash2, X
} from 'lucide-react'
import { request } from './backend'
import { kinds } from './changes'
import { Button, Colors, FontPicker, Modal } from './controls'
import { joinBreaks, normalizeText, blankPage, gridDefaults, gridFor, inMM, mm, overflowPage, threads } from './layout'
import { clamp, sizeAt, visibleSize } from './model'
import type { Frame, Grid, Mark, Page, PDFImage, TextMarkup, Tool } from './model'
import type { Load } from './useDocument'

type Numeric = { label:string; value:number; unit?:string; min:number; max:number; integer?:boolean; set:(n:number)=>void }
function Field({label,value,unit='',min,max,integer,set}:Numeric) {
  const [val,setVal]=useState(String(value))
  useEffect(()=>setVal(String(value)),[value])
  function finish() {
    const parsed=Number(val)
    const n=!val.trim() || !Number.isFinite(parsed)?value:
      clamp(integer?Math.round(parsed):Number(parsed.toFixed(2)),min,max)
    setVal(String(n))
    if (n!==value) set(n)
  }
  return <label className="field">{label}
    <span><input type="number" aria-label={label} min={min} max={max} step={integer?1:'any'} value={val}
      onChange={e=>setVal(e.target.value)} onBlur={finish}
      onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}}}/>{unit}</span>
  </label>
}
function GridFields({grid,change,max=45}:{grid:Grid;change:(g:Grid)=>void;max?:number}) {
  return <>
    <div className="dtp-grid">
      <Field label="余白" value={inMM(grid.margin)} min={0} max={max} unit="mm" set={n=>change({...grid,margin:n*mm})}/>
      <Field label="ガイドの段数" value={grid.columns} min={1} max={6} integer set={n=>change({...grid,columns:n})}/>
      <Field label="段の間隔" value={inMM(grid.gutter)} min={0} max={40} unit="mm" set={n=>change({...grid,gutter:n*mm})}/>
      <label className="dtp-check"><input type="checkbox" checked={grid.numbers} onChange={e=>change({...grid,numbers:e.target.checked})}/>ページ番号</label>
    </div>
  </>
}
const papers:Record<string,number[]>={A4:[210,297],A5:[148,210],A3:[297,420],B5:[182,257],B6:[128,182],レター:[215.9,279.4],正方形:[210,210]}
export function NewLayout({start,close}:{start:(load:Load)=>void;close:()=>void}) {
  const [paper,setPaper]=useState('A4')
  const [landscape,setLandscape]=useState(false)
  const [count,setCount]=useState(1)
  const [grid,setGrid]=useState({...gridDefaults,numbers:true})
  const [w,h]=landscape?[...papers[paper]].reverse():papers[paper]
  const size={w:w*mm,h:h*mm}
  const actual=gridFor(size,grid)
  return <Modal title="新規レイアウト" close={close}>
    <div className="new-book">
      <div className="book-preview">
        <div style={{aspectRatio:w+'/'+h,width:Math.min(124,145*w/h),padding:actual.margin/size.w*Math.min(124,145*w/h),gap:actual.gutter/size.w*Math.min(124,145*w/h)}}>
          {Array.from({length:actual.columns},(_,i)=><span key={i}/>)}
          {actual.numbers && <small>01</small>}
        </div>
        {w} × {h} mm
      </div>
      <div className="paper-setup">
        <label>用紙<select value={paper} aria-label="用紙" onChange={e=>setPaper(e.target.value)}>
          {Object.keys(papers).map(k=><option key={k}>{k}</option>)}
        </select></label>
        <label>向き<select aria-label="向き" value={landscape?'横':'縦'} onChange={e=>setLandscape(e.target.value==='横')}>
          <option>縦</option><option>横</option>
        </select></label>
        <Field label="ページ数" min={1} max={100} value={count} integer set={setCount}/>
      </div>
    </div>
    <GridFields grid={grid} change={setGrid}/>
    <footer><Button label="雑誌見本を開く" onClick={()=>start({magazine:true})}><BookOpen/>雑誌見本を開く</Button>
      <span className="fill"/>
      <Button label="作成" className="primary" onClick={()=>start({layout:Array.from({length:count},()=>blankPage(size,actual))})}>作成</Button>
    </footer>
  </Modal>
}

type Formatting = {mark:Mark;patch:(m:Partial<Mark>)=>void}
const presets=[
  {name:'見出し',face:'mincho',size:32,leading:135,tracking:40},
  {name:'小見出し',face:'gothic',size:17,leading:150,tracking:50},
  {name:'本文',face:'mincho',size:11,leading:170,tracking:0},
  {name:'注釈',face:'gothic',size:8.5,leading:150,tracking:20},
]
function Typography({mark:m,patch}:Formatting) {
  const f=m.frame!
  const update=(changes:Partial<Frame>)=>patch({frame:{...f,...changes}})
  return <>
    <div className="preset group">
      {presets.map(({name,face,leading,size,tracking})=>
        <Button key={name} label={name} active={m.face===face && m.size===size && f.leading===leading && f.tracking===tracking}
          onClick={()=>patch({face,size,frame:{...f,leading,tracking}})}>{name}</Button>)}
    </div>
    <div className="group face-row"><FontPicker face={m.face} sample={m.text??''} change={face=>patch({face})}/>
      <Button label="太字" active={m.bold} onClick={()=>patch({bold:!m.bold})}><Bold/></Button></div>
    <div className="dtp-grid">
      <Field label="文字サイズ" min={3} max={300} unit="pt" value={m.size} set={size=>patch({size})}/>
      <Field label="行送り" min={100} max={400} unit="%" value={f.leading} set={leading=>update({leading})}/>
      <Field label="字間" min={-80} max={1000} unit="‰" value={f.tracking} set={tracking=>update({tracking})}/>
      <div className="alignment">
        {([['left','左揃え',AlignLeft],['center','中央揃え',AlignCenter],['right','右揃え',AlignRight],['justify','両端揃え',AlignJustify]] as const)
          .map(([align,name,Icon])=><Button key={align} label={name} active={f.align===align} onClick={()=>update({align})}><Icon/></Button>)}
      </div>
      <Field label="段数" value={f.columns} min={1} max={6} integer set={columns=>update({columns})}/>
      <Field label="段間" value={inMM(f.gutter)} unit="mm" min={0} max={40} set={n=>update({gutter:n*mm})}/>
    </div>
    {f.columns>1 && <label className="dtp-check balance"><input type="checkbox" checked={!!f.balance}
      onChange={e=>update({balance:e.target.checked})}/>最終段まで高さをそろえる</label>}
    <Colors color={m.color} change={color=>patch({color})}/>
  </>
}

export function StoryDialog({mark,existing,close,apply}:{mark:Mark;existing:boolean;close:()=>void;apply:(mark:Mark)=>void}) {
  const [draft,setDraft]=useState(mark)
  const [warning,setWarning]=useState('')
  const [pending,setPending]=useState(false)
  const text=draft.text??''
  async function finish() {
    if (!text.trim() || pending) return
    setPending(true)
    try {
      const content=normalizeText(text)
      const bad=await request('missingGlyph',{face:draft.face,text:content})
      if (bad) setWarning('「'+bad+'」はこの書体にありません。文字か書体を変更してください。')
      else apply({...draft,text:content})
    } catch {setWarning('書体の確認に失敗しました。')}
    finally {setPending(false)}
  }
  return <Modal title={existing?'原稿を編集':'テキストフレームを作成'} close={close}>
    <div className="story-dialog">
      <div><textarea aria-label="原稿" value={text} placeholder="原稿を入力または貼り付け" maxLength={100000}
        style={{fontFamily:draft.face}} onChange={e=>{setDraft({...draft,text:e.target.value});setWarning('')}}
        onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing && (e.ctrlKey||e.metaKey)) void finish()}}/>
        <small>{Array.from(text).length.toLocaleString()} 文字　·　連結した枠では原稿全体を編集します。</small></div>
      <div className="story-format"><Typography mark={draft} patch={p=>{setDraft({...draft,...p});setWarning('')}}/></div>
    </div>
    {warning && <p className="warning">{warning}</p>}
    <footer>{text.includes('\n') && <Button label="改行をつなぐ" onClick={()=>setDraft({...draft,text:joinBreaks(text)})}>改行をつなぐ</Button>}
      <span className="fill"/><Button label="キャンセル" onClick={close}>キャンセル</Button>
      <Button label={existing?'適用':'配置'} className="primary" disabled={!text.trim()||pending} onClick={()=>void finish()}>{existing?'適用':'配置'}</Button>
    </footer>
  </Modal>
}

function Geometry({page,mark:m,patch}:Formatting & {page:Page}) {
  const {w,h}=sizeAt(page,m.turn)
  const axis=(key:'x'|'y'|'w'|'h',label:string,max:number)=>{
    const dim=key==='w'||key==='h'
    return <Field label={label} unit="mm" min={dim?.1:0} max={Math.max(0,Math.floor(max/mm*100)/100)}
      value={inMM(m[key])} set={n=>patch({[key]:n*mm})}/>
  }
  return <div className="dtp-grid">
    {m.kind!=='image' && <>{axis('x','X',w-m.w)}{axis('y','Y',h-m.h)}</>}
    {(m.kind==='text' || m.kind==='image') && axis('w','幅',w-m.x)}
    {(m.frame || m.kind==='image') && axis('h','高さ',h-m.y)}
  </div>
}
type Inspector = {
  page:Page; pages:Page[]; mark?:Mark; guides:boolean; tool:Tool; forms:boolean
  photo?:PDFImage;selectImage:(item:PDFImage)=>void
  source:boolean; comment:()=>void; markup:(kind:TextMarkup)=>void
  close:()=>void; newBook:()=>void; sample:()=>void; toggle:()=>void; choose:(tool:Tool)=>void
  patch:(p:Partial<Mark>)=>void; setGrid:(g:Grid,all?:boolean)=>void
  duplicate:()=>void; remove:()=>void; edit:()=>void; extend:()=>void; move:(front:boolean)=>void
  select:(m?:Mark)=>void; goOverflow:()=>void; project:()=>void; idml:()=>void
}
export function LayoutPanel(props:Inspector) {
  const {page,pages,mark:m,guides,tool,photo,choose,patch,setGrid,select}=props
  const size=visibleSize(page),grid=gridFor(size,page.grid)
  const index=pages.indexOf(page)
  const story=m?.frame?threads(pages).get(m.frame.thread):undefined
  const over=overflowPage(pages)
  const disabled=m?.locked
  const [images,setImages]=useState<PDFImage[]>([])
  useEffect(()=>{
    setImages([])
    if (!page.source) return
    let stale=false
    void request('images',{source:page.source,index:page.index}).then(list=>{
      if (!stale) setImages(list)
    }).catch(()=>{})
    return ()=>{stale=true}
  },[page.source,page.index])
  const panel=useRef<HTMLDivElement>(null)
  useEffect(()=>{panel.current?.scrollTo(0,0)},[m?.id])
  return <aside aria-label="レイアウトパネル" className="layout-panel">
    <header><h2>レイアウト</h2><span className="fill"/>
      <Button label="ガイドを表示" active={guides} onClick={props.toggle}>{guides?<Eye/>:<EyeOff/>}ガイド</Button>
      <Button label="レイアウトを閉じる" onClick={props.close}><X/></Button>
    </header>
    <div className="layout-scroll" ref={panel}>
      <section className="layout-actions">
        <Button label="テキストフレーム" active={tool==='frame'} onClick={()=>choose(tool==='frame'?'select':'frame')}>
          <ScanText/>テキストフレーム</Button>
        <Button label="画像を配置" onClick={()=>choose('image')}><ImagePlus/>画像</Button>
      </section>
      {over>=0 && <button type="button" className="overset" onClick={props.goOverflow}>
        <span>+</span>{over+1} ページに収まらない原稿があります</button>}
      {!m && <>
        <section>
          <h3><Columns2/>ページ設定<span className="fill"/><small>{inMM(size.w)} × {inMM(size.h)} mm</small></h3>
          <GridFields grid={grid} max={inMM(Math.min(size.w,size.h)*.4)} change={g=>setGrid(g)}/>
          <Button className="bordered" label="すべてのページに適用" disabled={pages.length<2} onClick={()=>setGrid(grid,true)}>すべてのページに適用</Button>
        </section>
        <section className="create-options">
          <Button label="新規レイアウト" onClick={props.newBook}><FilePlus2/>新規レイアウト</Button>
          <Button label="雑誌見本を開く" onClick={props.sample}><BookOpen/>雑誌見本を開く</Button>
        </section>
      </>}
      {m && <section key={m.id} className="object-inspector">
        <h3>{photo?'PDF内の画像':m.frame?'テキストフレーム':kinds[m.kind]}
          <span className="fill"/>
          {!photo && !props.source && !m.anchor && <Button label={m.locked?'ロックを解除':'ロック'} active={!!m.locked} onClick={()=>patch({locked:!m.locked})}>{m.locked?<Lock/>:<LockOpen/>}</Button>}
          {!photo && !m.anchor && <Button label="オブジェクトを複製" onClick={props.duplicate}><Copy/></Button>}
          {!photo && <Button label="オブジェクトを削除" className="trash" disabled={disabled} onClick={props.remove}><Trash2/></Button>}
          <Button label="ページ設定に戻る" onClick={()=>select()}><X/></Button>
        </h3>
        {m.locked?<p>ロックを解除すると編集できます。</p>:<>
          {m.kind==='text' && <Button label={m.frame?'原稿を編集':'テキストを編集'} className="bordered" onClick={props.edit}>
            <PenLine/>{m.frame?'原稿を編集':'テキストを編集'}
            {story && <small>{Array.from(m.text??'').length} 文字</small>}</Button>}
          {m.frame && <>
            <Typography mark={m} patch={patch}/>
            <div className="thread">
              <span>{story!.length>1?'連結 '+(story!.findIndex(v=>v.id===m.id)+1)+' / '+story!.length:'単独の枠'}</span>
              {!!m.overflow && <b>残り {m.overflow} 文字</b>}
              <Button label="次ページに連結" disabled={story!.at(-1)!==m || (props.forms && index===pages.length-1)} onClick={props.extend}>
                <Link2/>次ページへ</Button>
            </div>
          </>}
          {m.kind==='image' && <ImagePosition page={page} mark={m} item={photo} move={p=>patch({x:p.x,y:p.y})}/>}
          {m.kind==='image' && (!photo || photo.full) && <Button label="トリミング" className="bordered" onClick={props.edit}><Crop/>トリミング</Button>}
          {m.kind==='image' && !photo && <div className="group preset">
            <Button label="枠を埋める" active={m.fit==='cover'} onClick={()=>patch({fit:'cover'})}>枠を埋める</Button>
            <Button label="全体を表示" active={m.fit==='contain'} onClick={()=>patch({fit:'contain'})}>全体を表示</Button>
          </div>}
          {m.kind==='text' && <Button label="文章にコメント" className="bordered" onClick={props.comment}><MessageSquare/>文章にコメント</Button>}
          {m.kind==='text' && <div className="group frame-marks">
            <Button label="枠内に蛍光ペン" onClick={()=>props.markup('highlight')}><Highlighter/>蛍光ペン</Button>
            <Button label="枠内に取り消し線" onClick={()=>props.markup('strike')}><Strikethrough/>取り消し線</Button>
            <Button label="枠内を黒塗り" onClick={()=>props.markup('redact')}><RectangleHorizontal fill="currentColor"/>黒塗り</Button>
          </div>}
          {!photo && !m.anchor && <Geometry page={page} mark={m} patch={patch}/>}
          {!photo && !props.source && m.kind!=='redact' && <div className="group order">
            <Button label="最前面へ" disabled={page.marks.at(-1)===m} onClick={()=>props.move(true)}><ArrowUpToLine/>最前面へ</Button>
            <Button label="最背面へ" disabled={page.marks[0]===m} onClick={()=>props.move(false)}><ArrowDownToLine/>最背面へ</Button>
          </div>}
        </>}
      </section>}
      <section className="layer-list">
        <h3><Layers/>重なり順 <small>{index+1} ページ</small><span className="fill"/><span className="count">{page.marks.length+images.length}</span></h3>
        {!images.length && page.marks.length===0 && <p>テキストフレームを選び、用紙をドラッグして原稿を配置します。クリックすると余白の内側いっぱいに広がります。</p>}
        {page.marks.slice().reverse().map((layer,i)=><button key={layer.id}
          aria-label={'レイヤー '+(page.marks.length-i)+' · '+(layer.rows?.find(r=>r.text)?.text || layer.text || kinds[layer.kind]).slice(0,80)}
          aria-pressed={layer===m} onClick={()=>select(layer)}>
          {layer.kind==='image'?<img src={layer.image} alt=""/>:layer.kind==='text'?<ScanText/>:<span style={{background:layer.color}}/>}
          <span>{layer.rows?.find(r=>r.text)?.text || layer.text || kinds[layer.kind]}</span>
          {layer.locked && <Lock/>}{!!layer.overflow && <Plus className="danger"/>}
        </button>)}
        {images.slice().reverse().map((item,i)=><button key={'photo-'+item.key} aria-pressed={photo?.key===item.key}
          onClick={()=>props.selectImage(item)}>
          <ImagePlus/><span>PDF内の画像 {images.length-i}</span>
          <small>{inMM(item.rect[2]-item.rect[0])} × {inMM(item.rect[3]-item.rect[1])} mm</small>
        </button>)}
      </section>
    </div>
    <footer>
      <span className={over<0?'preflight':'preflight danger'}>{over<0?<Check/>:<Plus/>}{over<0?'原稿のあふれなし':'原稿のあふれあり'}</span>
      <Button label="編集用に保存" onClick={props.project}>編集用保存</Button>
      <Button label="InDesign用に書き出す" onClick={props.idml}>IDML</Button>
    </footer>
  </aside>
}
