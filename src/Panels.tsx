import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, Columns2, GitCompare, Copy, Ellipsis, FilePlus2, Files,
  Maximize, Minus, Plus, RotateCcw, RotateCw, Scaling, Search, Trash2, X
} from 'lucide-react'
import { request, withoutImages } from './backend'
import { Button, Menu } from './controls'
import type { Comment, Hit, Page } from './model'
import { clamp, visibleSize } from './model'
import { Sheet } from './Sheet'
import type { useViewport } from './viewport'

export type PageAction = 'left'|'right'|'duplicate'|'delete'|'blank'|'merge'|'up'|'down'
type SidebarProps = {
  pages:Page[]; index:number; forms:boolean; jump:(index:number)=>void
  layout:boolean; openLayout:()=>void; versions:()=>void
  action:(type:PageAction,index:number)=>void; move:(from:number,to:number)=>void
}
export function Sidebar({pages,index,forms,jump,action,move,layout,openLayout,versions}:SidebarProps) {
  const [from,setFrom] = useState<number>()
  const [over,setOver] = useState<number>()
  const list=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const el=list.current?.children[index] as HTMLElement | undefined
    if (el) el.scrollIntoView({block:'nearest'})
  },[index,pages.length])
  return <aside className="sidebar">
    <header><h2>ページ</h2><span className="count">{pages.length}</span><span className="fill"/>
      <Menu label="ページを追加" disabled={forms} trigger={<Plus/>}>
        <button onClick={()=>action('blank',index)}><FilePlus2/>白紙を挿入</button>
        <button onClick={()=>action('merge',index)}><Files/>PDFを挿入</button>
      </Menu>
    </header>
    <div className="page-actions" role="group" aria-label={(index+1)+' ページ目を編集'}>
      <Button label="右に回転" onClick={()=>action('right',index)}><RotateCw/>回転</Button>
      <Button label="ページを複製" disabled={forms} onClick={()=>action('duplicate',index)}><Copy/>複製</Button>
      <Button className="trash" label="ページを削除" disabled={forms||pages.length===1}
        onClick={()=>action('delete',index)}><Trash2/>削除</Button>
    </div>
    <div className="thumbs" ref={list}>
      {pages.map((p,i)=>{
        const {w,h} = visibleSize(p)
        return <div key={p.id} className={'thumb'+(i===index?' current':'')+
          (over===i && from!==i ? i>from!?' below':' above':'')}
          onDragOver={e=>{if (from!==undefined) {e.preventDefault();setOver(i)}}}
          onDrop={e=>{
            if (from===undefined) return
            e.preventDefault();move(from,i);setFrom(undefined);setOver(undefined)
          }}>
          <button className="thumbnail" aria-label={'ページ '+(i+1)} aria-current={index===i?'page':undefined}
            onClick={()=>jump(i)} draggable={!forms}
            onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(i));setFrom(i)}}
            onDragEnd={()=>{setFrom(undefined);setOver(undefined)}}>
            <div className="mini"><Sheet page={p} scale={Math.min(110/w,156/h)}/></div>
            <span>{i+1}</span>
          </button>
          <Menu label={(i+1)+' ページ目の操作'} className="more" trigger={<Ellipsis/>}>
            <div className="menu-caption">{i+1}ページ目</div>
            <button onClick={()=>action('left',i)}><RotateCcw/>左に回転</button>
            <button onClick={()=>action('right',i)}><RotateCw/>右に回転</button>
            <hr/>
            <button disabled={forms || !i} onClick={()=>action('up',i)}><ArrowUp/>前へ移動</button>
            <button disabled={forms || i===pages.length-1} onClick={()=>action('down',i)}><ArrowDown/>後ろへ移動</button>
            <button disabled={forms} onClick={()=>action('duplicate',i)}><Copy/>ページを複製</button>
            <button disabled={forms} onClick={()=>action('blank',i)}><FilePlus2/>白紙を挿入</button>
            <button disabled={forms} onClick={()=>action('merge',i)}><Files/>PDFを挿入</button>
            <hr/>
            <button className="danger" disabled={forms || pages.length===1} onClick={()=>action('delete',i)}>
              <Trash2/>ページを削除</button>
          </Menu>
        </div>
      })}
    </div>
    <div className="page-options">
      <Button label="レイアウト" active={layout} onClick={openLayout}><Columns2/>レイアウト</Button>
      <Button label="版管理・比較" onClick={versions}><GitCompare/>版管理・比較</Button>
    </div>
  </aside>
}

