import { native } from './native'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, PointerEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlignCenter, AlignLeft, AlignJustify, AlignRight, Bold, Check, ChevronDown, Download, Eraser, Palette, Trash2, Undo2, Upload, X, Files, History, Image, MousePointer2, Highlighter, Columns2, Sparkles, Keyboard, PanelLeft, Info } from 'lucide-react'
import type { Point } from 'mupdf'
import { clamp, defaults, normalize, palette, parseRange, pathBounds, sizeAt, uid } from './model'
import { flowText, inMM, joinBreaks, mm, naturalWidth, normalizeText } from './layout'
import { noteBox } from './selection'
import type { Mark, Style, TextLine } from './model'
import type { TextDraft } from './Sheet'
import { familyName, library } from './faces'
import type { Typeface } from './faces'
import { notices, request, addTypeface, previewFace, loadTypeface } from './backend'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }
export function Button({ label, active, children, className='', ...props }: ButtonProps) {
  return <button type="button" className={'btn '+className+(active?' active':'')} title={label}
    aria-label={label} aria-pressed={active} {...props}>{children}</button>
}

export function Menu({ children, align='left', trigger, ...options }:
  ButtonProps & { align?: 'left'|'right'; trigger: ReactNode }) {
  const [pos,setPos] = useState<{top:number;left:number}>()
  const panel = useRef<HTMLDivElement>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (!pos || !panel.current || !anchor.current) return
    const b = anchor.current.getBoundingClientRect(), r = panel.current.getBoundingClientRect()
    const left = clamp(align==='right'?b.right-r.width:b.left,8,innerWidth-r.width-8)
    const top = b.bottom+6+r.height>innerHeight ? Math.max(6,b.top-r.height-6) : b.bottom+6
    if (left!==pos.left || top!==pos.top) setPos({top,left})
  },[pos,align])
  useEffect(() => {
    if (!pos) return
    const close = () => setPos(undefined)
    function outside(e: Event) {
      const t = e.target as Node
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) close()
    }
    function keys(e:KeyboardEvent) { if (e.key==='Escape') close() }
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('scroll',outside,true)
    document.addEventListener('keydown',keys)
    window.addEventListener('resize',close)
    return () => {
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('scroll',outside,true)
      document.removeEventListener('keydown',keys)
      window.removeEventListener('resize',close)
    }
  },[pos])
  return <span className="menu-anchor" ref={anchor}>
    <Button {...options} aria-haspopup="menu" aria-expanded={!!pos}
      onClick={()=>setPos(pos ? undefined : { top:0,left:0 })}>{trigger}</Button>
    {pos && createPortal(<div ref={panel} className="popup" role="menu" style={pos}
      onClick={e=>{ if ((e.target as Element).closest('button')) setPos(undefined) }}>{children}</div>,document.body)}
  </span>
}

export function Modal({ title, close, children }: { title:string; close:()=>void; children:ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const dialog = ref.current!
    dialog.showModal()
    const input = dialog.querySelector('textarea,input[type=text]') as HTMLTextAreaElement | null
    if (input) { input.focus(); input.select() }
    return ()=>dialog.close()
  },[])
  return <dialog ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();e.stopPropagation();close()}}>
    <header><h2>{title}</h2><Button label="閉じる" onClick={close}><X/></Button></header>
    {children}
  </dialog>
}

export function Colors({ color, change }: { color:string; change:(hex:string)=>void }) {
  return <div className="colors">
    {palette.map((hex,i)=><button key={hex} type="button" aria-label={['黒','白','赤','オレンジ','黄','緑','青','紫'][i]}
      className={color===hex?'swatch picked':'swatch'} onClick={()=>change(hex)} style={{background:hex}}/>)}
    <label className="custom-color" title="色を指定">
      <Palette/><input aria-label="色を指定" type="color" value={color} onChange={e=>change(e.target.value)}/>
    </label>
  </div>
}

