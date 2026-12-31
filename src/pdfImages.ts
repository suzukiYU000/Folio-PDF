// Change the placement of an image at its existing point in the paint order.
// Never decode or repaint its bitmap. A reused XObject can be drawn many times,
// so identify the invocation by its path of Do operators, not by object number.
import { Matrix, Rect } from 'mupdf'
import type { PDFDocument, PDFObject, PDFPage } from 'mupdf'
import type { ImageMove, PDFImage } from './model'

type Op = { name:string; args:string[]; start:number; end:number }
type Scope = { start:number; matrix:Matrix; draws:number; closed:boolean }
type Clip = { rect?:Rect; scope:Scope; parent?:Clip }
type State = { matrix:Matrix; clip?:Clip; scope:Scope }
type Draw = { op:Op; key:string; matrix:Matrix; clip?:Clip }
type Patch = { start:number; end:number; value:string }

const intersect=(a:Rect,b:Rect):Rect=>[Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.min(a[2],b[2]),Math.min(a[3],b[3])]
const axisAligned=([a,b,c,d]:Matrix)=>Math.abs(b)+Math.abs(c)<1e-7 || Math.abs(a)+Math.abs(d)<1e-7
const usable=([a,b,c,d]:Matrix)=>Math.abs(a*d-b*c)>1e-10
const whitespace=(c:number)=>c===0 || c===9 || c===10 || c===12 || c===13 || c===32
const delimiter=(s:string,i:number)=>whitespace(s.charCodeAt(i)) || '()<>[]{}/%'.includes(s[i])
const numeric=/^[+-]?(?:\d+\.?\d*|\.\d+)$/

// Stream offsets must be byte offsets. Literal strings can contain embedded
// delimiters, escaped parentheses, binary font codes, and even "q /Im Do Q".
function* operators(bytes:Uint8Array):Generator<Op> {
  let s=''
  for (let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384))
  const stack:string[]=[]
  let args:string[]=[], start=-1
  for (let i=0;i<s.length;) {
    if (whitespace(s.charCodeAt(i))) {i++;continue}
    if (s[i]==='%') {
      while (i<s.length && s[i]!=='\r' && s[i]!=='\n') i++
      continue
    }
    if (start<0) start=i
    const from=i, ch=s[i++]
    if (ch==='(') {
      let depth=1
      while (depth && i<s.length) {
        const c=s[i++]
        if (c==='\\') i++
        else if (c==='(') depth++
        else if (c===')') depth--
      }
      if (depth) throw Error()
      if (!stack.length) args.push('')
      continue
    }
    if (ch==='<' && s[i]!=='<') {
      const end=s.indexOf('>',i)
      if (end<0) throw Error()
      i=end+1
      if (!stack.length) args.push('')
      continue
    }
    if (ch==='[' || ch==='<') {
      stack.push(ch==='['?']':'>')
      if (ch==='<') i++
      continue
    }
    if (ch===']' || ch==='>') {
      if (stack.pop()!==ch || (ch==='>' && s[i++]!=='>')) throw Error()
      if (!stack.length) args.push('')
      continue
    }
    while (i<s.length && !delimiter(s,i)) i++
    if (stack.length) continue
    const token=s.slice(from,i)
    if (ch==='/' || numeric.test(token) || ['null','true','false'].includes(token)) {
      args.push(token)
      continue
    }
    // Inline image data is not a token stream. Never guess its end from "EI".
    if (token==='BI') throw Error()
    yield {name:token,args,start,end:i}
    start=-1
    args=[]
  }
  if (stack.length || start!==-1) throw Error()
}

function drawsOf(bytes:Uint8Array,initial:Matrix,prefix:string):Draw[] {
  const stack:State[]=[], result:Draw[]=[]
  let state:State={matrix:initial,scope:{matrix:initial,start:0,draws:0,closed:false}}
  let rectangle:Rect|undefined, path=false, clipping=false
  for (const op of operators(bytes)) {
    const {name,args}=op
    const {matrix,scope}=state
    switch (name) {
      case 'q':
        if (stack.length>128 || path) throw Error()
        stack.push(state)
        state={...state,scope:{start:op.end,matrix,draws:0,closed:false}}
        break
      case 'Q':
        if (!stack.length || path) throw Error()
        scope.closed=true
        state=stack.pop()!
        state.scope.draws+=scope.draws
        break
      case 'cm':
        if (args.length!==6 || !args.every(v=>numeric.test(v))) throw Error()
        state.matrix=Matrix.concat(args.map(Number) as Matrix,matrix)
        break
      case 're': {
        const [x,y,w,h]=args.map(Number)
        rectangle=!path && args.length===4 && axisAligned(matrix)?
          Rect.transform([Math.min(x,x+w),Math.min(y,y+h),Math.max(x,x+w),Math.max(y,y+h)],matrix):undefined
        path=true
        break
      }
      case 'm': case 'l': case 'c': case 'v': case 'y':
        path=true;rectangle=undefined
        break
      case 'W': case 'W*':
        clipping=true
        break
      case 'n': case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*':
        if (clipping) state.clip={rect:rectangle,parent:state.clip,scope}
        if (name!=='n') scope.draws++
        clipping=false;path=false;rectangle=undefined
        break
      case 'Do':
        if (args.length!==1 || !args[0].startsWith('/') || path) throw Error()
        scope.draws++
        result.push({op,key:prefix+result.length,matrix,clip:state.clip})
        break
      case 'Tr':
        if (Number(args[0])>=4) state.clip={scope,parent:state.clip}
        break
      case 'BT': case 'Tj': case 'TJ': case "'": case '"': case 'sh':
        scope.draws++
    }
  }
  if (stack.length) throw Error()
  return result
}

