// MuPDF objects stay in the worker. Exports are made on a fresh copy so undo,
// redraw, repeated downloads and failed writes never change a source document.
import * as pdf from 'mupdf'
import { copyDict, pageImages } from './pdfImages'
import bundled from './fonts.json'
import type { Point, Rect, PDFDocument, PDFPage, PDFObject } from 'mupdf'
import { hasRedactions, visibleSize, between, bounds, denormalize, vertices, rowsOf, imageBox } from './model'
import type { Face, Hit, Comment, Mark, Page, PDFImage, Raster, Size, TextLine } from './model'

import { addHistory, addMarkup, colorOf, isMarkup, readHighlights, readStrikes, removeStrikes, readHistory, removeHistory } from './annotations'
import type { Edit, PDFHistory, Review } from './changes'

type Source = { data: Uint8Array; doc: PDFDocument; forms: boolean; primary: boolean }
const sources = new Map<string, Source>()
const fonts = new Map<Face, pdf.Font>()

export function releaseSources({keys}:{keys:string[]}) {
  for (const key of keys) {
    sources.get(key)?.doc.destroy()
    sources.delete(key)
  }
  pdf.emptyStore()
}

export function setFonts(data: Record<Face, Uint8Array>) {
  for (const name of Object.keys(data) as Face[]) fonts.set(name, new pdf.Font(name, data[name]))
}

export function fontAdvance(face:string,char:string) {
  const font=fonts.get(face)
  if (!font) throw Error('書体が見つかりません。')
  return font.advanceGlyph(font.encodeCharacter(char.codePointAt(0)!))
}

export function missingGlyph({face,text}: {face:Face; text:string}) {
  const font = fonts.get(face)!
  for (const char of new Set(text)) {
    if (char !== '\n' && !font.encodeCharacter(char.codePointAt(0)!)) return char
  }
  return ''
}

function signed(field: PDFObject, depth = 0, inherited = ''): boolean {
  if (depth > 32) throw Error('フォームの構造を確認できません。')
  const type = field.get('FT').asName() || inherited
  if (type === 'Sig' && !field.get('V').isNull()) return true
  const kids = field.get('Kids')
  for (let i=0; i<kids.length; i++) if (signed(kids.get(i), depth+1, type)) return true
  return false
}

export function openFile({ key, data, primary, expected }: { key: string; data: Uint8Array; primary: boolean; expected?:Size[] }) {
  let doc: PDFDocument | undefined
  try {
    doc = new pdf.PDFDocument(data)
    if (doc.needsPassword() || !doc.getTrailer().get('Encrypt').isNull() || !doc.hasPermission('edit'))
      throw Error('暗号化されたPDF、または編集が制限されたPDFには対応していません。')
    const root = doc.getTrailer().get('Root')
    const fields = root.get('AcroForm', 'Fields')
    for (let i=0; i<fields.length; i++) {
      if (signed(fields.get(i))) throw Error('電子署名済みのPDFは署名を保護するため編集できません。')
    }
    const forms = fields.length > 0 || !root.get('AcroForm','XFA').isNull()
    if (forms && !primary) throw Error('フォームのあるPDFは単独で開いてください。')
    const sizes: Size[] = []
    const previous: PDFHistory[][] = []
    const highlights:Rect[][]=[]
    const strikes=[]
    const count = doc.countPages()
    if (count < 1) throw Error('ページがありません。')
    for (let i=0; i<count; i++) {
      const page = doc.loadPage(i)
      const [x, y, r, b] = page.getBounds()
      previous.push(readHistory(page))
      highlights.push(readHighlights(page))
      strikes.push(readStrikes(page))
      page.destroy()
      if (!(r > x && b > y && r-x <= 100000 && b-y <= 100000))
        throw Error('このPDFのページサイズには対応していません。')
      sizes.push({ w: r-x, h: b-y })
    }
    if (expected && (sizes.length!==expected.length ||
      sizes.some((s,i)=>Math.abs(s.w-expected[i].w)>.1 || Math.abs(s.h-expected[i].h)>.1)))
      throw Error('編集用ファイル内のPDFとページ構成が一致しません。')
    sources.set(key, { data, doc, forms, primary })
    return { sizes, forms, previous, highlights, strikes }
  } catch (e) {
    doc?.destroy()
    if (e instanceof Error && /[ぁ-んァ-ヶ一-龠]/.test(e.message)) throw e
    throw Error('PDFを開けませんでした。ファイルの形式や破損を確認してください。')
  }
}