function Specimen({font,active,sample,choose}:{font:Typeface;active:boolean;sample:string;choose:()=>void}) {
  const ref=useRef<HTMLButtonElement>(null)
  const [status,setStatus]=useState('loading')
  useEffect(()=>{
    const observer=new IntersectionObserver(([item])=>{
      if (item.isIntersecting) {
        observer.disconnect()
        previewFace(font.id).then(()=>setStatus('ready')).catch(()=>setStatus('error'))
      }
    },{rootMargin:'100px'})
    observer.observe(ref.current!)
    return ()=>observer.disconnect()
  },[font.id])
  const latin=font.group==='欧文'
  const text=sample.trim() && (!latin || !/[^\x00-\xff]/.test(sample)) ? sample :
    latin?'Mountain Light  123':'山と水のあいだ  あア永'
  return <button type="button" ref={ref} className="specimen" aria-pressed={active} aria-label={font.family} onClick={choose}>
    <span>{font.family}<small>{font.tag}</small>{active && <Check/>}</span>
    <strong style={{fontFamily:font.id,opacity:status==='loading'?.2:1}}>
      {status==='error'?'読み込みに失敗しました':text}</strong>
  </button>
}

export function FontPicker({face,sample,change}:{face:string;sample:string;change:(face:string)=>void}) {
  const [show,setShow]=useState(false)
  const [query,setQuery]=useState('')
  const [group,setGroup]=useState('すべて')
  const [specimen,setSpecimen]=useState('')
  const [loading,setLoading]=useState(false)
  const [message,setMessage]=useState('')
  const input=useRef<HTMLInputElement>(null)
  const visible=Array.from(library.values()).filter(f=>
    (group==='すべて'||group===f.group) &&
    (f.family+f.tag+f.id).toLowerCase().includes(query.trim().toLowerCase()))
  async function run(work:()=>Promise<void>) {
    setLoading(true);setMessage('')
    try {await work()}
    catch (e) {setMessage(e instanceof Error && /[ぁ-龠]/.test(e.message)?e.message:'書体を読み込めません。別の .ttf をお試しください。')}
    finally {setLoading(false)}
  }
  function choose(id:string) {
    void run(async()=>{await loadTypeface(id);change(id);setShow(false)})
  }
  return <>
    <Button className="font-button" label="書体を選択" onClick={()=>{
      setQuery('');setMessage('');setSpecimen(Array.from(sample.trim().split('\n')[0]).slice(0,18).join(''))
      setGroup('すべて');setShow(true)
    }}><span>{familyName(face)}</span><ChevronDown className="small"/></Button>
    {show && createPortal(<Modal title="フォントライブラリ" close={()=>setShow(false)}>
      <div className="font-library">
        <div className="font-search">
          <input type="text" aria-label="書体を検索" placeholder="書体名・種類で検索" value={query} onChange={e=>setQuery(e.target.value)}/>
          <input aria-label="見本文字" maxLength={40} placeholder="見本文字を入力" value={specimen} onChange={e=>setSpecimen(e.target.value)}/>
        </div>
        <div className="font-tabs group">
          {['すべて','日本語','欧文','追加'].map(name=>
            <Button key={name} active={name===group} label={name} onClick={()=>setGroup(name)}>{name}</Button>)}
          <span className="fill"/><small>{visible.length} 書体</small>
        </div>
        <div className="specimens" key={group+query} inert={loading}>
          {visible.map(f=><Specimen key={f.id} font={f} active={face===f.id} sample={specimen} choose={()=>choose(f.id)}/>)}
          {!visible.length && <p>{group==='追加'?'手元の .ttf ファイルを追加できます。':'一致する書体がありません。'}</p>}
        </div>
        <input hidden multiple type="file" ref={input} aria-label="フォントファイル" accept=".ttf" onChange={e=>{
          const files=Array.from(e.target.files??[])
          e.target.value=''
          if (files.length) void run(async()=>{
            for (const file of files) {
              await addTypeface(file)
              setQuery('');setGroup('追加')
            }
          })
        }}/>
        <div className="font-import">
          <Button label="フォントを追加" disabled={loading} onClick={()=>input.current?.click()}><Upload/>フォントを追加</Button>
          <small>PDFへの埋め込みが許可された .ttf を選んでください。自動復元がオンの場合、使用した書体は{native?'このPC':'ブラウザ'}に保存されます。</small>
        </div>
        {message && <p className="warning">{message}</p>}
      </div>
    </Modal>,document.body)}
  </>
}