function unpack(stream:PDFObject,budget:{bytes:number}) {
  const chunks:Uint8Array[]=[]
  let length=0
  function append(value:PDFObject) {
    const buf=value.readStream()
    try {
      const data=buf.asUint8Array()
      budget.bytes-=data.length+1
      if (budget.bytes<0) throw Error()
      chunks.push(data.slice())
      length+=data.length+1
    } finally {buf.destroy()}
  }
  if (stream.isArray()) stream.forEach(append)
  else append(stream)
  if (chunks.length===1) return chunks[0]
  const bytes=new Uint8Array(length)
  let offset=0
  for (const chunk of chunks) {
    bytes.set(chunk,offset)
    offset+=chunk.length
    bytes[offset++]=10
  }
  return bytes
}

function rewrite(bytes:Uint8Array,patches:Patch[]) {
  const result=new Uint8Array(patches.reduce((n,p)=>n+p.value.length-(p.end-p.start),bytes.length))
  let i=0,j=0
  for (const {start,end,value} of patches.sort((a,b)=>a.start-b.start)) {
    if (start<i) throw Error()
    result.set(bytes.subarray(i,start),j)
    j+=start-i
    for (let k=0;k<value.length;k++) result[j++]=value.charCodeAt(k)
    i=end
  }
  result.set(bytes.subarray(i),j)
  return result
}

export function copyDict(doc:PDFDocument,src:PDFObject) {
  const dest=doc.newDictionary()
  if (src.isDictionary()) src.forEach((value,key)=>dest.put(key,value))
  return dest
}

// A crop dedicated to this one draw (q ... re W n ... Do ... Q) travels
// with the photo. Shared clips and enclosing Form bounds stay fixed.
function placement(draw:Draw,area:Rect) {
  let rect=Rect.transform([0,0,1,1],draw.matrix), limit=area
  let local:Scope|undefined
  for (let clip=draw.clip;clip;clip=clip.parent) {
    if (!clip.rect) return
    if (clip.scope.closed && clip.scope.draws===1) {
      local=clip.scope
      rect=intersect(rect,clip.rect)
    } else limit=intersect(limit,clip.rect)
  }
  if (rect[0]<limit[0]-.01 || rect[1]<limit[1]-.01 || rect[2]>limit[2]+.01 || rect[3]>limit[3]+.01) return
  rect=intersect(limit,rect)
  if (!(rect[2]-rect[0]>=1 && rect[3]-rect[1]>=1) ||
    (limit[2]-limit[0]-(rect[2]-rect[0])<.01 && limit[3]-limit[1]-(rect[3]-rect[1])<.01)) return
  const matrix=local?.matrix??draw.matrix
  if (!usable(matrix) || ![...rect,...limit,...matrix].every(Number.isFinite)) return
  const full=axisAligned(draw.matrix)?Rect.transform([0,0,1,1],draw.matrix):undefined
  return {image:{key:draw.key,rect,limit,full},matrix,local}
}

function translate([a,b,c,d]:Matrix,{dx,dy}:ImageMove) {
  const det=a*d-b*c
  const x=(d*dx-c*dy)/det,y=(a*dy-b*dx)/det
  if (![x,y].every(n=>Number.isFinite(n) && Math.abs(n)<1e12)) throw Error()
  return ' 1 0 0 1 '+x.toFixed(12)+' '+y.toFixed(12)+' cm '
}