type View = ReturnType<typeof useViewport>
export function Pager({ view, count }: {view:View;count:number}) {
  const {pageIndex:index,percent,mode,adjust,jump,step} = view
  const [input,setInput]=useState(String(index+1))
  useEffect(()=>setInput(String(index+1)),[index])
  return <div className="pager" role="group" aria-label="ページとズーム">
    <Button label="前のページ" disabled={index===0} onClick={()=>jump(index-1)}><ChevronUp/></Button>
    <label className="page-number">
      <input aria-label="ページ番号" inputMode="numeric" value={input} onFocus={e=>e.target.select()}
        style={{width:Math.max(32,String(count).length*9+12)}}
        onChange={e=>setInput(e.target.value)}
        onKeyDown={e=>{ if(e.key==='Enter') e.currentTarget.blur() }}
        onBlur={()=>{
          const number = Math.trunc(Number(input))
          if (number) jump(clamp(number,1,count)-1)
          setInput(String(index+1))
        }}/>
      <span>/</span>{count}
    </label>
    <Button label="次のページ" disabled={index>=count-1} onClick={()=>jump(index+1)}><ChevronDown/></Button>
    <i/>
    <Button label="縮小" disabled={percent<=10} onClick={()=>step(-1)}><Minus/></Button>
    <Menu label="ズーム倍率" className="zoom" trigger={<>{percent}% <ChevronDown className="small"/></>}>
      {([['auto','自動'],['width','幅に合わせる'],['page','ページ全体']] as const).map(([id,name])=>
        <button key={id} onClick={()=>adjust(id)}>{name}{mode===id&&<Check/>}</button>)}
      <hr/>
      {[25,50,75,100,125,150,200,300,400].map(n=>
        <button onClick={()=>adjust(n)} key={n}>{n}%{mode===n&&<Check/>}</button>)}
    </Menu>
    <Button label="拡大" disabled={percent>=400} onClick={()=>step(1)}><Plus/></Button>
    <i/>
    <Button label={mode==='page'?'幅に合わせる':'ページ全体を表示'}
      onClick={()=>adjust(mode==='page'?'width':'page')}>{mode==='page'?<Scaling/>:<Maximize/>}</Button>
  </div>
}

type FindProps = { pages:Page[]; close:()=>void; show:(matches:Hit[],pos:number)=>void; error:(e:unknown)=>void }
export function Find({pages,close,show,error}: FindProps) {
  const [query,setQuery]=useState('')
  const [results,setResults]=useState<Hit[]>([])
  const [index,setIndex]=useState(0)
  const [loading,setLoading]=useState(false)
  useEffect(()=>{
    let valid = true
    setLoading(true)
    const timer=setTimeout(async()=>{
      try {
        const hits = query.trim() ? await request('search',{pages:withoutImages(pages),query:query.trim()}) : []
        if (valid) {setIndex(0);setResults(hits);show(hits,0)}
      } catch(e) { if (valid) error(e) }
      finally { if (valid) setLoading(false) }
    },180)
    return ()=>{ valid=false;clearTimeout(timer) }
  },[query,pages])
  function step(delta:number) {
    if (!results.length) return
    const i=(index+delta+results.length)%results.length
    setIndex(i);show(results,i)
  }
  return <div className="find floating">
    <Search/><input aria-label="文書内を検索" placeholder="文書内を検索" autoFocus type="search"
      value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
        if(e.key==='Enter' && !e.nativeEvent.isComposing) step(e.shiftKey?-1:1)
        if(e.key==='Escape') close()
      }}/>
    <span>{loading?'…':results.length?(index+1)+' / '+results.length:query?'0 件':''}</span>
    <Button label="前の検索結果" disabled={!results.length} onClick={()=>step(-1)}><ChevronUp/></Button>
    <Button label="次の検索結果" disabled={!results.length} onClick={()=>step(1)}><ChevronDown/></Button>
    <i/><Button label="検索を閉じる" onClick={close}><X/></Button>
  </div>
}

export function CommentList({ pages, close, choose, error }: {
  pages:Page[];close:()=>void;choose:(c:Comment)=>void;error:(e:unknown)=>void
}) {
  const [stored,setStored]=useState<Comment[]>([])
  useEffect(()=>{
    let valid=true
    request('comments',{pages:withoutImages(pages)}).then(c=>{if (valid) setStored(c)}).catch(error)
    return ()=>{valid=false}
  },[pages,error])
  const all:Comment[]=[]
  pages.forEach(p=>{
    all.push(...stored.filter(c=>c.page===p.id))
    for (const m of p.marks) if (m.kind==='note') all.push({
      page:p.id,rect:[m.x,m.y,m.x+m.w,m.y+m.h],text:m.text!,quote:m.anchor?.quote,author:m.author || 'Folio',mark:m,
    })
  })
  return <aside className="comments">
    <header><h2>コメント</h2><span className="count">{all.length}</span><span className="fill"/>
      <Button label="コメント一覧を閉じる" onClick={close}><X/></Button>
    </header>
    <div className="comment-list">
      {!all.length && <p>「コメント」で文章をドラッグして選択するか、メモを置く場所をクリックします。</p>}
      {all.map((c,i)=><button key={i} onClick={()=>choose(c)}>
        <small>{pages.findIndex(p=>p.id===c.page)+1} ページ　{c.author}</small>
        {c.quote && <blockquote className="quote">{c.quote}</blockquote>}
        <p>{c.text}</p>
      </button>)}
    </div>
  </aside>
}