function textNumber(s:string,fallback:number) {
  return s.trim() && Number.isFinite(Number(s)) ? Number(s) : fallback
}
export function TextDialog({ draft, style, close, apply }: {
  draft:TextDraft; style:Style; close:()=>void; apply:(mark?:Mark,more?:TextLine[])=>void
}) {
  const { page, point, line, note, mark } = draft
  const [text,setText] = useState(mark?.text ?? line?.text ?? '')
  const [face,setFace] = useState(mark?.face ?? line?.face ?? style.face)
  const [size,setSize] = useState(String(Math.round((mark?.size ?? line?.size ?? style.size)*10)/10))
  const [bold,setBold] = useState(mark?.bold ?? line?.bold ?? style.bold)
  const [color,setColor] = useState(mark?.color ?? line?.color ?? (note?'#ffdf33':style.color))
  const [more,setMore]=useState<TextLine[]>([])
  const num = Number(size)
  const turn = draft.passage?.turn ?? mark?.turn ?? (line ? 0 : page.turn)
  const frame = sizeAt(page,turn)
  const anchor=mark?.anchor??draft.passage?.anchor
  const normalized=normalizeText(text)
  const [unsupported,setUnsupported] = useState('')
  const [checked,setChecked]=useState('')
  useEffect(()=>{
    if (note || !normalized) return
    let current = true
    loadTypeface(face).then(()=>request('missingGlyph',{face,text:normalized})).then(char=>{
      if (current) {setUnsupported(char);setChecked(face+'|'+normalized)}
    }).catch(()=>{ if (current) setUnsupported('…') })
    return ()=>{ current=false }
  },[face,normalized,note])

  const [left,setLeft]=useState(''),[top,setTop]=useState('')
  const [width,setWidth]=useState(mark?.flow?.fixed?String(inMM(mark.w)):'')
  const [leading,setLeading]=useState(String(mark?.flow?.leading??135))
  const [align,setAlign]=useState(mark?.flow?.align??'left')
  const pt=clamp(num||1,1,500)
  const x0=mark?.x??(line?line.baseline[0]:point[0]-(note?11:0))
  const y0=mark?.y??(line?line.baseline[1]-pt:point[1]-(note?11:pt*.72))
  const requestedX=left===''?x0:Number(left)*mm, requestedY=top===''?y0:Number(top)*mm
  const x=clamp(requestedX,0,frame.w-Math.min(frame.w,note?22:pt))
  const natural=note?22:naturalWidth(normalized,face,pt)
  const w=width==='' ? Math.min(natural,frame.w-x) : Number(width)*mm
  const flow={fixed:width!=='',leading:clamp(textNumber(leading,135),100,400),align}
  const base:Mark={...defaults,id:mark?.id??'',kind:note?'note':'text',turn,text:normalized,face,size:pt,bold,color,
    x,y:requestedY,w,h:22}
  const layout:Mark=note ? {...base,w:22,anchor,...(anchor?noteBox(anchor.rects):{})} : flowText({...base,flow})
  const tooBig=!!layout.overflow || layout.h>frame.h+.001 || w>frame.w+.015
  const xFinal=clamp(layout.x,0,frame.w-layout.w)
  const yFinal=clamp(layout.y,0,frame.h-layout.h)
  const moved=Math.abs(xFinal-requestedX)>.02 || Math.abs(yFinal-requestedY)>.02
  const validSize=num>=1 && num<=500 && Number(leading)>=100 && Number(leading)<=400
  const canApply=text.trim() && (note || (validSize && !tooBig && !unsupported && checked===face+'|'+normalized))
  const last=more.at(-1)??line
  const next=last && line && draft.lines?.filter(l=>l.baseline[1]>last.baseline[1]+last.size*.5 &&
    l.baseline[1]-last.baseline[1]<last.size*2.7 && Math.abs(l.size-last.size)<.5 &&
    Math.abs(l.baseline[0]-line.baseline[0])<line.size*2.5).sort((a,b)=>a.baseline[1]-b.baseline[1])[0]
  function append(next:TextLine) {
    if (!line) return
    const joined=joinBreaks(text+'\n'+next.text)
    if (joined.length>10000) return
    if (!width) setWidth(String(inMM(Math.max(line.rect[2],next.rect[2])-line.baseline[0]+.08)))
    setText(joined)
    setMore([...more,next])
  }
  function save() {
    if (!canApply) return
    if (line && !more.length && !width && !left && !top && align==='left' && leading==='135' &&
        normalized===line.text && num===line.size && face===line.face && bold===line.bold && color===line.color) {
      close()
      return
    }
    apply({...layout,id:mark?.id??uid(),x:xFinal,y:yFinal},more)
  }
  const existing=!!mark||!!line
  const preview=layout.rows??[]
  const compact=!width && align==='left' && preview.length<=1 && !text.includes('\n')
  const previewWidth=Math.max(layout.w,Math.min(pt*15,frame.w))
  return <Modal close={close} title={(note?'コメント':'テキスト')+(existing?'を編集':'を追加')}>
    <form onKeyDown={e=>{
      if (e.key==='Enter' && e.target instanceof HTMLInputElement && e.target.type==='number') {
        e.preventDefault();e.target.blur()
      }
    }} className={note?'note-editor':'text-editor'} onSubmit={e=>{e.preventDefault();save()}}>
      {anchor && <blockquote className="quote">{anchor.quote}</blockquote>}
      {!note && <div className="format">
        <FontPicker face={face} sample={text} change={setFace}/>
        <label><input type="number" aria-label="文字サイズ" min="1" max="500" step="0.1"
          value={size} onChange={e=>setSize(e.target.value)}/> pt</label>
        <Button label="太字" active={bold} onClick={()=>setBold(!bold)}><Bold/></Button>
      </div>}
      <textarea aria-label={note?'コメント':'テキスト'} value={text} rows={note?4:3} maxLength={10000}
        placeholder={note?'コメントを入力':'テキストを入力'} style={{ fontFamily:note?'inherit':face, fontWeight:bold?700:400 }}
        onChange={e=>{
          setText(e.target.value)
          if (face==='caslon' && /[^\x00-\xff]/.test(e.target.value)) setFace('mincho')
        }}
        onKeyDown={e=>{
          if (e.key==='Enter' && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();save()
          }
        }}/>
      {!note && <>
        <div className="text-tools">
          <Colors color={color} change={setColor}/>
          <div className="alignment">
            {([['left','左揃え',AlignLeft],['center','中央揃え',AlignCenter],['right','右揃え',AlignRight],['justify','両端揃え',AlignJustify]] as const)
              .map(([id,label,Icon])=><Button key={id} label={label} active={id===align} onClick={()=>setAlign(id)}><Icon/></Button>)}
          </div>
        </div>
        <details className="position-options">
          <summary>位置・折り返し・行送り<ChevronDown className="small"/></summary>
          <div className="position-fields">
          <label className="field">横位置 X<span><input type="number" step="any" aria-label="横位置 X" min="0"
            placeholder={String(inMM(xFinal))} value={left} onChange={e=>setLeft(e.target.value)}/>mm</span></label>
          <label className="field">縦位置 Y<span><input type="number" step="any" aria-label="縦位置 Y" min="0"
            placeholder={String(inMM(yFinal))} value={top} onChange={e=>setTop(e.target.value)}/>mm</span></label>
          <label className="field">折り返し幅<span><input type="number" step="any" aria-label="折り返し幅" min="0.1"
            value={width} placeholder="自動" onChange={e=>setWidth(e.target.value)}/>mm</span></label>
          <label className="field">行送り<span><input type="number" step="any" aria-label="行送り" min="100" max="400"
            value={leading} onChange={e=>setLeading(e.target.value)}/>%</span></label>
          </div>
        </details>
        <div className={compact && !next?"wrap-heading single-preview":"wrap-heading"}>
          <small>配置プレビュー　{preview.length} 行</small>
          {width && <Button label="幅を自動に戻す" onClick={()=>setWidth('')}>幅を自動に</Button>}
          {text.includes('\n') && <Button label="改行をつなぐ" onClick={()=>setText(joinBreaks(text))}>改行をつなぐ</Button>}
          {next && <Button label="次の行を取り込む" onClick={()=>append(next)}>次の行を取り込む</Button>}
        </div>
        <div className={compact?"wrap-preview single-preview":"wrap-preview"}>
          {text && preview.length>0 ? <svg viewBox={'0 0 '+previewWidth+' '+(layout.h+pt*.1)}
            style={{maxWidth:(previewWidth/pt*19)+'px'}} aria-label="配置プレビュー">
            <path d={'M'+layout.w+' 0v'+layout.h} stroke="#919fb7" strokeDasharray="3 3" vectorEffect="non-scaling-stroke"/>
            <text fontFamily={face} fontSize={pt} strokeWidth={pt*.035} stroke={bold?'currentColor':'none'}
              fill="currentColor" style={{whiteSpace:'pre',fontKerning:'none',fontVariantLigatures:'none'}}>
              {preview.map((r,i)=><tspan key={i} x={r.x} y={r.y} letterSpacing={r.spacing}>{r.text}</tspan>)}
            </text>
          </svg>:<small>幅に合わせて自動で折り返します。Enter で改行できます。</small>}
        </div>
      </>}
      {anchor && <p>引用文とコメントは、通常のPDFにも保存されます。</p>}
      {note && !anchor && <Colors color={color} change={setColor}/>}
      {unsupported && <p className="warning">「{unsupported}」はこの書体にありません。文字か書体を変更してください。</p>}
      {!note && tooBig && <p className="warning">文字が収まりません。幅を調整するか文字を小さくしてください。</p>}
      {!note && !tooBig && moved && <p className="warning">ページ内に収まる位置に調整します。X {inMM(xFinal)} mm　Y {inMM(yFinal)} mm</p>}
      {line && !tooBig && <p>元の{more.length+1}行を置き換えます。書体や字間が変わる場合があります。</p>}
      {next && yFinal+layout.h>next.baseline[1]-next.size*.8 &&
        <p className="warning">次の行と重なる可能性があります。位置を調整するか、次の行を取り込んでください。</p>}
      <footer>
        {existing && <Button className="danger" label={line?'行を削除':'削除'} onClick={()=>apply()}>
          <Trash2/>{line?'行を削除':'削除'}</Button>}
        <span className="fill"/>
        <Button label="キャンセル" onClick={close}>キャンセル</Button>
        <button type="submit" disabled={!canApply} className="btn primary">{existing?'適用':'追加'}</button>
      </footer>
    </form>
  </Modal>
}