// Use only the central band of the line. Adjacent rows often have overlapping
// ascender / descender boxes. Only remove text, leaving images and paths intact.
function removeLines(page: PDFPage, cuts: Rect[]) {
  for (const [x,y,r,b] of cuts) {
    const a = page.createAnnotation('Redact')
    const dx = Math.min((r-x)*.1, .3)
    a.setRect([x+dx, y+(b-y)*.43, r-dx, y+(b-y)*.57])
    a.applyRedaction(0, pdf.PDFPage.REDACT_IMAGE_NONE, pdf.PDFPage.REDACT_LINE_ART_NONE,
      pdf.PDFPage.REDACT_TEXT_REMOVE)
  }
}

function readPage<T>(ref: Page, fn: (page: PDFPage,images:PDFImage[]) => T, inspect=false): T {
  const source = sources.get(ref.source)
  if (!source) throw Error('ページが見つかりません。')
  const temp = ref.cuts.length || ref.imageMoves?.length || ref.dismissedStrikes?.length ? new pdf.PDFDocument(source.data) : undefined
  const page = (temp ?? source.doc).loadPage(ref.index)
  try {
    const images=inspect || ref.imageMoves?.length ? pageImages(temp??source.doc,page,ref.imageMoves) : []
    removeStrikes(page,ref.dismissedStrikes)
    removeLines(page, ref.cuts)
    return fn(page,images)
  } finally {
    page.destroy()
    temp?.destroy()
  }
}

function linesOf(page: PDFPage): TextLine[] {
  const lines: TextLine[] = []
  // Existing widgets and annotation appearances are not page text.
  const list = page.toDisplayList(false)
  const text = list.toStructuredText('inhibit-spaces')
  list.destroy()
  let line: TextLine | undefined
  text.walk({
    beginLine(rect, mode, dir) {
      line = mode === 0 && dir[0] > .999 ?
        { rect, stops:[], text: '', size: 0, face: 'gothic', bold: false, color: '#000000', baseline: [0,0] } : undefined
    },
    onChar(char, origin, font, size, quad, color) {
      if (line) {
        if (!line.text) {
          const name = font.getName()
          const base=name.replace(/^[A-Z]{6}\+/,'').toLowerCase()
          const matched=bundled.find(([id,,,path])=>base===id || path.split('/').at(-1)!.toLowerCase()===base+'.ttf')
          line.face = matched?.[0] ?? (fonts.has(base)?base:/caslon/i.test(name) ? 'caslon' :
            /mincho|明朝|times|serif(?!.*sans)/i.test(name) && !/sans/i.test(name) ? 'mincho' : 'gothic')
          line.bold = font.isBold() || /bold/i.test(name)
          line.color = '#' + color.map(v => Math.round(v*255).toString(16).padStart(2,'0')).join('')
          line.baseline = origin
          line.size = Math.round(size*10)/10
        }
        if (!line.stops.length) line.stops.push(quad[0])
        line.stops.push(quad[2])
        line.text += char
      }
      font.destroy()
    },
    endLine() {
      if (line && line.text.trim() && line.size > 0) lines.push(line)
    }
  })
  text.destroy()
  return lines
}

export function textLines(ref:Page) {
  return ref.source?readPage(ref,linesOf):[]
}

export function listImages({source,index}:{source:string;index:number}) {
  const doc=sources.get(source)?.doc
  if (!doc) return []
  const page=doc.loadPage(index)
  try {return pageImages(doc,page)}
  finally {page.destroy()}
}

export function raster(ref: Page, scale: number, lines: boolean): Raster {
  const factor = Math.min(scale, Math.sqrt(8000000/(ref.w*ref.h)), 12000/ref.w, 12000/ref.h)
  return readPage(ref, (page,images) => {
    const pix = page.toPixmap(pdf.Matrix.scale(factor, factor), pdf.ColorSpace.DeviceRGB)
    const width = pix.getWidth(), height = pix.getHeight()
    const src = pix.getPixels()
    const pixels = new Uint8ClampedArray(width*height*4)
    for (let i=0, j=0; i<src.length; i+=3) {
      pixels[j++] = src[i]; pixels[j++] = src[i+1]; pixels[j++] = src[i+2]; pixels[j++] = 255
    }
    pix.destroy()
    return { width, height, pixels, images, lines: lines ? linesOf(page) : [] }
  },lines)
}

