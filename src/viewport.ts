import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Point } from 'mupdf'
import type { Hit, Page } from './model'
import { between, clamp, transform, visibleSize } from './model'

export type Zoom = 'page' | 'width' | 'auto' | number
export type ReadingPosition = { index:number; mode:Zoom; x?:number; y?:number }

export function useViewport(pages:Page[]) {
  const scroll = useRef<HTMLDivElement>(null)
  const [index,setIndex] = useState(0)
  const [mode,setMode] = useState<Zoom>('auto')
  const [area,setArea] = useState({width:window.innerWidth,height:window.innerHeight})
  const pageIndex=clamp(index,0,Math.max(pages.length-1,0))
  const current=pages[pageIndex]
  const {w,h}=current ? visibleSize(current) : {w:595,h:842}
  // Keep one scale across mixed-size documents while scrolling in auto/width mode.
  const widest=pages.reduce((max,p)=>Math.max(max,visibleSize(p).w),1)
  const fitWidth=(area.width-(area.width<700 ? 24:96))/(mode==='page'?w:widest)
  // The pager sits outside the scrolling area. Only the paper margins consume height.
  const fitHeight=(area.height-(area.width<700?24:56))/h
  const auto=Math.min(4/3, (area.width-(area.width<700?24:128))/Math.max(595,widest))
  const scale = Math.max(.03,mode==='auto'?auto:mode==='page'?Math.min(fitHeight,fitWidth):mode==='width'?fitWidth:mode/75)
  const percent = Math.round(scale*75)
  const jumpTo = useRef<{ index:number; hit?:Hit; position?:ReadingPosition } | undefined>(undefined)
  const [jumpCount,setJumpCount]=useState(0)
  const anchor = useRef<Point | undefined>(undefined)
  const suppress = useRef(false)
  const lastSize = useRef({scale, width:area.width})

  function jump(index:number,hit?:Hit) {
    anchor.current=undefined
    jumpTo.current={index,hit}
    setIndex(index)
    setJumpCount(c=>c+1)
  }
  function element(i:number) { return scroll.current?.querySelectorAll<HTMLElement>('.paper')[i] }
  function capture():ReadingPosition {
    const root=scroll.current, el=element(pageIndex)
    // Anchor to the current sheet in PDF units, even if other sheets are
    // different sizes or a side panel changes the available width.
    return {index:pageIndex,mode,...(el && root && {
      x:(root.scrollLeft+root.clientWidth/2-el.offsetLeft)/scale,
      y:(root.scrollTop-el.offsetTop)/scale,
    })}
  }
  function resume(position:ReadingPosition) {
    setMode(position.mode)
    jump(position.index)
    jumpTo.current={index:position.index,position}
  }
  function adjust(newMode:Zoom) {
    if (mode===newMode) return
    const el=element(pageIndex), root=scroll.current
    if (el && root) {
      anchor.current=[(root.scrollLeft+root.clientWidth/2-el.offsetLeft)/scale,
        (root.scrollTop+root.clientHeight/2-el.offsetTop)/scale]
    }
    setMode(newMode)
  }
  function step(direction:1|-1) {
    const levels=[10,25,33,50,67,75,90,100,110,125,150,175,200,250,300,400]
    adjust((direction>0 ? levels.find(n=>n>percent) : levels.reverse().find(n=>n<percent)) ?? percent)
  }
  useLayoutEffect(()=>{
    const root=scroll.current!
    const resize = new ResizeObserver(()=>setArea({width:root.clientWidth,height:root.clientHeight}))
    resize.observe(root)
    return ()=>resize.disconnect()
  },[])
  useLayoutEffect(()=>{
    const root=scroll.current!
    if (!pages.length) return
    const i=jumpTo.current?.index ?? pageIndex
    const el=element(i)
    if (!el) return
    const position=jumpTo.current?.position
    if (position && (area.width!==root.clientWidth || area.height!==root.clientHeight)) {
      setArea({width:root.clientWidth,height:root.clientHeight})
      return
    }
    const hit=jumpTo.current?.hit
    const center=anchor.current
    const changed=Math.abs(lastSize.current.scale-scale)>.0001 || lastSize.current.width!==area.width
    if (jumpTo.current || changed || center) {
      suppress.current=true
      let left = el.offsetLeft+el.offsetWidth/2-root.clientWidth/2, top=el.offsetTop-(area.width<700?12:28)
      if (position?.x!==undefined && position.y!==undefined) {
        left=el.offsetLeft+position.x*scale-root.clientWidth/2
        top=el.offsetTop+position.y*scale
      } else if (hit) {
        const [x,y,r,b] = hit.rect
        const p=transform([(x+r)/2,(y+b)/2],between(pages[i],hit.turn,pages[i].turn))
        left=el.offsetLeft+p[0]*scale-root.clientWidth/2
        top=el.offsetTop+p[1]*scale-root.clientHeight/2
      } else if (center && typeof mode==='number') {
        left=el.offsetLeft+center[0]*scale-root.clientWidth/2
        top=el.offsetTop+center[1]*scale-root.clientHeight/2
        if (root.scrollTop<5) top=0
      }
      root.scrollTo(left,top)
      requestAnimationFrame(()=>{suppress.current=false})
    }
    jumpTo.current=undefined
    anchor.current=undefined
    lastSize.current={scale,width:area.width}
  },[jumpCount,scale,area.width,area.height,mode,pages])
  useEffect(()=>{
    const root = scroll.current!
    function onWheel(e:WheelEvent) {
      if (!(e.ctrlKey||e.metaKey)) return
      e.preventDefault()
      adjust(clamp(Math.round(percent*Math.exp(-e.deltaY*.003)),10,400))
    }
    root.addEventListener('wheel',onWheel,{passive:false})
    return ()=>root.removeEventListener('wheel',onWheel)
  })

  function track() {
    const root=scroll.current!
    if (suppress.current || !pages.length) return
    const focus=root.scrollTop+root.clientHeight*.37
    const els=root.querySelectorAll<HTMLElement>('.paper')
    let low=0,high=els.length-1
    while(low<high) {
      const k=(low+high)>>1
      if (els[k].offsetTop+els[k].offsetHeight+12<focus) low=k+1
      else high=k
    }
    if (root.scrollTop+root.clientHeight>=root.scrollHeight-1) low=els.length-1
    setIndex(low)
  }
  function center():Point {
    const el=element(pageIndex)!, root=scroll.current!
    return [clamp((root.scrollLeft+root.clientWidth/2-el.offsetLeft)/scale,0,w),
      clamp((root.scrollTop+root.clientHeight/2-el.offsetTop)/scale,0,h)]
  }
  return { scroll, pageIndex, current, w,h, percent, scale, mode, center, capture, resume, jump, track, adjust, step }
}