// Clip in the original image coordinate system. Scale and shift the
// existing Do operation inside that frame, including reflected images.
function cropCommand(matrix:Matrix,image:PDFImage,crop:NonNullable<ImageMove['crop']>) {
  const [l,t,r,b]=image.rect
  if (!image.full) throw Error()
  const [x,y,u,v]=image.full
  const z=crop.zoom,[a,d,c,f,e,g]=matrix
  const du=l+(r-l-(u-x)*z)*crop.x+(e-x)*z-e
  const dv=t+(b-t-(v-y)*z)*crop.y+(g-y)*z-g
  const det=a*f-d*c
  const [i,j,k,h]=Rect.transform(image.rect,Matrix.invert(matrix))
  const coords=(values:number[])=>values.map(n=>n.toFixed(12)).join(' ')
  return coords([i,j,k-i,h-j])+' re W n '+coords([z,0,0,z,(f*du-c*dv)/det,(a*dv-d*du)/det])+' cm '
}

function tuple(obj:PDFObject,n:number) {
  if (!obj.isArray() || obj.length!==n) throw Error()
  return Array.from({length:n},(_,i)=>obj.get(i).asNumber())
}

// Inspect on demand. When writing, copy only changed content streams and the
// Form chain leading to them. No shared page/form resource is mutated in place.
export function pageImages(doc:PDFDocument,page:PDFPage,moves:ImageMove[]=[]):PDFImage[] {
  const images:PDFImage[]=[]
  const pending=new Map(moves.map(m=>[m.key,m]))
  const budget={bytes:12*1024*1024,draws:5000}
  function visit(stream:PDFObject,resources:PDFObject,ctm:Matrix,area:Rect,prefix:string,depth:number) {
    if (depth>12 || budget.bytes<=0 || budget.draws<=0 || !resources.get('XObject').isDictionary() || stream.isNull()) return
    let bytes:Uint8Array,draws:Draw[]
    try {
      bytes=unpack(stream,budget)
      draws=drawsOf(bytes,ctm,prefix)
    } catch {return}
    const patches:Patch[]=[]
    let objects:PDFObject|undefined
    for (const draw of draws) {
      if (--budget.draws<0) break
      const {op,key,matrix}=draw
      const name=op.args[0].slice(1).replace(/#([\da-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
      if (!/^[\x20-\x7e]+$/.test(name)) continue
      const object=resources.get('XObject',name)
      if (!object.isStream()) continue
      const subtype=object.get('Subtype').asName()
      if (subtype==='Image') {
        const item=placement(draw,area)
        if (!item) continue
        images.push(item.image)
        const move=pending.get(key)
        if (!move) continue
        const delta=translate(item.matrix,move)
        if (item.local) patches.push({start:item.local.start,end:item.local.start,value:delta})
        if (!item.local || move.crop) {
          const clip=move.crop?cropCommand(matrix,item.image,move.crop):''
          patches.push({start:op.start,end:op.start,value:' q '+(item.local?'':delta)+clip},
            {start:op.end,end:op.end,value:' Q '})
        }
        pending.delete(key)
      } else if (subtype==='Form') {
        const fm=object.get('Matrix')
        const transform=fm.isNull()?matrix:Matrix.concat(tuple(fm,6) as Matrix,matrix)
        if (!axisAligned(transform)) continue
        let bounds=intersect(area,Rect.transform(tuple(object.get('BBox'),4) as Rect,transform))
        for (let c=draw.clip;c;c=c.parent) bounds=c.rect?intersect(bounds,c.rect):[0,0,0,0]
        if (!(bounds[2]>bounds[0] && bounds[3]>bounds[1])) continue
        const own=object.get('Resources')
        const child=visit(object,own.isNull()?resources:own,transform,bounds,key+'.',depth+1)
        if (!child) continue
        const dict=copyDict(doc,object)
        for (const field of ['Filter','DecodeParms','Length']) dict.delete(field)
        if (child.resources) dict.put('Resources',child.resources)
        objects??=copyDict(doc,resources.get('XObject'))
        let fresh='FolioPos'+key.replaceAll('.','_')
        while (!objects.get(fresh).isNull()) fresh+='X'
        objects.put(fresh,doc.addStream(child.data,dict))
        patches.push({start:op.start,end:op.end,value:'/'+fresh+' Do'})
      }
    }
    if (!patches.length) return
    const updated=objects?copyDict(doc,resources):undefined
    if (objects) updated!.put('XObject',objects)
    return {data:rewrite(bytes,patches),resources:updated}
  }
  try {
    const obj=page.getObject()
    const result=visit(obj.get('Contents'),obj.getInheritable('Resources'),page.getTransform(),page.getBounds(),'',0)
    if (pending.size) throw Error()
    if (result) {
      if (result.resources) obj.put('Resources',result.resources)
      obj.put('Contents',doc.addStream(result.data,{}))
    }
    return images
  } catch {
    if (moves.length) throw Error('元の画像の位置を確認できません。移動を取り消してから保存してください。')
    return []
  }
}