export function search(pages: Page[], query: string) {
  const hits: Hit[] = []
  for (const ref of pages) {
    if (ref.source) readPage(ref, page => {
      for (const quads of page.search(query, {})) for (const q of quads) {
        const xs = [q[0],q[2],q[4],q[6]], ys = [q[1],q[3],q[5],q[7]]
        hits.push({ id: ref.id, turn: 0, rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] })
      }
    })
    for (const mark of ref.marks) if ((mark.frame?mark.rows?.map(r=>r.text).join(''):mark.text)?.toLowerCase().includes(query.toLowerCase()))
      hits.push({ id: ref.id, rect: bounds(mark), turn: mark.turn })
  }
  return hits
}

export function comments(pages: Page[]) {
  const list: Comment[] = []
  for (const ref of pages) {
    if (ref.source) readPage(ref, page => {
      for (const a of page.getAnnotations()) {
        const text = a.getContents()
        if (text && a.getType() !== 'FreeText')
          list.push({ page: ref.id, text, rect: a.getBounds(), author: a.hasAuthor() ? a.getAuthor() : '',
            quote:a.getType()==='Highlight' && a.getSubject().startsWith('Folio 引用 · ')?a.getSubject().slice('Folio 引用 · '.length):undefined })
      }
    })
  }
  return list
}

const n = (value: number) => Number(value.toFixed(5)).toString()
const coords = (values: number[]) => values.map(n).join(' ')
const path = (p: Point[]) => p.map((pt,i) => coords(pt) + (i ? ' l' : ' m')).join(' ') + ' S'
function ellipse({x,y,w,h}: Mark) {
  const a = w/2, b = h/2, cx = x+a, cy = y+b, dx=a*.55228475, dy=b*.55228475
  return coords([x,cy]) + ' m ' + [
    [x,cy-dy,cx-dx,y,cx,y], [cx+dx,y,x+w,cy-dy,x+w,cy],
    [x+w,cy+dy,cx+dx,y+h,cx,y+h], [cx-dx,y+h,x,cy+dy,x,cy]
  ].map(p => coords(p)+' c').join(' ') + ' h S'
}

// A ToUnicode destination is a UTF-16BE string. Supplementary-plane kanji
// need both halves of the surrogate pair, even with a single CID glyph.
function unicodeMap(used:Map<number,string>) {
  const hex=(v:number)=>v.toString(16).padStart(4,'0')
  const rows=Array.from(used.entries()).sort(([a],[b])=>a-b).map(([cid,char])=>{
    const utf16=char.split('').map(c=>hex(c.charCodeAt(0))).join('')
    return '<'+hex(cid)+'> <'+utf16+'>'
  })
  const lines=[
    '/CIDInit /ProcSet findresource begin','12 dict begin','begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def','/CMapType 2 def',
    '1 begincodespacerange','<0000> <ffff>','endcodespacerange'
  ]
  for (let i=0;i<rows.length;i+=100) {
    const group=rows.slice(i,i+100)
    lines.push(group.length+' beginbfchar',...group,'endbfchar')
  }
  lines.push('endcmap','CMapName currentdict /CMap defineresource pop','end','end','')
  return lines.join('\n')
}