export function SignatureDialog({ close, apply }: {close:()=>void;apply:(data:Partial<Mark>)=>void}) {
  const [paths,setPaths] = useState<Point[][]>([])
  const [color,setColor] = useState('#202632')
  const draw = useRef(false)
  const point = (e: PointerEvent<SVGSVGElement>):Point => {
    const r = e.currentTarget.getBoundingClientRect()
    return [clamp((e.clientX-r.left)*440/r.width,0,440),clamp((e.clientY-r.top)*190/r.height,0,190)]
  }
  const valid = paths.filter(p=>p.length>1)
  function sign() {
    if (!valid.length) return
    const box = pathBounds(valid)
    apply({ kind:'signature', color, paths:normalize(valid,box), w:box.w,h:box.h,width:1.7 })
  }
  return <Modal title="手書き署名" close={close}>
    <p>下の枠にマウスやペンで署名してください。配置後に移動やサイズ変更ができます。</p>
    <svg className="signature-pad" aria-label="署名欄" viewBox="0 0 440 190"
      onPointerDown={e=>{
        if (!e.isPrimary) return
        draw.current=true; e.currentTarget.setPointerCapture(e.pointerId); setPaths([...paths,[point(e)]])
      }}
      onPointerMove={e=>{
        if (!e.isPrimary || !draw.current) return
        const pos = point(e)
        setPaths(old=>[...old.slice(0,-1),[...old.at(-1)!,pos]])
      }}
      onPointerUp={()=>{draw.current=false}} onPointerCancel={()=>{draw.current=false}}>
      <path d="M24 146H416" stroke="#c6cbd4" strokeDasharray="5 4"/>
      {paths.map((p,i)=><polyline key={i} points={p.join(' ')} fill="none" stroke={color}
        strokeLinecap="round" strokeLinejoin="round" strokeWidth={3}/>)}
    </svg>
    <Colors color={color} change={setColor}/>
    <footer>
      <Button label="一筆戻す" disabled={!paths.length} onClick={()=>setPaths(paths.slice(0,-1))}><Undo2/></Button>
      <Button label="書き直す" disabled={!paths.length} onClick={()=>setPaths([])}><Eraser/>クリア</Button>
      <span className="fill"/><Button label="キャンセル" onClick={close}>キャンセル</Button>
      <Button label="署名を配置" disabled={!valid.length} className="primary" onClick={sign}>配置</Button>
    </footer>
  </Modal>
}

