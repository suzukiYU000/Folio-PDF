import { frames, groupShift, matches, guideMatch, sheetBox, union } from './arrange'
import type { Guides, Member } from './arrange'
import { QuickMenu } from './QuickMenu'
import type { Quick } from './QuickMenu'
import { atPosition, imageAt, imageMoves } from './imageGeometry'
import { focusPosition } from './ImagePosition'
import { followNotes, textMarkup, cursorAt, markRuns, passage, pdfRuns } from './selection'
import type { Run, SelectedPassage, SelectionText } from './selection'
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointer } from 'react'
import type { Point } from 'mupdf'
import { columnEdges, contentBox, gridFor, textFrame, flowText, lineToMark, placeText, previewFrame, resizeText } from './layout'
import { loadTypeface, request } from './backend'
import { between, boxFor, imageBox, clamp, denormalize, isShape, isTextMarkup, normalize, pathBounds, sizeAt, transform, uid, vertices, visibleSize, rowsOf } from './model'
import type { Hit, Mark, Page, PDFImage, Style, TextLine, TextMarkup, Tool } from './model'

export type TextDraft = { page: Page; point: Point; note?: boolean; line?: TextLine; mark?: Mark; passage?:SelectedPassage; lines?:TextLine[] }
export type Origin={line?:TextLine;image?:PDFImage;runs?:Run[]}
export type Interaction = {
  tool: Tool; style: Style; selected?: string
  pages:Page[]
  original?:{mark:Mark;line:TextLine}
  group?:Member[];toggle:(item:Member)=>void;arrange:(delta:Point)=>void
  ink:(kind:TextMarkup)=>Style
  selectImage:(item:PDFImage)=>void
  select: (mark?: Mark,line?:TextLine,lines?:TextLine[]) => void
  notify:(s:string)=>void
  edit: (draft: TextDraft) => void
  commit: (page: Page, mark: Mark, action: 'create' | 'move',origin?:Origin) => void
  hits: Hit[]; hit?: Hit; guides?:boolean
}

function Artwork({ mark }: { mark: Mark }) {
  const {x,y,w,h,color,kind,width} = mark
  const frame = { x, y, width:w, height:h }
  const stroke = { stroke:color, strokeWidth:width, fill:'none' }
  switch (kind) {
    case 'text':
      return <text fill={color} fontFamily={mark.face} fontSize={mark.size}
        stroke={mark.bold ? color : 'none'} strokeWidth={mark.size*.035}
        style={{whiteSpace:'pre', fontKerning:'none',fontVariantLigatures:'none'}}>
        {rowsOf(mark).map((line,i) =>
          <tspan key={i} x={x+line.x} y={y+line.y} letterSpacing={line.spacing}>{line.text}</tspan>)}
      </text>
    case 'image': {
      if (mark.crop && mark.fit==='cover') {
        const box=imageBox(mark)
        return <svg {...frame} overflow="hidden">
          <image x={box.x-x} y={box.y-y} width={box.w} height={box.h} href={mark.image} preserveAspectRatio="none"/>
        </svg>
      }
      return <image {...frame} href={mark.image} preserveAspectRatio={mark.fit?(mark.fit==="cover"?"xMidYMid slice":"xMidYMid meet"):"none"}/>
    }
    case 'note':
      if (mark.anchor) return <g className="annotation" style={{mixBlendMode:'multiply'}}>
        <title>{mark.text}</title>
        {mark.anchor.rects.map(([l,t,r,b],i)=><rect key={i} x={l} y={t} width={r-l} height={b-t}
          fill={color} fillOpacity={.46}/>)}
      </g>
      return <g transform={`translate(${x} ${y}) scale(${w/22})`}>
        <title>{mark.text}</title>
        <path d="M2 4Q2 1 5 1H18Q21 1 21 4V14Q21 17 18 17H10L4 21V17Q2 17 2 14Z" fill={color} stroke="white" strokeWidth="1.2"/>
        <path d="M7 7h9m-9 4h6" stroke="#473728" strokeWidth="1.4"/>
      </g>
    case 'rect': return <rect {...frame} {...stroke}/>
    case 'ellipse': return <ellipse cx={x+w/2} cy={y+h/2} rx={w/2} ry={h/2} {...stroke}/>
    case 'line': case 'arrow': return <polyline points={vertices(mark).join(' ')} {...stroke}/>
    case 'highlight': case 'redact': {
      const boxes=mark.anchor?.rects??[[x,y,x+w,y+h]]
      return <g className="markup" style={kind==='redact'?undefined:{mixBlendMode:'multiply'}}>
        {boxes.map(([l,t,r,b],i)=><rect key={i} x={l} y={t} width={r-l} height={b-t}
          fill={kind==='redact'?'#000':color} fillOpacity={kind==='redact'?1:.48}/>)}
      </g>
    }
    case 'strike': return <g className="markup">
      {mark.anchor!.rects.map(([l,t,r,b],i)=><g key={i}>
        <rect x={l} y={t+(b-t)*.27} width={r-l} height={(b-t)*.46} fill="transparent"/>
        <line x1={l} x2={r} y1={(t+b)/2} y2={(t+b)/2} stroke={color} strokeWidth={Math.max(.8,(b-t)*.075)}/>
      </g>)}
    </g>
    case 'signature': case 'pen':
      return <>{denormalize(mark).map((p,i)=><polyline key={i} points={p.join(' ')} {...stroke}/>)}</>
  }
}

