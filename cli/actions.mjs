import { lineToMark, flowText, naturalWidth, inMM, mm, placeText, updateStory } from '../src/layout'
import { defaults, uid, visibleSize, bounds, sizeAt, boxFor } from '../src/model'
import { imageAt, imageFrame, imageMoves, atPosition } from '../src/imageGeometry'
import { attachSourceNotes, markRuns, pdfRuns, passage, textMarkup, noteBox } from '../src/selection'
import { newHighlights, eraseStrike } from '../src/ink'
import { markEdit } from '../src/changes'


export const commands={
  replace:['id','text','expect?','face?','size?','bold?','color?','width?'],
  replaceAll:['find','text','page?','count?'],
  move:['id','x?','y?'],
  text:['page','x','y','text','size?','face?','bold?','color?','width?'],
  image:['page','x','y','width','asset','height?','fit?'],
  crop:['id','zoom','focusX?','focusY?'],
  highlight:['id','quote?','occurrence?','color?'],
  strike:['id','quote?','occurrence?','color?'],
  unstrike:['id','quote?','occurrence?'],
  comment:['id','text','quote?','occurrence?','color?'],
  redact:['id','quote?','occurrence?'],
  redactArea:['page','x','y','width','height'],
  rectangle:['page','x','y','width','height','color?'],
  delete:['id'],
  rotate:['page','degrees']
}