// Build a separate overlay PDF. Subsetting fonts here cannot affect any font
// already embedded by the user, and page resource names remain independent.
class Overlays {
  doc = new pdf.PDFDocument()
  private fontRefs = new Map<Face, PDFObject>()
  private imageRefs = new Map<string, PDFObject>()
  private unicode = new Map<Face,Map<number,string>>()
  private draw(mark: Mark, fontDict: PDFObject, images: PDFObject) {
    const { x,y,w,h,kind } = mark
    const box = coords([x,y,w,h])
    switch (kind) {
      case 'highlight': return '/Marker gs ' + box + ' re f'
      case 'rect': return box + ' re S'
      case 'ellipse': return ellipse(mark)
      case 'line': case 'arrow': return path(vertices(mark))
      case 'signature': case 'pen': return denormalize(mark).map(path).join('\n')
      case 'image': {
        const data = mark.image!
        if (!this.imageRefs.has(data)) {
          const bytes = Uint8Array.from(atob(data.split(',')[1]), c => c.charCodeAt(0))
          const image = new pdf.Image(bytes)
          this.imageRefs.set(data, this.doc.addImage(image))
          image.destroy()
        }
        const name = 'Im'+this.imageRefs.get(data)!.asIndirect()
        images.put(name, this.imageRefs.get(data)!)
        const img=imageBox(mark)
        return box+' re W n '+coords([img.w,0,0,-img.h,img.x,img.y+img.h])+' cm /'+name+' Do'
      }
      case 'text': {
        if (mark.frame && !mark.rows?.some(r=>r.text)) return ''
        const { size, face } = mark
        if (!this.unicode.has(face)) this.unicode.set(face,new Map())
        const used=this.unicode.get(face)!
        const font = fonts.get(face)!
        if (!this.fontRefs.has(face)) this.fontRefs.set(face, this.doc.addFont(font))
        fontDict.put(face, this.fontRefs.get(face)!)
        const out = ['BT /'+face+' '+n(size)+' Tf']
        if (mark.bold) out.push(n(size*.035)+' w 2 Tr')
        for (const row of rowsOf(mark)) {
          let glyphs = ''
          for (const char of row.text) {
            const glyph = font.encodeCharacter(char.codePointAt(0)!)
            if (!glyph) throw Error('「'+char+'」は選択した書体にありません。文字か書体を変更してください。')
            used.set(glyph,char)
            glyphs += glyph.toString(16).padStart(4, '0')
          }
          out.push(n(row.spacing)+' Tc 1 0 0 -1 '+coords([x+row.x,y+row.y])+' Tm <'+glyphs+'> Tj')
        }
        return out.join('\n')+' ET'
      }
      case 'note': case 'strike': case 'redact': return ''
    }
  }

  add(ref: Page) {
    const fonts = this.doc.newDictionary(), images = this.doc.newDictionary()
    const resources = {
      Font: fonts, XObject: images,
      ExtGState: { Marker: { Type: 'ExtGState', BM: 'Multiply', ca: .48 } }
    }
    const commands = ['q 1 0 0 -1 0 '+n(ref.h)+' cm']
    for (const mark of ref.marks) {
      const rgb = coords(colorOf(mark.color))
      commands.push('q '+coords(between(ref,mark.turn,0))+' cm', rgb+' rg '+rgb+' RG',
        '1 J 1 j '+n(mark.width)+' w', this.draw(mark, fonts, images), 'Q')
    }
    commands.push('Q')
    const obj = this.doc.addPage([0,0,ref.w,ref.h],0,resources,commands.join('\n'))
    this.doc.insertPage(-1,obj)
    return this.doc.countPages()-1
  }

  finish() {
    if (!this.unicode.size) return
    this.doc.subsetFonts()
    for (const [face,used] of this.unicode) {
      this.fontRefs.get(face)!.put('ToUnicode',this.doc.addStream(unicodeMap(used),{}))
    }
  }
}

function addOverlay(doc: PDFDocument, page: PDFPage, ref: Page, overlay: PDFObject, map: pdf.PDFGraftMap) {
  const form = map.graftObject(overlay.get('Contents'))
  form.put('Type','XObject')
  form.put('Subtype','Form')
  form.put('Resources',map.graftObject(overlay.get('Resources')))
  form.put('BBox',[0,0,ref.w,ref.h])
  const obj = page.getObject()
  const resources = copyDict(doc, obj.getInheritable('Resources'))
  const objects = copyDict(doc, resources.get('XObject'))
  let key = 'Folio'
  while (!objects.get(key).isNull()) key += 'X'
  objects.put(key,form)
  resources.put('XObject',objects)
  obj.put('Resources',resources)

  const base = obj.get('Contents')
  const ops = doc.newArray()
  ops.push(doc.addStream('q\n',{}))
  if (base.isArray()) base.forEach(value => ops.push(value))
  else if (!base.isNull()) ops.push(base)
  const inverse = pdf.Matrix.invert(page.getTransform())
  ops.push(doc.addStream('\nQ\nq '+coords(inverse)+' cm 1 0 0 -1 0 '+n(ref.h)+' cm /'+key+' Do Q\n',{}))
  obj.put('Contents',ops)
}

