import type { Rect } from 'mupdf'
import { between, bounds, boxFor, clamp, defaults, transform, visibleSize } from './model'
import type { Box, Mark, Page, PDFImage } from './model'

// The inspector uses the top left of the visible sheet, including after
// rotation. Source edits are always stored relative to the unrotated PDF.
function turnBox(page:Page,rect:Rect,from:number,to:number):Box {
  const matrix=between(page,from,to)
  const [a,b]=transform([rect[0],rect[1]],matrix)
  const [c,d]=transform([rect[2],rect[3]],matrix)
  return {x:Math.min(a,c),y:Math.min(b,d),w:Math.abs(c-a),h:Math.abs(d-b)}
}
export function imageAt(page:Page,image:PDFImage):Mark {
  const move=page.imageMoves?.find(m=>m.key===image.key)
  const base=boxFor(image.rect)
  base.x+=move?.dx??0
  base.y+=move?.dy??0
  return {...defaults,...turnBox(page,bounds(base),0,page.turn),kind:'image',turn:page.turn,crop:move?.crop,
    id:'pdf-image:'+page.id+':'+image.key}
}
export const imageFrame=(page:Page,m:Mark)=>turnBox(page,bounds(m),m.turn,page.turn)
export const imageArea=(page:Page,item?:PDFImage)=>item?turnBox(page,item.limit,0,page.turn):{x:0,y:0,...visibleSize(page)}
export function atPosition(page:Page,m:Mark,left:number,top:number,item?:PDFImage):Mark {
  const area=imageArea(page,item)
  const frame=imageFrame(page,m)
  const x=clamp(left,area.x,area.x+area.w-frame.w)
  const y=clamp(top,area.y,area.y+area.h-frame.h)
  const [a,b,c,d]=between(page,page.turn,m.turn)
  return {...m,x:m.x+a*(x-frame.x)+c*(y-frame.y),y:m.y+b*(x-frame.x)+d*(y-frame.y)}
}
export function imageMoves(page:Page,item:PDFImage,mark:Mark) {
  const {x,y}=turnBox(page,bounds(mark),mark.turn,0)
  const dx=x-item.rect[0],dy=y-item.rect[1]
  const other=(page.imageMoves??[]).filter(m=>m.key!==item.key)
  if (mark.crop || Math.abs(dx)>.00001 || Math.abs(dy)>.00001) other.push({key:item.key,dx,dy,image:item,crop:mark.crop})
  return other
}