export function check(ok,message) {if (!ok) throw Error(message)}
function number(n,min,max,key) {
  check(Number.isFinite(n) && n>=min && n<=max,key+' の範囲は '+min+' ～ '+max+' です。')
  return n
}
function coord(value,key) {return number(value,0,100000,key)*mm}
function string(value,name='text') {
  check(typeof value==='string' && value.trim() && value.length<=100000,name+' を指定してください。')
  return value.replace(/\r\n?/g,'\n').replaceAll('\t','    ')
}
function boxMM(m) {return {x:inMM(m.x),y:inMM(m.y),width:inMM(m.w),height:inMM(m.h)}}
function style(m,s) {
  const out={...m}
  if (s.face!==undefined) out.face=string(s.face,'face')
  if (s.size!==undefined) out.size=number(s.size,1,500,'size')
  if (s.bold!==undefined) {
    check(typeof s.bold==='boolean','bold は真偽値です。')
    out.bold=s.bold
  }
  if (s.color!==undefined) {
    check(typeof s.color==='string' && /^#[a-f0-9]{6}$/i.test(s.color),'color は #rrggbb で指定します。')
    out.color=s.color
  }
  return out
}
function quoteIn(m,line,s) {
  check(s.occurrence===undefined || s.quote!==undefined,'occurrence には quote が必要です。')
  const source=line?undefined:m
  const runs=line?pdfRuns([line]):markRuns(m)
  check(runs.length,'文字が見つかりません。')
  let from=runs[0].start,to=runs.at(-1).start+runs.at(-1).stops.length-1
  if (s.quote!==undefined) {
    const quote=string(s.quote,'quote'),value=line?.text??m.text
    const part=Array.from(value).slice(from,to).join('')
    const positions=[]
    for (let i=part.indexOf(quote);i>=0;i=part.indexOf(quote,i+quote.length)) positions.push(i)
    check(positions.length,'指定した引用文が見つかりません。')
    check(s.occurrence!==undefined || positions.length===1,'引用文が複数あります。occurrence を指定してください。')
    const pos=s.occurrence??1
    check(Number.isInteger(pos) && pos>=1 && pos<=positions.length,'occurrence が範囲外です。')
    from+=Array.from(part.slice(0,positions[pos-1])).length
    to=from+Array.from(quote).length
  }
  const first=runs.findIndex(r=>r.start+r.stops.length-1>from)
  const last=runs.findLastIndex(r=>r.start<to)
  check(first>=0 && last>=first,'引用文が範囲外です。')
  const selected=passage({runs,source,turn:m.turn},
    {row:first,char:Math.max(0,from-runs[first].start)},
    {row:last,char:Math.min(to-runs[last].start,runs[last].stops.length-1)})
  check(selected,'引用する文字がありません。')
  return {selected,runs}
}
function layoutText(page,m,s,{loadTypeface,missingGlyph}) {
  loadTypeface(m.face)
  const bad=missingGlyph({face:m.face,text:m.text})
  check(!bad,'指定した書体に表示できない文字があります。face を変更してください。')
  if (m.frame) {
    check(s.width===undefined,'連結フレームの幅変更には画面のレイアウトを使用してください。')
    return m
  }
  const {w,h}=sizeAt(page,m.turn)
  const fixed=s.width!==undefined || !!m.flow?.fixed
  const width=s.width!==undefined?coord(s.width,'width'):fixed?m.w:Math.min(w-m.x,naturalWidth(m.text,m.face,m.size))
  const next=flowText({...m,w:width,flow:{leading:135,align:'left',...m.flow,fixed}})
  check(width>0 && m.x+width<=w+.01 && next.y+next.h<=h+.01 && !next.overflow,'指定した位置に文章が収まりません。')
  return next
}
function newMark(page,kind,s) {
  return style({...defaults,id:uid(),kind,turn:page.turn,x:coord(s.x,'x'),y:coord(s.y,'y'),h:1,w:1},s)
}

export class Editor {
  constructor(doc,author,assets,engine) {
    this.engine=engine
    this.pages=doc.pages
    this.initial=this.pages.slice()
    this.records=doc.records
    this.author=author
    this.assets=assets
    this.index=new Map()
    this.edits=0
  }
  page(n) {
    check(Number.isInteger(n) && this.pages[n-1],'ページ番号が範囲外です。')
    return this.pages[n-1]
  }
  objects(n) {
    this.page(n)
    if (!this.index.has(n)) {
      const p=this.initial[n-1]
      const images=p.source?this.engine.listImages(p):[]
      this.index.set(n,[
        ...this.engine.textLines(p).map((line,i)=>({id:n+'.t'+(i+1),line})),
        ...images.map((image,i)=>({id:n+'.i'+(i+1),image})),
        ...p.marks.map((m,i)=>({id:n+'.m'+(i+1),mark:m.id}))
      ])
    }
    return this.index.get(n)
  }
  resolve(p,ref) {
    if (ref.mark) return p.marks.find(x=>x.id===ref.mark)
    if (ref.line) return lineToMark(ref.line,p)
    if (ref.image) return imageAt(p,ref.image)
  }
  inspect(n,find) {
    const page=this.page(n)
    const {w,h}=visibleSize(page)
    const objects=[]
    for (const ref of this.objects(n)) {
      const m=this.resolve(page,ref)
      if (!m || find!==undefined && ![m.text,m.anchor?.quote].some(value=>value?.includes(find))) continue
      const frame=ref.line?{...boxFor(ref.line.rect),turn:0}:m
      objects.push({id:ref.id,kind:m.kind,source:ref.line||ref.image?'pdf':'folio',
        ...boxMM(imageFrame(page,frame)),text:m.text,quote:m.anchor?.quote,author:m.author,
        ...(m.kind==='text'?{size:m.size,face:m.face,bold:m.bold,color:m.color}:{}),
        ...(m.kind==='image'?{fit:m.fit,crop:m.crop,canCrop:!!(ref.image?.full || m.image)}:{}),locked:m.locked||undefined})
    }
    const pdfComments=this.engine.comments([page]).filter(c=>find===undefined || c.text.includes(find) || c.quote?.includes(find))
      .map(({text,author,quote,rect})=>({text,author,quote,...boxMM(imageFrame(page,{...boxFor(rect),turn:0}))}))
    return {page:n,width:inMM(w),height:inMM(h),rotation:page.turn,objects,pdfComments}
  }
  save(n,page,description) {
    this.pages[n-1]=page
    this.records.push({...description,id:uid(),page:page.id,author:this.author,time:Date.now()})
    this.edits++
  }
  stamp(m,old) {
    const now=Date.now()
    return {...m,author:this.author,created:old?.created??now,modified:now}
  }
  add(n,p,m) {
    const {w,h}=visibleSize(p)
    check(m.w>0 && m.h>0 && m.x+m.w<=w+.01 && m.y+m.h<=h+.01,'指定した枠が用紙からはみ出します。')
    this.save(n,{...p,marks:[...p.marks,this.stamp(m)]},markEdit(undefined,m))
  }
  apply(s) {
    check(s && typeof s.op==='string' && Object.hasOwn(commands,s.op),'未対応の操作です。schema を確認してください。')
    const fields=commands[s.op]
    for (const key of Object.keys(s)) check(key==='op' || fields.some(k=>k.replace(/\?$/,'')===key),'不明な項目 '+key)
    for (const key of fields) if (!key.endsWith('?')) check(s[key]!==undefined,key+' が必要です。')
    if (s.op==='replaceAll') {
      const find=string(s.find,'find')
      check(typeof s.text==='string','text が必要です。')
      const matches=[],seen=new Set()
      let count=0
      for (const n of s.page===undefined?this.pages.map((_,i)=>i+1):[s.page]) {
        for (const ref of this.objects(n)) {
          const m=this.resolve(this.page(n),ref)
          if (m?.kind!=='text' || seen.has(m.frame?.thread) || !m.text.includes(find)) continue
          if (m.frame) seen.add(m.frame.thread)
          count+=m.text.split(find).length-1
          matches.push({id:ref.id,text:m.text.replaceAll(find,()=>s.text)})
        }
      }
      check(count>0 && (s.count===undefined || s.count===count),'置換対象は '+count+' 件です。find と count を確認してください。')
      for (const match of matches) this.apply({op:'replace',...match})
      return
    }
    const n=s.id===undefined?s.page:Number(String(s.id).split('.')[0])
    const p=this.page(n)
    if (s.op==='rotate') {
      check([90,180,270].includes(s.degrees),'degrees は 90、180、270 のいずれかです。')
      this.save(n,{...p,turn:(p.turn+s.degrees)%360},{title:'ページを回転',detail:s.degrees+'°'})
      return
    }
    if (s.op==='text') {
      const m={...newMark(p,'text',s),text:string(s.text)}
      this.add(n,p,layoutText(p,m,s,this.engine))
      return
    }
    if (s.op==='redactArea') {
      this.add(n,p,{...newMark(p,'redact',s),color:'#000000',w:coord(s.width,'width'),h:coord(s.height,'height')})
      return
    }
    if (s.op==='image' || s.op==='rectangle') {
      const m=newMark(p,s.op==='image'?'image':'rect',s)
      m.w=coord(s.width,'width')
      if (s.op==='image') {
        const data=this.assets.get(s.asset)
        check(data,'--asset name=path で画像を指定してください。')
        Object.assign(m,this.engine.decodeImage(data))
        m.fit=s.fit??'cover'
        check(['cover','contain'].includes(m.fit),'fit は cover または contain です。')
        m.h=s.height===undefined?m.w/m.aspect:coord(s.height,'height')
      } else m.h=coord(s.height,'height')
      this.add(n,p,m)
      return
    }
    const ref=this.objects(n).find(r=>r.id===s.id)
    check(ref,'指定した ID が見つかりません。inspect を確認してください。')
    const old=this.resolve(p,ref)
    check(old && !old.locked,'対象が削除されたかロックされています。')
    const line=ref.mark?undefined:ref.line
    if (s.op==='delete') {
      check(!ref.image && !old.frame,'この種類は削除できません。')
      check(!p.marks.some(m=>m.anchor?.target===old.id),'この文字には関連する注釈があります。')
      this.save(n,line?{...p,cuts:[...p.cuts,line.rect]}:{...p,marks:p.marks.filter(m=>m.id!==old.id)},
        markEdit(line?undefined:old,undefined,line))
      ref.mark='deleted'
      return
    }
    let m=old
    if (s.op==='move') {
      check(!old.anchor && (s.x!==undefined || s.y!==undefined),'移動には x または y が必要です。')
      const box=imageFrame(p,old),x=s.x===undefined?box.x:coord(s.x,'x'),y=s.y===undefined?box.y:coord(s.y,'y')
      m=atPosition(p,old,x,y,ref.image)
      const pos=imageFrame(p,m)
      check(Math.abs(pos.x-x)<.03 && Math.abs(pos.y-y)<.03,'移動先が範囲外です。')
      if (ref.image) {
        this.save(n,{...p,imageMoves:imageMoves(p,ref.image,m)},markEdit(old,m))
        return
      }
      if (old.kind==='text') m=placeText(m,sizeAt(p,m.turn),m.x,m.y)
    } else if (s.op==='crop') {
      check(old.kind==='image' && !!(old.image || ref.image?.full),'トリミングできない画像です。')
      m={...old,fit:'cover',crop:{zoom:number(s.zoom,1,8,'zoom'),
        x:number(s.focusX??.5,0,1,'focusX'),y:number(s.focusY??.5,0,1,'focusY')}}
      if (ref.image) {
        this.save(n,{...p,imageMoves:imageMoves(p,ref.image,m)},markEdit(old,m))
        return
      }
    } else if (s.op==='replace') {
      check(old.kind==='text' && (s.expect===undefined || old.text===s.expect),'文字の対象または expect が一致しません。')
      m=style({...old,text:string(s.text)},s)
    } else {
      check(old.kind==='text','注釈の対象には文字を指定してください。')
      const {selected,runs}=quoteIn(old,line,s)
      const kind=s.op==='unstrike'?'strike':s.op
      const ink=style({...defaults,color:kind==='redact'?'#000000':kind==='strike'?'#e23735':'#ffdf33'},s)
      const mark=kind==='comment'?{...ink,...noteBox(selected.anchor.rects),id:uid(),turn:selected.turn,
        kind:'note',anchor:selected.anchor,text:string(s.text)}:textMarkup(kind,selected,ink)
      if (kind==='strike') {
        const result=eraseStrike(p,mark,runs)
        check(!result?.blocked,'保護された取り消し線です。')
        if (s.op==='unstrike') {
          check(result,'消す取り消し線がありません。')
          this.save(n,{...p,marks:result.marks,dismissedStrikes:result.dismissedStrikes},
            {title:'取り消し線を削除',rect:bounds(mark),turn:mark.turn})
          return
        }
        check(!result,'取り消し線が既にあります。')
      }
      const parts=kind==='highlight'?newHighlights(p,mark,runs):[mark]
      if (parts.length) this.save(n,{...p,marks:[...p.marks,...parts.map(part=>this.stamp(part))]},markEdit(undefined,mark))
      return
    }
    if (m.kind==='text') m=layoutText(p,m,s,this.engine)
    const stamped=this.stamp(m,line?undefined:old)
    if (m.frame) this.pages=updateStory(this.pages,stamped)
    const next=this.page(n)
    const marks=line?[...attachSourceNotes(next.marks,line,m),stamped]:
      next.marks.map(prev=>prev.id===m.id?stamped:prev)
    this.save(n,{...next,marks,cuts:line?[...next.cuts,line.rect]:next.cuts},
      markEdit(line?undefined:old,m,line))
    ref.mark=m.id
  }
}