type Drag = {
  start: Point
  action: 'group' | 'pan' | 'move' | 'resize' | 'draw' | 'wrap' | 'range' | 'strike'
  line?:TextLine
  image?:PDFImage
  rendering?:boolean
  editOnClick?:boolean
  annotation?:Mark
  groupItem?:Member
  delta?:Point
  quick?:boolean
  range?:SelectionText
  anchor?:ReturnType<typeof cursorAt>
  selection?:SelectedPassage
  before?: Mark
  preview?: Mark
  points?: Point[]
  origin?: Point
  moved?: boolean
}
type SheetProps = { page: Page; scale: number; ui?: Interaction }
export function Sheet({page,scale,ui}: SheetProps) {
  const frame = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [visible,setVisible] = useState(false)
  const [lines,setLines] = useState<TextLine[]>([])
  const [images,setImages]=useState<PDFImage[]>([])
  const photoCanvas=useRef<HTMLCanvasElement>(null)
  const [error,setError] = useState(false)
  const [quick,setQuick]=useState<Quick>()
  const [offset,setOffset]=useState<Point>([0,0])
  const [smart,setSmart]=useState<Guides>({})
  const [range,setRange]=useState<SelectedPassage>()
  const [preview,setPreview] = useState<Mark>()
  const drag = useRef<Drag | undefined>(undefined)
  const { w,h } = visibleSize(page)
  const full = !!ui, tool = ui?.tool==='multi'?'select':ui?.tool ?? 'select'
  useEffect(()=>{setQuick(undefined)},[ui?.tool,page,visible,scale])
  const {id, source, index, cuts} = page

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting),
      {rootMargin: full ? '520px' : '220px'})
    observer.observe(frame.current!)
    return () => observer.disconnect()
  },[full])

  useEffect(() => {
    if (!source || !visible) return
    let stale = false
    const target = canvas.current!
    const render = async () => {
      const ratio = Math.min(3,Math.max(window.devicePixelRatio, full ? 1.65 : 2))
      const result = await request('raster', {
        page: { ...page, marks:[] }, scale:scale*ratio, lines:full,
      })
      if (stale) return
      for (const face of new Set(result.lines.map(l=>l.face))) void loadTypeface(face).catch(()=>{})
      target.width = result.width
      target.height = result.height
      target.getContext('2d')!.putImageData(new ImageData(result.pixels,result.width,result.height),0,0)
      setLines(result.lines)
      setImages(result.images)
      setError(false)
    }
    const handle = setTimeout(() => render().catch(() => { if (!stale) setError(true) }), full ? 20 : 60)
    return () => { stale=true; clearTimeout(handle) }
  },[visible,source,index,cuts,page.imageMoves,scale,full])

  // Redraw the actual page in paint order during a drag. Limit the worker
  // to one preview in flight and discard obsolete pointer positions.
  async function previewPhoto(state:Drag) {
    if (state.rendering) return
    state.rendering=true
    try {
      let last:Mark|undefined
      while (state===drag.current && state.image && state.preview && state.preview!==last) {
        last=state.preview
        const result=await request('raster',{
          page:{...page,marks:[],imageMoves:imageMoves(page,state.image,last)},
          scale:Math.min(scale,Math.sqrt(1100000/(page.w*page.h))),lines:false
        })
        const target=photoCanvas.current
        if (state!==drag.current || !target) break
        target.width=result.width
        target.height=result.height
        target.getContext('2d')!.putImageData(new ImageData(result.pixels,result.width,result.height),0,0)
        target.hidden=false
      }
    } catch { /* The selection outline still tracks the pointer. */ }
    finally {state.rendering=false}
  }

  function point(event: ReactPointer<SVGSVGElement>, turn=page.turn): Point {
    const rect = event.currentTarget.getBoundingClientRect()
    return transform([clamp((event.clientX-rect.left)/scale,0,w),clamp((event.clientY-rect.top)/scale,0,h)],
      between(page,page.turn,turn))
  }
  function targetMark(target: EventTarget) {
    const key = (target as Element).closest('[data-mark]')?.getAttribute('data-mark')
    return page.marks.find(m=>m.id===key)
  }
  function targetImage(target:EventTarget) {
    const key=(target as SVGElement).dataset.pdfImage
    return key===undefined?undefined:images.find(image=>image.key===key)
  }
  const grid=gridFor({w,h},page.grid)
  const area=contentBox({w,h},grid)
  function snap(x:number,y:number):Point {
    if (!ui?.guides) return [x,y]
    const nearest=(pos:number,points:number[])=>points.find(v=>Math.abs(pos-v)*scale<5)??pos
    return [nearest(x,[0,...columnEdges(area.w,grid),area.w].map(v=>area.x+v)),nearest(y,[area.y,h-area.y])]
  }
  function magnet(items:Member[],dx:number,dy:number,free:boolean):Point {
    if (free) {setSmart({});return [dx,dy]}
    const others:Member[]=[...page.marks.filter(m=>!m.anchor && m.kind!=='redact').map(mark=>({mark})),
      ...images.map(image=>({mark:imageAt(page,image),image}))]
    const targets=frames(page,others.filter(m=>!items.some(v=>matches(m,v))))
    targets.push(sheetBox(page))
    if (ui?.guides) targets.push(area)
    const outer=union(frames(page,items))
    const hit=guideMatch({...outer,x:outer.x+dx,y:outer.y+dy},targets,scale)
    setSmart(hit.lines)
    return [dx+hit.dx,dy+hit.dy]
  }
  function selectedLine(line:TextLine) {
    const original=ui?.original?.line
    return original===line || (original?.text===line.text && original.rect.every((v,i)=>line.rect[i]===v))
  }
  function start(event: ReactPointer<SVGSVGElement>) {
    if (!ui || event.button !== 0 || !event.isPrimary) return
    const svg = event.currentTarget, target = event.target as SVGElement
    const hit=targetMark(target)
    if (tool==='select' && hit?.kind==='redact' && hit.anchor) {ui.select(hit);return}
    const annotation=hit?.anchor?hit:undefined
    const [px,py]=point(event,0)
    const underneath=annotation?.anchor?.target
      ?page.marks.find(m=>m.id===annotation.anchor!.target && m.kind==='text'):undefined
    const line=lines[Number(target.dataset.line)]??(annotation && !underneath?lines.find(({rect:[l,t,r,b]})=>
      px>=l && px<=r && py>=t && py<=b):undefined)
    const original=line ? (selectedLine(line) ? ui.original!.mark : lineToMark(line,page)) : undefined
    const photo=tool==='select'?targetImage(target):undefined
    const item=photo?imageAt(page,photo):original??underneath??hit
    const p=point(event)
    if (tool==='select' && item && (ui.tool==='multi' || event.ctrlKey || event.metaKey || event.shiftKey && item.kind!=='text')) {
      const member={mark:item,line,image:photo}
      if (ui.group?.some(v=>matches(member,v))) {
        drag.current={start:p,action:'group',groupItem:member}
        svg.setPointerCapture(event.pointerId)
      } else ui.toggle(member)
      return
    }
    const quickSelection=tool==='passage' || tool==='select' && event.altKey && item?.kind==='text'
    if (quickSelection || tool==='note' || (isTextMarkup(tool) && !event.altKey) || (tool==='select' && event.shiftKey && item?.kind==='text')) {
      const source=item?.kind==='text' && !original?item:undefined
      const runs=source?markRuns(source):pdfRuns(lines)
      const turn=source?.turn??0
      const start=point(event,turn)
      if (runs.length && (source || line || item?.anchor || runs.some(r=>
        start[1]>=r.rect[1]-2 && start[1]<=r.rect[3]+2 && start[0]>=r.rect[0]-8 && start[0]<=r.rect[2]+8))) {
        const range={runs,turn,source}
        drag.current={action:'range',start,range,quick:quickSelection,anchor:cursorAt(runs,start),
          before:annotation?.kind==='note'?annotation:item?.kind==='note'?item:undefined,origin:p}
        svg.setPointerCapture(event.pointerId)
        return
      }
      if (quickSelection) {ui.notify('文字の上をドラッグしてください');return}
      if (!isTextMarkup(tool)) {
        ui.edit({page,point:p,note:true,mark:item?.kind==='note'?item:undefined})
        return
      }
    }
    if (item?.locked && tool!=='hand' && tool!=='frame') {ui.select(item);return}
    if (tool==='text' && item?.kind!=='text') {ui.edit({page,point:p});return}
    if ((tool==='select' || tool==='text') && item) {
      if (photo) ui.selectImage(photo)
      else if (tool==='select') ui.select(item,line,lines)
      if (item.anchor) {
        if (item.kind==='note') ui.edit({page,point:p,note:true,mark:item})
        return
      }
      const action=target.dataset.resize==='wrap'?'wrap':target.dataset.resize?'resize':'move'
      drag.current={start:point(event,item.turn),before:item,action,line,image:photo,annotation,editOnClick:tool==='text'}
    } else if (tool==='select' || tool==='hand') {
      ui.select()
      if (event.pointerType==='touch' && tool==='select') return
      const scroller = svg.closest('.scroll-area')!
      drag.current = { start:[event.clientX,event.clientY], action:'pan',
        origin:[scroller.scrollLeft, scroller.scrollTop] }
    } else if (tool==='frame') {
      const start=snap(...p)
      const mark=textFrame({x:start[0],y:start[1],w:0,h:0},page.turn,grid)
      drag.current={start,before:mark,action:'draw'}
    } else if (tool==='strike') {
      drag.current={start:p,action:'strike'}
    } else if (isShape(tool) || tool==='pen' || tool==='highlight' || tool==='redact') {
      const mark: Mark = { ...ui.style, id:uid(), kind:tool, turn:page.turn,
        x:p[0], y:p[1], w:0, h:0 }
      drag.current = { start:p, action:'draw', before:mark, points:[p] }
    }
    if (drag.current) svg.setPointerCapture(event.pointerId)
  }

  function move(event: ReactPointer<SVGSVGElement>) {
    const state = drag.current
    if (!state || !event.isPrimary) return
    const { action, before, start, origin } = state
    if (action==='group' && ui?.group) {
      const [x,y]=point(event)
      if (Math.hypot(x-start[0],y-start[1])*scale<2 && !state.moved) return
      state.moved=true
      state.delta=groupShift(page,ui.group,...magnet(ui.group,x-start[0],y-start[1],event.altKey))
      setOffset(state.delta)
      return
    }
    if (action==='pan') {
      event.currentTarget.closest('.scroll-area')!.scrollTo(
        origin![0]+start[0]-event.clientX, origin![1]+start[1]-event.clientY)
      return
    }
    if (action==='strike') {
      const [x]=point(event),[left,y]=start
      if (Math.abs(x-left)*scale<2) {state.preview=undefined;setPreview(undefined);return}
      const box:SelectedPassage={turn:page.turn,anchor:{quote:'',rects:[
        [Math.min(left,x),Math.max(0,y-7),Math.max(left,x),Math.min(h,y+7)]
      ]}}
      state.preview=textMarkup('strike',box,ui!.style)
      setPreview(state.preview)
      return
    }
    if (action==='range') {
      const range=state.range!
      const end=point(event,range.turn)
      if (!state.moved && Math.hypot(end[0]-start[0],end[1]-start[1])*scale<2) return
      state.moved=true
      state.selection=passage(range,state.anchor!,cursorAt(range.runs,end))
      setRange(state.selection)
      return
    }
    if (!before) return
    let [x,y] = point(event, before.turn)
    if (before.turn===page.turn && (before.kind==='text' || before.kind==='image')) {
      if (action==='draw') [x,y]=snap(x,y)
      if (action==='resize' || action==='wrap') {
        const [right,bottom]=snap(before.x+before.w+x-start[0],before.y+before.h+y-start[1])
        x=right-before.x-before.w+start[0];y=bottom-before.y-before.h+start[1]
      }
    }
    const dx=x-start[0], dy=y-start[1]
    if (!state.moved && Math.hypot(dx,dy)*scale < 1.5) return
    state.moved = true
    const mark = { ...before }
    const frame = sizeAt(page,mark.turn)
    if (action==='move') {
      let left=mark.x+dx,top=mark.y+dy
      if (mark.turn===page.turn && ui?.guides && !event.altKey) {
        const [gx,gy]=snap(left,top)
        const [sx,sy]=magnet([{mark:before,image:state.image,line:state.line}],gx-mark.x,gy-mark.y,false)
        left=mark.x+sx;top=mark.y+sy
      } else setSmart({})
      Object.assign(mark,state.image?atPosition(page,mark,left,top,state.image):placeText(mark,frame,left,top))
    } else if (action==='wrap') {
      const width=clamp(mark.w+dx,Math.min(mark.size,mark.w),frame.w-mark.x)
      if (mark.frame) Object.assign(mark,previewFrame(ui!.pages,{...mark,w:width}))
      else {
        const resized=resizeText(mark,width)
        if (resized.overflow || resized.h>frame.h+.001) return
        Object.assign(mark,resized,{y:Math.min(mark.y,frame.h-resized.h)})
      }
    } else if (action==='resize') {
      if (!mark.frame && !mark.fit && ['text','image','signature'].includes(mark.kind)) {
        const factor = clamp(1+(dx*mark.w+dy*mark.h)/(mark.w**2+mark.h**2),
          5/Math.max(mark.w,mark.h),Math.min((frame.w-mark.x)/mark.w,(frame.h-mark.y)/mark.h))
        mark.w *= factor; mark.h *= factor; mark.size *= factor
        if (mark.kind==='signature') mark.width *= factor
        if (mark.flow) Object.assign(mark,flowText(mark))
      } else {
        mark.w = clamp(mark.w+dx,mark.frame?12:.2,frame.w-mark.x)
        mark.h = clamp(mark.h+dy,mark.frame?12:.2,frame.h-mark.y)
        if (mark.frame) Object.assign(mark,previewFrame(ui!.pages,mark))
      }
    } else if (mark.kind==='pen') {
      state.points!.push([x,y])
      Object.assign(mark,pathBounds([state.points!]))
      mark.paths = normalize([state.points!],mark)
    } else {
      mark.x = Math.min(start[0],x); mark.y = Math.min(start[1],y)
      mark.w = Math.max(.1,Math.abs(dx)); mark.h = Math.max(.1,Math.abs(dy))
      if (mark.kind==='highlight' && mark.h < 7) {
        mark.h = 12; mark.y = start[1]-6
      }
      mark.flipX = dx<0; mark.flipY = dy<0
    }
    state.preview=mark
    if (state.image) void previewPhoto(state)
    setPreview(mark)
  }
  function stop(cancel=false,x=0,y=0) {
    const state = drag.current
    drag.current = undefined
    if (photoCanvas.current) photoCanvas.current.hidden=true
    setPreview(undefined);setRange(undefined);setOffset([0,0]);setSmart({})
    if (cancel || !state || !ui) return
    if (state.action==='group') {
      if (state.delta) ui.arrange(state.delta)
      else if (state.groupItem) ui.toggle(state.groupItem)
      return
    }
    if (state.action==='strike') {
      if (state.preview) ui.commit(page,state.preview,'create')
      else ui.notify('線の始点から終点までドラッグしてください')
      return
    }
    if (state.action==='range') {
      if (state.quick) {
        const row=state.anchor!.row
        const selection=state.selection??(!state.moved?passage(state.range!,{row,char:0},
          {row,char:state.range!.runs[row].stops.length-1}):undefined)
        if (selection) setQuick({selection,range:state.range!,x,y})
        return
      }
      if (isTextMarkup(tool)) {
        const row=state.anchor!.row
        const selected=state.selection??(!state.moved?passage(state.range!,{row,char:0},
          {row,char:state.range!.runs[row].stops.length-1}):undefined)
        if (selected) ui.commit(page,textMarkup(tool,selected,ui.style),'create',{runs:state.range!.runs})
        else ui.notify('文字の上をドラッグして選択してください')
      } else if (state.selection) ui.edit({page,point:state.origin!,passage:state.selection,note:true})
      else if (!state.moved) ui.edit({page,point:state.origin!,mark:state.before,note:true})
      else ui.notify('文字の上をドラッグして選択してください')
      return
    }
    if (state.before?.frame && state.action==='draw') {
      const m=state.preview??state.before
      if (m.w<12 || m.h<12) Object.assign(m,area)
      if (m.w<230) m.frame={...m.frame!,columns:1}
      ui.edit({page,mark:m,point:state.start})
    } else if (state.preview) ui.commit(page,state.preview,state.action==='draw'?'create':'move',{line:state.line,image:state.image})
    else if (state.annotation) {
      if (state.annotation.kind==='note') ui.edit({page,point:state.start,mark:state.annotation,note:true})
      else ui.select(state.annotation)
    }
    else if (state.editOnClick) ui.edit({page,point:state.start,mark:state.line?undefined:state.before,line:state.line,lines})
    else if (state.before?.kind==='note') ui.edit({page,point:state.start,note:true,mark:state.before})
  }

  const shownRange=quick?.selection??range
  const baseMarks=preview?.kind==='text' && drag.current?.action!=='draw' && !drag.current?.line ?
    followNotes(page.marks.map(m=>m.id===preview.id?preview:m)):page.marks
  const marks=preview?.kind==='image' && !drag.current?.image
    ?page.marks.map(m=>m.id===preview.id?preview:m)
    :preview && !drag.current?.image && baseMarks===page.marks ? [...page.marks.filter(m=>m.id!==preview.id),preview] : baseMarks
  // Review highlights remain clickable above the text even when that text
  // was converted from the source PDF after the comment was created.
  const layers=marks.filter(m=>m.kind!=='redact')
  const ordered=[...layers.filter(m=>!m.anchor),...layers.filter(m=>m.anchor && m.kind!=='strike'),
    ...layers.filter(m=>m.kind==='strike'),...marks.filter(m=>m.kind==='redact')]
  const selection=ui?.original
  function widthHandle(m:Mark,idx?:number) {
    const edge=6/scale, cx=m.x+m.w+pad, cy=m.y+m.h/2
    return <rect className="width-handle" data-resize="wrap" data-line={idx} aria-label="折り返し幅を変更"
      x={cx-edge*.63} y={cy-edge} width={edge*1.26} height={edge*2} rx={1.6/scale}>
      <title>左右にドラッグして折り返し幅を変更</title></rect>
  }
  const matrix = (turn: number) => 'matrix('+between(page,turn,page.turn).join(',')+')'
  const handle = 5/scale, pad = 3/scale
  const canvasStyle={width:page.w*scale,height:page.h*scale,transform:'matrix('+between(page,0,page.turn)
    .map((v,i)=>i<4?v:v*scale).join(',')+')'}
  return <div className="sheet" ref={frame} style={{width:w*scale,height:h*scale}}>
    {visible && <>
      {source && <canvas ref={canvas} aria-hidden style={canvasStyle}/>}
      {source && full && drag.current?.image && <canvas ref={photoCanvas} className="image-drag" hidden aria-hidden style={canvasStyle}/>}
      {error && <div className="render-error">表示できません</div>}
      <svg className={'paper-layer '+tool} viewBox={`0 0 ${w} ${h}`}
        onPointerDown={start} onPointerMove={move} onPointerUp={e=>stop(false,e.clientX,e.clientY)} onPointerCancel={()=>stop(true)}
        onDoubleClick={event=>{
          if (!ui || ui.tool!=='select') return
          // Pointer capture routes the click to the SVG root even for a static double-click.
          const target = document.elementFromPoint(event.clientX, event.clientY) ?? event.target
          const mark = targetMark(target)
          if (targetImage(target) || (mark?.kind==='image' && !mark.locked)) {focusPosition();return}
          const line=lines[Number((target as SVGElement).dataset.line)]
          if (!mark?.locked && (mark?.kind==='text' || line)) ui.edit({ page, point:[0,0], line, lines, mark:line?undefined:mark })
        }}>
        {ui && tool==='select' && images.map(item=>{
          const moving=drag.current?.image?.key===item.key
          const m=moving && preview?preview:imageAt(page,item)
          const selected=ui.selected===m.id
          return <rect key={m.id} data-pdf-image={item.key} aria-label="PDF内の画像"
            className={'image-hit'+(selected?' selection':'')} x={m.x} y={m.y} width={m.w} height={m.h}
            fill="transparent" vectorEffect="non-scaling-stroke"/>
        })}
        {ui && (tool==='text'||tool==='select'||tool==='passage'||tool==='note'||isTextMarkup(tool)) && <g transform={matrix(0)}>
          {lines.map(({rect,text},i)=>{
            if (page.cuts.includes(rect)) return null
            const { x,y,w,h } = boxFor(rect)
            return <rect key={i} data-line={i} className={'text-hit'+(selectedLine(lines[i])?' current-line':'')} aria-label={text}
              x={x} y={y} width={w} height={h}/>
          })}
        </g>}
        {selection && !preview && <g transform={matrix(0)}>
          {widthHandle(selection.mark,lines.findIndex(selectedLine))}
        </g>}
        {page.folio && <g pointerEvents="none"><Artwork mark={page.folio}/></g>}
        {ordered.map(mark=>{
          const chosen = ui?.selected===mark.id
          return <g key={mark.id} transform={matrix(mark.turn)} data-mark={mark.id}
            className={'mark '+mark.kind}>
            <Artwork mark={mark}/>
            {chosen && mark.anchor && mark.kind!=='note' && <g pointerEvents="none">
              {mark.anchor.rects.map(([l,t,r,b],i)=><rect key={i} className="selection" fill="none"
                x={l-1} y={t-1} width={r-l+2} height={b-t+2} vectorEffect="non-scaling-stroke"/>)}
            </g>}
            {ui && mark.frame && (ui.guides || chosen || preview===mark) && <g pointerEvents="none">
              <rect x={mark.x} y={mark.y} width={mark.w} height={mark.h} fill="none"
                stroke={mark.overflow?'#e5362b':'#2a8add80'} strokeDasharray="3 3" vectorEffect="non-scaling-stroke"/>
              {columnEdges(mark.w,mark.frame).map((x,i)=><path key={i} d={'M'+(x+mark.x)+' '+mark.y+' v'+mark.h}
                stroke="#4596dd70" vectorEffect="non-scaling-stroke" strokeDasharray="2 3"/>)}
            </g>}
            {ui && !!mark.overflow && <g transform={'translate('+(mark.x+mark.w)+' '+(mark.y+mark.h-17/scale)+') scale('+1/scale+')'}>
              <rect x="-6" y="-6" width="12" height="12" fill="white" stroke="#e5362b" strokeWidth="1.5"/>
              <path d="M-3 0h6M0 -3v6" stroke="#e5362b" strokeWidth="1.7"/>
            </g>}
            {ui && !mark.anchor && <>
              <rect className={chosen?'selection':'target'} x={mark.x-pad} y={mark.y-pad}
                width={mark.w+2*pad} height={mark.h+2*pad} fill="transparent" vectorEffect="non-scaling-stroke"/>
              {chosen && !mark.locked && mark.kind!=='note' && <circle data-resize="true" className="resize"
                cx={mark.x+mark.w+pad} cy={mark.y+mark.h+pad} r={handle} fill="white"
                stroke="#1d6be8" strokeWidth="1.7" vectorEffect="non-scaling-stroke"/>}
              {chosen && !mark.locked && mark.kind==='text' && widthHandle(mark)}
            </>}
          </g>
        })}
        {shownRange && <g transform={matrix(shownRange.turn)} pointerEvents="none" className="range-selection">
          {shownRange.anchor.rects.map(([x,y,r,b],i)=><rect key={i} x={x} y={y} width={r-x} height={b-y}
            fill="#247bf3" opacity=".32"/>)}
        </g>}
        {ui?.guides && <g pointerEvents="none" fill="none" className="guides">
          <rect x={area.x} y={area.y} width={area.w} height={area.h} stroke="#bf5bb67a" vectorEffect="non-scaling-stroke"/>
          {columnEdges(area.w,grid).map((x,i)=><path key={i} d={'M'+(x+area.x)+' '+area.y+' v'+area.h}
            stroke="#18acc575" vectorEffect="non-scaling-stroke"/>)}
        </g>}
        {ui?.group && <g className="group-selection" pointerEvents="none" transform={'translate('+offset.join(' ')+')'}>
          {frames(page,ui.group).map(({x,y,w,h},i)=><rect key={i} className="selection" fill="#226cf109"
            x={x} y={y} width={w} height={h} vectorEffect="non-scaling-stroke"/>)}
        </g>}
        <g className="smart-guides" pointerEvents="none" stroke="#ee2696" fill="none">
          {smart.x!==undefined && <path d={'M'+smart.x+' 0v'+h} vectorEffect="non-scaling-stroke"/>}
          {smart.y!==undefined && <path d={'M0 '+smart.y+'h'+w} vectorEffect="non-scaling-stroke"/>}
        </g>
        {ui?.hits.filter(hit=>hit.id===id).map((hit,i)=>{
          const {x,y,w,h} = boxFor(hit.rect)
          return <rect key={i} transform={matrix(hit.turn)} x={x} y={y} width={w} height={h}
            fill={hit===ui.hit?'#ff9320':'#ffde38'} opacity={.55} pointerEvents="none"/>
        })}
      </svg>
      {quick && ui && <QuickMenu state={quick} close={()=>setQuick(undefined)} notify={ui.notify}
        apply={kind=>{
          if (kind==='note') ui.edit({page,point:[0,0],passage:quick.selection,note:true})
          else ui.commit(page,textMarkup(kind,quick.selection,ui.ink(kind)),'create',{runs:quick.range.runs})
          setQuick(undefined)
        }}/>}
    </>}
  </div>
}
