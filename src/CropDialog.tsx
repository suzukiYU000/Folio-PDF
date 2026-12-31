import { useRef, useState } from 'react'
import { RotateCcw, ZoomIn } from 'lucide-react'
import { Button, Modal } from './controls'
import { Sheet } from './Sheet'
import { between, boxFor, clamp, imageBox } from './model'
import type { Mark, Page, PDFImage } from './model'
import { imageFrame, imageMoves } from './imageGeometry'

type Crop=NonNullable<Mark['crop']>
function original(item?:PDFImage):Crop {
  if (!item?.full) return {x:.5,y:.5,zoom:1}
  const full=boxFor(item.full),box=boxFor(item.rect)
  return {zoom:1,x:full.w-box.w>.001?(box.x-full.x)/(full.w-box.w):.5,
    y:full.h-box.h>.001?(box.y-full.y)/(full.h-box.h):.5}
}
export function CropDialog({page,mark,item,apply,close}:{
  page:Page;mark:Mark;item?:PDFImage;apply:(mark:Mark)=>void;close:()=>void
}) {
  const [crop,set]=useState<Crop|undefined>(mark.crop)
  const state=crop??original(item)
  const {x,y,w,h}=imageFrame(page,mark)
  const ratio=Math.min(510/w,Math.min(330,innerHeight*.39)/h,(innerWidth-84)/w)
  const scale=Math.min(ratio,2.5)
  const next:Mark={...mark,fit:'cover',crop}
  const canvas=item?{...page,imageMoves:imageMoves(page,item,next)}:{...page,source:'',marks:[next],folio:undefined}
  const full=item?.full?boxFor(item.full):imageBox({...next,crop:undefined})
  const frame=item?boxFor(item.rect):mark
  const dx=frame.w-full.w*state.zoom,dy=frame.h-full.h*state.zoom
  const drag=useRef<{x:number;y:number;start:Crop}|undefined>(undefined)
  return <Modal title="画像をトリミング" close={close}>
    <div className="crop-content">
      <div className="crop-stage">
        <div className="crop-window" style={{width:w*ratio,height:h*ratio}} aria-label="切り抜きプレビュー"
          onPointerDown={e=>{
            if (!e.isPrimary || e.button!==0) return
            drag.current={x:e.clientX,y:e.clientY,start:state}
            e.currentTarget.setPointerCapture(e.pointerId)
          }} onPointerMove={e=>{
            const d=drag.current
            if (!d || !e.isPrimary) return
            const [a,b,c,f]=between(page,page.turn,item?0:mark.turn)
            const ux=(e.clientX-d.x)/ratio,uy=(e.clientY-d.y)/ratio
            set({...d.start,x:dx<-.001?clamp(d.start.x+(a*ux+c*uy)/dx,0,1):d.start.x,
              y:dy<-.001?clamp(d.start.y+(b*ux+f*uy)/dy,0,1):d.start.y})
          }} onLostPointerCapture={()=>{drag.current=undefined}}>
          <div style={{transformOrigin:'top left',transform:'translate('+(-x*ratio)+'px,'+(-y*ratio)+'px) scale('+ratio/scale+')'}}>
            <Sheet page={canvas} scale={scale}/>
          </div>
          <i/>
        </div>
      </div>
      <div className="crop-fields">
        <label><ZoomIn/>倍率<input type="range" aria-label="画像の倍率" min="100" max="800" step="1" value={Math.round(state.zoom*100)}
          onChange={e=>set({...state,zoom:Number(e.target.value)/100})}/><b>{Math.round(state.zoom*100)}%</b></label>
        {(['x','y'] as const).map((k,i)=><label key={k}>{i?'縦位置':'横位置'}
          <input type="range" disabled={(i?dy:dx)>=-.001} aria-label={i?'切り抜き縦位置':'切り抜き横位置'}
            min="0" max="100" step="1" value={Math.round(state[k]*100)} onChange={e=>set({...state,[k]:Number(e.target.value)/100})}/>
          <b>{Math.round(state[k]*100)}%</b></label>)}
      </div>
      <small>写真をドラッグして表示位置を調整します。枠の外側の画像データは残ります。</small>
    </div>
    <footer><Button label="切り抜きをリセット" onClick={()=>set(undefined)}><RotateCcw/>リセット</Button>
      <span className="fill"/><Button label="キャンセル" onClick={close}>キャンセル</Button>
      <Button label="トリミングを適用" className="primary" onClick={()=>apply(next)}>適用</Button></footer>
  </Modal>
}
