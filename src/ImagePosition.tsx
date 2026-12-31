import { AlignHorizontalJustifyCenter, AlignVerticalJustifyCenter, Move, RotateCcw } from 'lucide-react'
import { Button } from './controls'
import { atPosition, imageArea, imageAt, imageFrame } from './imageGeometry'
import { inMM, mm } from './layout'
import type { Mark, Page, PDFImage } from './model'

export function focusPosition() {
  const field=document.querySelector<HTMLInputElement>('.image-position input')
  field?.focus()
  field?.select()
}

export function ImagePosition({page,mark,item,move}:{
  page:Page; mark:Mark; item?:PDFImage; move:(m:Mark)=>void
}) {
  const area=imageArea(page,item)
  const {x,y,w,h}=imageFrame(page,mark)
  function apply(left:number,top:number) {
    move(atPosition(page,mark,left,top,item))
  }
  function axis(axis:'x'|'y',value:number) {
    const label=axis.toUpperCase()
    return <label className="image-axis">{label}
      <input aria-label={label} type="number" key={mark.id+axis+value} defaultValue={inMM(value)}
        step="0.1" onFocus={e=>e.target.select()} onBlur={e=>{
          const input=e.currentTarget,n=input.valueAsNumber
          input.value=String(inMM(value))
          if (Number.isFinite(n) && n!==inMM(value))
            axis==='x'?apply(n*mm,y):apply(x,n*mm)
        }} onKeyDown={e=>{
          if (e.key==='Escape') e.currentTarget.value=String(inMM(value))
          if (e.key==='Enter' || e.key==='Escape') {e.preventDefault();e.currentTarget.blur()}
        }}/>
      <small>mm</small>
    </label>
  }
  return <div className="image-position" role="group" aria-label="画像の位置">
    <strong title="ドラッグで移動、矢印キーで微調整"><Move/>{item?'PDF内の画像':'画像の位置'}</strong>
    {axis('x',x)}{axis('y',y)}
    <div className="group">
      <Button label="画像を左右中央に配置" onClick={()=>apply(area.x+(area.w-w)/2,y)}><AlignHorizontalJustifyCenter/></Button>
      <Button label="画像を上下中央に配置" onClick={()=>apply(x,area.y+(area.h-h)/2)}><AlignVerticalJustifyCenter/></Button>
      {item && <Button label="PDFの元の位置に戻す" disabled={!page.imageMoves?.some(m=>m.key===item.key && (Math.abs(m.dx)+Math.abs(m.dy)>.00001))}
        onClick={()=>move({...imageAt({...page,imageMoves:[]},item),crop:mark.crop})}><RotateCcw/></Button>}
    </div>
  </div>
}
