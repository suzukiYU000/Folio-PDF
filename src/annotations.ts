import * as pdf from 'mupdf'
import type { PDFAnnotation, PDFPage, Point, Rect } from 'mupdf'
import { between, bounds, clamp, denormalize, transform, vertices } from './model'
import type { Mark, NativeStrike, Page } from './model'
import { historyBody, kinds } from './changes'
import type { Edit, PDFHistory } from './changes'

const historyPrefix='Folio-History-'
const subjectPrefix='Folio 変更履歴 · '

export const colorOf = (hex: string): [number,number,number] =>
  [parseInt(hex.slice(1,3),16)/255, parseInt(hex.slice(3,5),16)/255, parseInt(hex.slice(5,7),16)/255]

function stamp(a:PDFAnnotation, id:string, author:string, subject:string, text:string,
  created:number, modified:number) {
  a.setName(id)
  a.setAuthor(author)
  a.setSubject(subject)
  a.setContents(text)
  a.setCreationDate(new Date(created))
  a.setModificationDate(new Date(modified))
  a.update()
}

export function isHistory(a:PDFAnnotation) {
  return a.getType()==='Text' && a.getName().startsWith(historyPrefix) && a.getSubject().startsWith(subjectPrefix)
}

export function readStrikes(page:PDFPage):NativeStrike[] {
  if (!page.getObject().get('Annots').length) return []
  const annotations=page.getAnnotations()
  const replies=new Set(annotations.map(a=>a.getObject().get('IRT').asIndirect()))
  const strikes:NativeStrike[]=[]
  const locked=pdf.PDFAnnotation.IS_READ_ONLY|pdf.PDFAnnotation.IS_LOCKED|pdf.PDFAnnotation.IS_LOCKED_CONTENTS
  for (const [index,a] of annotations.filter(a=>a.getType()==='StrikeOut').entries()) {
    const quads=a.getQuadPoints()
    if (!quads.length || quads.some(([x,y,r,t])=>Math.abs(t-y)>.2 || r<=x)) continue
    const rects=quads.map(([x,y,r,t,l,b,u,v]):Rect=>[Math.min(x,l),Math.min(y,t,b,v),Math.max(r,u),Math.max(y,t,b,v)])
    const rgb=a.getColor()
    const color=rgb.length===3?'#'+rgb.map(n=>Math.round(clamp(n,0,1)*255).toString(16).padStart(2,'0')).join(''):'#e23735'
    const editable=!(a.getFlags()&locked) && !a.getContents() && !replies.has(a.getObject().asIndirect()) &&
      ((a.getName()||'').startsWith('Folio-Mark-') || rgb.length===3)
    strikes.push({index,rects,editable,color,author:a.hasAuthor()?a.getAuthor():''})
  }
  return strikes
}
export function removeStrikes(page:PDFPage,indices?:number[]) {
  if (!indices?.length) return
  const marks=page.getAnnotations().filter(a=>a.getType()==='StrikeOut')
  const allowed=new Set(readStrikes(page).filter(a=>a.editable).map(a=>a.index))
  for (const index of indices) {
    if (!allowed.has(index)) throw Error('取り消し線の位置を確認できません。')
    page.deleteAnnotation(marks[index])
  }
}

export function readHighlights(page:PDFPage):Rect[] {
  if (!page.getObject().get('Annots').length) return []
  const boxes:Rect[]=[]
  for (const a of page.getAnnotations()) if (a.getType()==='Highlight') {
    for (const [x,y,r,t,l,b,u,v] of a.getQuadPoints())
      boxes.push([Math.min(x,r,l,u),Math.min(y,t,b,v),Math.max(x,r,l,u),Math.max(y,t,b,v)])
  }
  return boxes
}

export function readHistory(page:PDFPage): PDFHistory[] {
  if (!page.getObject().get('Annots').length) return []
  return page.getAnnotations().filter(isHistory).map((a,i)=>{
    const title=a.getSubject().slice(subjectPrefix.length)
    const body=a.getContents().replace(/\r\n?/g,'\n')
    const detail=body.split('\n')[0]===title ? body.slice(title.length).trim() : body
    return {
      id:a.getName()+i, title, author:a.getAuthor() || 'Folio', detail, rect:a.getBounds(),
      time:a.getCreationDate().getTime() || a.getModificationDate().getTime() || 0,
    }
  })
}

export function removeHistory(page:PDFPage) {
  const annots=page.getAnnotations()
  const tracked=annots.filter(isHistory)
  const ids=new Set(tracked.map(a=>a.getObject().asIndirect()))
  // Preserve ordinary responses as standalone comments. Do not leave a reply
  // pointing at a removed history note, keeping its original text reachable.
  for (const a of annots) {
    const obj=a.getObject()
    if (ids.has(obj.get('IRT').asIndirect())) {
      obj.delete('IRT')
      obj.delete('RT')
    }
  }
  for (const a of tracked) page.deleteAnnotation(a)
}