// MuPDF graftPage transfers page content, not its annotations. Copy ordinary
// annotations separately without following references to the old page tree.
function appendPage(doc: PDFDocument, src: Source, index: number, map: pdf.PDFGraftMap) {
  if (src.forms) throw Error('フォームのあるページは複製・結合できません。')
  map.graftPage(-1, src.doc, index)
  const annots = src.doc.findPage(index).get('Annots')
  if (!annots.length) return
  const dest = doc.findPage(doc.countPages()-1)
  const copied = doc.newArray()
  annots.forEach(a => {
    const type = a.get('Subtype').asName()
    if (['Popup','Widget'].includes(type)) return
    if (type === 'Link' && a.get('A','S').asName() !== 'URI') return
    const dict = doc.newDictionary()
    a.forEach((value,key) => {
      if (!['P','Popup','IRT','Parent','Dest'].includes(String(key)))
        dict.put(key, map.graftObject(value))
    })
    dict.put('P',dest)
    copied.push(doc.addObject(dict))
  })
  if (copied.length) dest.put('Annots',copied)
}

function composePDF(pages: Page[],review?:Review) {
  if (!pages.length) throw Error('保存するページがありません。')
  // Never inherit a different tab's metadata, forms or bookmarks. A merged
  // document contributes pages only, even when all initial pages were removed.
  const primary = pages.find(p=>sources.get(p.source)?.primary)?.source
  const original = primary ? sources.get(primary) : undefined
  const doc = original ? new pdf.PDFDocument(original.data) : new pdf.PDFDocument()
  const overlays = new Overlays()
  const maps = new Map<string,pdf.PDFGraftMap>()
  try {
    const order: number[] = []
    const used = new Set<number>()
    for (const ref of pages) {
      if (original && ref.source === primary && !used.has(ref.index)) {
        order.push(ref.index)
        used.add(ref.index)
      } else {
        order.push(doc.countPages())
        if (!ref.source) {
          doc.insertPage(-1,doc.addPage([0,0,ref.w,ref.h],0,{},' '))
        } else {
          if (!maps.has(ref.source)) maps.set(ref.source,doc.newGraftMap())
          appendPage(doc,sources.get(ref.source)!,ref.index,maps.get(ref.source)!)
        }
      }
    }
    if (doc.countPages() !== order.length || order.some((v,i) => v!==i)) doc.rearrangePages(order)
    const edits = new Map<string,Edit[]>()
    if (review?.includeHistory) for (const edit of review.edits) {
      if (!edits.has(edit.page)) edits.set(edit.page,[])
      edits.get(edit.page)!.push(edit)
    }
    const annotation = (m:Mark) => review ? isMarkup(m) : m.kind==='note' || m.kind==='strike' || !!m.anchor
    const layers = pages.map(p => {
      const marks=p.marks.filter(m=>!annotation(m))
      if (p.folio) marks.push(p.folio)
      return marks.length ? overlays.add({...p,marks}) : -1
    })
    overlays.finish()
    const graft = doc.newGraftMap()
    for (const [i,ref] of pages.entries()) {
      const strip = ref.previous?.length && !review?.includeHistory
      const records=edits.get(ref.id)
      if (!ref.dismissedStrikes?.length && !ref.imageMoves?.length && !ref.cuts.length && !ref.marks.length && !ref.folio && !ref.turn && !strip && !records) continue
      const page = doc.loadPage(i)
      try {
        if (ref.imageMoves?.length) pageImages(doc,page,ref.imageMoves)
        removeStrikes(page,ref.dismissedStrikes)
        if (strip) removeHistory(page)
        removeLines(page,ref.cuts)
        if (layers[i] !== -1) addOverlay(doc,page,ref,overlays.doc.findPage(layers[i]),graft)
        for (const m of ref.marks) if (annotation(m)) addMarkup(page,ref,m)
        if (records) addHistory(page,ref,records)
        const obj = page.getObject()
        if (ref.turn) obj.put('Rotate',(obj.getInheritable('Rotate').asNumber()+ref.turn)%360)
      } finally { page.destroy() }
    }
    graft.destroy()
    const output = doc.saveToBuffer('garbage=2,compress=yes')
    const bytes = output.asUint8Array().slice()
    output.destroy()
    return bytes
  } finally {
    for (const map of maps.values()) map.destroy()
    overlays.doc.destroy()
    doc.destroy()
  }
}