export function RangeDialog({ count, index, close, save }: {
  count:number; index:number; close:()=>void; save:(indexes:number[])=>void
}) {
  const [input,setInput] = useState(String(index+1))
  const pages = parseRange(input,count)
  return <Modal title="ページを抽出" close={close}>
    <form onSubmit={e=>{e.preventDefault(); if(pages.length) save(pages)}}>
      <p>全 {count} ページから保存する範囲を指定してください。指定した順で別のPDFに保存します。</p>
      <input type="text" className="wide" aria-label="ページの範囲" value={input} onChange={e=>setInput(e.target.value)}/>
      <p>例　1-3, 5, 7</p>
      <footer><Button label="キャンセル" onClick={close}>キャンセル</Button>
        <button className="btn primary" disabled={!pages.length}><Download/>{pages.length} ページを保存</button></footer>
    </form>
  </Modal>
}

export function RenameDialog({ name, close, save }: { name:string; close:()=>void; save:(name:string)=>void }) {
  const [input,setInput] = useState(name)
  const value=input.trim().replace(/\.pdf$/i,'').replace(/[\\/:*?"<>|]/g,'_').trim()
  return <Modal title="ファイル名を変更" close={close}>
    <form onSubmit={e=>{e.preventDefault(); if (value) save(value)}}>
      <div className="format"><input type="text" className="wide" aria-label="ファイル名" maxLength={160}
        value={input} onChange={e=>setInput(e.target.value)}/>.pdf</div>
      <footer><Button label="キャンセル" onClick={close}>キャンセル</Button>
        <button className="btn primary" disabled={!value}>変更</button></footer>
    </form>
  </Modal>
}

function HelpTopic({icon,title,children}:{icon:ReactNode;title:string;children:ReactNode}) {
  return <details>
    <summary>{icon}{title}<ChevronDown className="small"/></summary>
    <div>{children}</div>
  </details>
}

export function Help({ close }: { close:()=>void }) {
  return <Modal title="Folio PDF の使い方" close={close}>
    <div className="help">
      <dl className="help-map">
        <dt>開く</dt><dd>PDFを選びます。タブの＋で別の文書も開けます。</dd>
        <dt>移動</dt><dd>文字や写真をドラッグします。文字の書き換えはダブルクリックです。</dd>
        <dt>保存</dt><dd>PDFを書き出します。{native && '初回は保存先か上書き確認が表示されます。別のファイルにするには Ctrl / ⌘ ＋ Shift ＋ S で保存します。'}編集中の状態を残すには、保存の横の矢印から「編集用に保存」を選びます。</dd>
      </dl>
      <p className="help-phone">下のボタンで道具を切り替えます。履歴やレイアウトは「開く」の横の矢印から選べます。</p>
      <HelpTopic title="Codex に編集を依頼する" icon={<Sparkles/>}>
        <p>{native?'PCのCodex CLIにログインし、':'PCで Folio-Codex を起動し、'}右上の「AIに依頼」を開きます。表示中の1ページが最初の対象です。必要に応じてページを指定します。</p>
        <p>「見出しを短くして」などと入力します。「文章・画像を選ぶ」で直したい箇所を依頼文に追加できます。</p>
        <p>「Codexに依頼」で指示と対象ページの文章・配置を送信します。左の変更前と右の変更案を見比べて「変更を反映」を押します。「依頼を修正」でやり直せます。</p>
      </HelpTopic>
      <HelpTopic title="文字を直す・改行を調整する" icon={<MousePointer2/>}>
        <p>「文字」で既存の横書きの行を押すと編集、空白を押すと追記できます。同じ道具をもう一度押すか Esc で「移動」に戻ります。</p>
        <p>青い四角を左右に動かすと、文字の大きさを保って折り返します。右下の丸は拡大縮小です。矢印キーで微調整、Shift と矢印で大きく動かせます。</p>
        <p>「位置・折り返し・行送り」で位置と幅をミリ単位で指定できます。Enter の改行や空行は残ります。「次の行を取り込む」で続く行を一緒に編集できます。</p>
        <p>動かした文字や編集した行は利用できる書体で組み直します。スキャン画像の文字認識には対応していません。</p>
      </HelpTopic>
      <HelpTopic title="コメント・蛍光ペン・取消線・黒塗り" icon={<Highlighter/>}>
        <p>「文字選択」で文章をなぞって操作を選びます。「移動」のまま Alt / Option を押しながらなぞっても選択できます。小さい画面では「その他」から「文字選択」や「黒塗り」を選びます。</p>
        <p>「コメント」でなぞると引用にメモを付けられます。Shift を押しながらのドラッグも使えます。空白を押すとその位置にメモが付きます。「コメント一覧」で移動できます。</p>
        <p>引用文とコメントは通常のPDFにも残ります。文字の編集後は引用位置を確認してください。</p>
        <p>「取消線」で同じ部分をもう一度なぞると線が消えます。蛍光ペンは色のない部分だけに付きます。1行まとめて指定するにはクリックします。画像の上や Alt を押しながらのドラッグで自由に範囲を指定できます。</p>
        <p><b>黒塗りがある文書</b>をPDFに保存すると、全ページを画像化します。検索・コピー・注釈の編集はできません。共有前に「_黒塗り.pdf」を開いて確認してください。編集用ファイルや復元データには元の内容が残ります。</p>
      </HelpTopic>
      <HelpTopic title="画像を動かす・切り抜く・整列する" icon={<Image/>}>
        <p>「画像」で写真を追加します。「移動」でドラッグし、X・Yで位置をミリ指定できます。「レイアウト」の「重なり順」からも選べます。スキャンしたページの中の写真など、分離できない画像は動かせません。</p>
        <p>「トリミング」で倍率と表示位置を調整します。枠の外のデータも残るので、情報を隠すには黒塗りを使ってください。</p>
        <p>「その他」→「複数選択」で同じページの文字・写真・図形を選び、まとめて移動できます。端や中心をそろえ、3件以上なら等間隔にもできます。Alt でガイドへの吸着を解除できます。</p>
      </HelpTopic>
      <HelpTopic title="ページの追加・並べ替え・削除" icon={<PanelLeft/>}>
        <p>ページ一覧の＋で白紙や別のPDFを挿入します。ページをドラッグして並べ替えます。各ページの「…」から移動・回転・複製・削除もできます。</p>
        <p>一部だけを保存するには、保存の横の矢印から「ページを抽出」を選びます。印刷も同じメニューにあります。</p>
      </HelpTopic>
      <HelpTopic title="タブの切り替え・復元" icon={<Files/>}>
        <p>「開く」で複数のファイルを選ぶか、まとめてドロップします。タブを切り替えると表示位置と倍率が戻ります。文書名の横の点はファイルに保存していない変更です。</p>
        <p>タブを開いたまま終了すると、次回は同じ位置から再開します。{native?'デスクトップ版とHTML版は別々に復元します。':'同じブラウザで同じアドレスか同じ場所の Folio.html を開きます。'}×で閉じたタブは、終了するまで「タブ一覧」→「最近閉じたタブ」から直近8件を開き直せます。</p>
        <p>「タブ一覧」から自動復元をオフにすると、文書、履歴、追加書体を含む復元データを削除します。「このタブを{native?'アプリ':'ブラウザ'}に保存」は別のコピーを残します。{native?'アプリ':'ブラウザ'}のデータを消すと両方失われるので、大切な文書はファイルにも保存してください。</p>
      </HelpTopic>
      <HelpTopic title="変更を取り消す・以前の版と比べる" icon={<History/>}>
        <p>「履歴」で編集者名と記録の有無を設定します。直近80操作のうち記録した項目は「この変更だけ取り消す」で個別に取り消し、再適用もできます。</p>
        <p>同じ要素への後の編集が失われる場合は、元のまま理由を表示します。「この変更の前に戻す」は後の操作も取り消します。ファイルから読み込んだ履歴は閲覧用です。</p>
        <p>「版管理・比較」で名前を付けて記録すると、以前の版と今の見た目を比較できます。赤は変更前、青は変更後です。タブを閉じる前に「この版を保存」で必要な版を保存してください。</p>
      </HelpTopic>
      <HelpTopic title="レイアウト・書体・Adobeアプリへの書き出し" icon={<Columns2/>}>
        <p>「レイアウト」の「雑誌見本を開く」で誌面を試せます。「新規レイアウト」で白紙から作れます。「テキストフレーム」で枠を描き、原稿を入力して書体・段数・字間・行送りを調整します。赤い＋は原稿のあふれです。枠を広げるか「次ページへ」で続きを流し込みます。</p>
        <p>書体名を押して24書体を比較できます。「フォントを追加」で固定ウェイトの .ttf を使えます。書体見本帳は「開く」の横の矢印から開きます。</p>
        <p>枠・原稿・履歴を残すには保存メニューの「編集用に保存」を選び、次回は .folio を開きます。追加書体には同じ .ttf が必要です。InDesign用のZIPは展開して Layout.idml と Proof.pdf を照合してください。</p>
        <p>通常のPDFでは図形や手書きはページの一部になります。「Acrobat用に保存」では図形・ペン・マーカーはPDF注釈です。「変更履歴をコメントに含める」を選ぶと削除した文章も残ります。AcrobatやReaderのコメントから確認できます。手書き署名は電子証明書を使いません。</p>
      </HelpTopic>
      <HelpTopic title="キーボード操作" icon={<Keyboard/>}>
        <p>Ctrl / ⌘ と O で開く、S で保存、F で検索、Z で元に戻す、Shift ＋ Z でやり直し。Delete で削除、Esc で選択を解除します。</p>
        <p>V で移動、T で文字、S で文字選択、M で蛍光ペン、G で複数選択、H で手のひらです。ペン・署名・図形は「その他」にあります。</p>
      </HelpTopic>
      <HelpTopic title="ライセンス情報" icon={<Info/>}>
        <p>Folio PDF{native?' Desktop':''} 1.9 · MuPDF.js © Artifex Software, Inc. · AGPL-3.0-or-later</p>
        <pre>{notices()}</pre>
      </HelpTopic>
    </div>
  </Modal>
}