export function addHistory(page:PDFPage, ref:Page, edits:Edit[]) {
  // Adobe's comments panel shows these standard Text annotations. Place the
  // pins beside the edit and stagger them when several changes share a line.
  const used=page.getAnnotations().filter(a=>a.getType()==='Text').map(a=>a.getBounds())
  const maxX=Math.max(0,ref.w-22), maxY=Math.max(0,ref.h-22)
  const rows=Math.max(1,Math.floor(ref.h/23))
  for (const edit of edits) {
    const box=edit.rect ? pdf.Rect.transform(edit.rect,between(ref,edit.turn??0,0)) : undefined
    const start=box ? (box[1]+box[3])/2-9 : 8
    const left=box && box[0]>=25 ? box[0]-24 : 4
    let x=0,y=0
    for (let slot=0;slot<=used.length*3+1;slot++) {
      x=clamp(left+23*Math.floor(slot/rows),0,maxX)
      y=clamp((Math.min(maxY,Math.max(0,start))+(slot%rows)*23)%(maxY+1),0,maxY)
      if (!used.some(b=>Math.abs(x-b[0])<20 && Math.abs(y-b[1])<20)) break
    }
    const a=page.createAnnotation('Text')
    a.setRect([x,y,x+18,y+18])
    a.setIcon('Note')
    a.setColor([1,.59,.12])
    a.setFlags(a.getFlags() & ~pdf.PDFAnnotation.IS_PRINT)
    stamp(a,historyPrefix+edit.id,edit.author,subjectPrefix+edit.title,historyBody(edit),edit.time,edit.time)
    used.push(a.getBounds())
  }
}

export function isMarkup(mark:Mark) {
  return !['text','image','signature'].includes(mark.kind)
}

// Coordinates in the editor can be in a later orientation than the underlying
// page. MuPDF maps the original visible page (including its CropBox) to PDF.
export function addMarkup(page:PDFPage,ref:Page,mark:Mark) {
  const matrix=between(ref,mark.turn,0)
  const point=(p:Point)=>transform(p,matrix)
  const [x,y,r,b]:Rect=pdf.Rect.transform(bounds(mark),matrix)
  let a:PDFAnnotation
  switch (mark.kind) {
    case 'strike': case 'note': {
      if (mark.anchor) {
        a=page.createAnnotation(mark.kind==='strike'?'StrikeOut':'Highlight')
        a.setQuadPoints(mark.anchor.rects.map(([l,t,r,b])=>[
          ...point([l,t]),...point([r,t]),...point([l,b]),...point([r,b])
        ]))
        if (mark.kind==='note') a.setOpacity(.46)
        break
      }
      a=page.createAnnotation('Text')
      const cx=(x+r)/2,cy=(y+b)/2
      a.setRect([cx-9,cy-9,cx+9,cy+9])
      a.setIcon('Comment')
      break
    }
    case 'highlight':
      a=page.createAnnotation('Highlight')
      const quads=mark.anchor?.rects??[bounds(mark)]
      a.setQuadPoints(quads.map(([l,t,right,bottom])=>[
        ...point([l,t]),...point([right,t]),...point([l,bottom]),...point([right,bottom]),
      ]))
      a.setOpacity(.48)
      break
    case 'rect':
    case 'ellipse':
      a=page.createAnnotation(mark.kind==='rect'?'Square':'Circle')
      a.setBorderWidth(mark.width)
      a.setRect([x,y,r,b])
      break
    case 'pen':
      a=page.createAnnotation('Ink')
      a.setInkList(denormalize(mark).map(stroke=>stroke.map(point)))
      a.setBorderWidth(mark.width)
      break
    case 'line':
    case 'arrow': {
      const [from,to]=vertices(mark)
      a=page.createAnnotation('Line')
      a.setLine(point(from),point(to))
      a.setBorderWidth(mark.width)
      if (mark.kind==='arrow') a.setLineEndingStyles('None','OpenArrow')
      break
    }
    default:return
  }
  a.setColor(colorOf(mark.color))
  stamp(a,'Folio-Mark-'+mark.id,mark.author || 'Folio',mark.anchor && mark.kind==='note'?'Folio 引用 · '+mark.anchor.quote:kinds[mark.kind],
    mark.text ?? '',mark.created ?? Date.now(),mark.modified ?? Date.now())
  if (mark.kind==='highlight') {
    // MuPDF's default rounded caps extend beyond the glyph boundaries.
    // Use rectangular caps to avoid a darker band between adjacent strokes.
    const ap=a.getObject().get('AP','N')
    const toPDF=pdf.Matrix.concat(matrix,pdf.Matrix.invert(page.getTransform()))
    const boxes=(mark.anchor?.rects??[bounds(mark)]).map(rect=>{
      const [l,t,r,b]=pdf.Rect.transform(rect,toPDF)
      return [l,t,r-l,b-t].map(n=>n.toFixed(5)).join(' ')+' re'
    })
    ap.put('Resources',{ExtGState:{Ink:{Type:'ExtGState',BM:'Multiply',ca:.48}}})
    ap.writeStream('q /Ink gs '+colorOf(mark.color).join(' ')+' rg\n'+boxes.join('\n')+'\nf Q\n')
  }
}