// For a redacted output, only the final RGB pixels may cross into the new
// PDF. Burning the rectangles into those pixels also covers annotations,
// inserted images, shared resources, OCR layers and rotated text. Never
// graft any original object, metadata, attachment or change log here.
function redactedPDF(pages:Page[]) {
  const visible=pages.map(p=>({...p,marks:p.marks.filter(m=>m.kind!=='redact')}))
  const source=new pdf.PDFDocument(composePDF(visible))
  const out=new pdf.PDFDocument()
  try {
    for (const [i,ref] of pages.entries()) {
      const page=source.loadPage(i)
      try {
        const {w,h}=visibleSize(ref)
        const [x,y,r,b]=page.getBounds()
        if (Math.abs(x)>.01 || Math.abs(y)>.01 || Math.abs(r-w)>.1 || Math.abs(b-h)>.1)
          throw Error('ページの向きと黒塗りの位置を確認できないため、書き出しを中止しました。')
        const scale=Math.min(3,Math.sqrt(8500000/(w*h)),10000/w,10000/h)
        const pix=page.toPixmap(pdf.Matrix.scale(scale,scale),pdf.ColorSpace.DeviceRGB,false,true)
        try {
          const pixels=pix.getPixels(), stride=pix.getStride()
          if (pix.getNumberOfComponents()!==3) throw Error('黒塗り処理に失敗しました。')
          for (const mark of ref.marks) if (mark.kind==='redact') {
            const matrix=between(ref,mark.turn,ref.turn)
            for (const box of mark.anchor?.rects??[bounds(mark)]) {
              const [l,t,r,b]=pdf.Rect.transform(box,matrix)
              const x0=Math.max(0,Math.floor(l*scale)-1),y0=Math.max(0,Math.floor(t*scale)-1)
              const x1=Math.min(pix.getWidth(),Math.ceil(r*scale)+1),y1=Math.min(pix.getHeight(),Math.ceil(b*scale)+1)
              if (!(x0<x1 && y0<y1)) throw Error('用紙外に黒塗りがあります。位置を確認してください。')
              for (let j=y0;j<y1;j++) pixels.fill(0,j*stride+x0*3,j*stride+x1*3)
            }
          }
          const image=new pdf.Image(pix)
          try {
            const resources={XObject:{PageImage:out.addImage(image)}}
            const paint='q '+coords([w,0,0,h,0,0])+' cm /PageImage Do Q'
            out.insertPage(-1,out.addPage([0,0,w,h],0,resources,paint))
          } finally {image.destroy()}
        } finally {pix.destroy()}
      } finally {page.destroy()}
    }
    const result=out.saveToBuffer('garbage=2,compress=yes')
    try {return result.asUint8Array().slice()}
    finally {result.destroy()}
  } finally {source.destroy();out.destroy()}
}

export function exportPDF(pages:Page[],review?:Review,flatten=false) {
  return flatten || hasRedactions(pages) ? redactedPDF(pages) : composePDF(pages,review)
}

// Preview the finished page with the same fonts, clips, annotations and
// redaction rules used on disk. The CLI and the version viewer share this.
export function previewPNG(ref:Page,scale:number) {
  const doc=new pdf.PDFDocument(exportPDF([ref]))
  try {
    const page=doc.loadPage(0)
    try {
      const factor=Math.min(scale,Math.sqrt(10000000/(ref.w*ref.h)),10000/ref.w,10000/ref.h)
      const pix=page.toPixmap(pdf.Matrix.scale(factor,factor),pdf.ColorSpace.DeviceRGB,false,true)
      try {return pix.asPNG().slice()}
      finally {pix.destroy()}
    } finally {page.destroy()}
  } finally {doc.destroy()}
}

// Printing a blob: PDF in an iframe is blocked from a local file in Chrome.
// Only the print preview uses bitmaps. The saved PDF always retains its text.
export function printSheets(pages: Page[]) {
  const doc = new pdf.PDFDocument(exportPDF(pages))
  try {
    return pages.map((ref,i)=>{
      const page=doc.loadPage(i)
      const factor=Math.min(3,Math.sqrt(4500000/(ref.w*ref.h)),8192/ref.w,8192/ref.h)
      const pix=page.toPixmap(pdf.Matrix.scale(factor,factor),pdf.ColorSpace.DeviceRGB,false,true,'Print')
      try {
        return new Blob([pix.asPNG().slice()],{type:'image/png'})
      } finally { pix.destroy();page.destroy() }
    })
  } finally { doc.destroy() }
}
