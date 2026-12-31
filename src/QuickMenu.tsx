import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Copy, Highlighter, MessageSquare, RectangleHorizontal, Strikethrough, X } from 'lucide-react'
import { Button } from './controls'
import { clamp } from './model'
import type { TextMarkup } from './model'
import type { SelectedPassage, SelectionText } from './selection'

export type Quick={selection:SelectedPassage;range:SelectionText;x:number;y:number}
export function QuickMenu({state,apply,close,notify}:{state:Quick;apply:(kind:TextMarkup|'note')=>void;close:()=>void;notify:(s:string)=>void}) {
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const bar=ref.current!
    const {width,height}=bar.getBoundingClientRect()
    bar.style.left=clamp(state.x-width/2,6,innerWidth-width-6)+'px'
    bar.style.top=clamp(state.y>height+66?state.y-height-30:state.y+22,6,innerHeight-height-6)+'px'
    const outside=(event:Event)=>{if (!bar.contains(event.target as Node)) close()}
    function keys(e:KeyboardEvent) {
      if (e.key==='Escape') close()
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='c') {
        e.preventDefault();void copy()
      }
    }
    document.addEventListener('keydown',keys,true)
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('scroll',outside,true)
    window.addEventListener('resize',close)
    return ()=>{
      document.removeEventListener('keydown',keys,true)
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('scroll',outside,true)
      window.removeEventListener('resize',close)
    }
  },[state])
  async function copy() {
    try {await navigator.clipboard.writeText(state.selection.anchor.quote);notify('選択した文章をコピーしました');close()}
    catch {notify('ブラウザがコピーを許可していません')}
  }
  return createPortal(<div className="quick-menu group" role="toolbar" aria-label="選択した文章の操作" ref={ref}>
    <Button label="選択範囲をコピー" onClick={()=>void copy()}><Copy/></Button><i/>
    <Button label="選択範囲にコメント" onClick={()=>apply('note')}><MessageSquare/><span>コメント</span></Button>
    <Button label="選択範囲に蛍光ペン" onClick={()=>apply('highlight')}><Highlighter/><span>蛍光ペン</span></Button>
    <Button label="選択範囲の取り消し線" onClick={()=>apply('strike')}><Strikethrough/><span>取り消し線</span></Button>
    <Button label="選択範囲を黒塗り" onClick={()=>apply('redact')}><RectangleHorizontal fill="currentColor"/><span>黒塗り</span></Button>
    <i/><Button label="範囲選択を解除" onClick={close}><X/></Button>
  </div>,document.body)
}
