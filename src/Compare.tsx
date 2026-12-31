import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle, Minus, Plus } from 'lucide-react'
import { Button } from './controls'
import { clamp, visibleSize } from './model'
import type { Page } from './model'
import { request } from './backend'

export type Pair={before?:Page;after?:Page;left?:number;right?:number}

// Match by persistent page ID within a document. A newly inserted page
// should not make every subsequent page look modified.
export function pairs(a:Page[],b:Page[],byIndex:boolean):Pair[] {
  if (byIndex) return Array.from({length:Math.max(a.length,b.length)},(_,i)=>({
    before:a[i],after:b[i],left:a[i]?i+1:undefined,right:b[i]?i+1:undefined
  }))
  const positions=new Map(a.map((p,i)=>[p.id,i]))
  const kept=new Set(b.map(p=>p.id))
  const list:Pair[]=b.map((after,i)=>{
    const pos=positions.get(after.id)
    return {before:pos!==undefined?a[pos]:undefined,after,left:pos!==undefined?pos+1:undefined,right:i+1}
  })
  for (const [i,p] of a.entries()) if (!kept.has(p.id)) list.splice(i,0,{before:p,left:i+1})
  return list
}

async function pixels(page:Page|undefined,scale:number) {
  if (!page) return
  const bytes=await request('preview',{page,scale})
  const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
  try {
    const canvas=document.createElement('canvas')
    canvas.width=bitmap.width;canvas.height=bitmap.height
    const ctx=canvas.getContext('2d')!
    ctx.drawImage(bitmap,0,0)
    return ctx.getImageData(0,0,bitmap.width,bitmap.height)
  } finally {bitmap.close()}
}

function compare(a?:ImageData,b?:ImageData) {
  const sameSize=a && b && a.width===b.width && a.height===b.height
  const width=Math.max(a?.width??0,b?.width??0),height=Math.max(a?.height??0,b?.height??0)
  const cell=Math.max(6,Math.ceil(width/150)),cols=Math.ceil(width/cell)
  const cells=new Uint8Array(cols*Math.ceil(height/cell))
  let changes=0
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const i=a?(y*a.width+x)*4:0,j=b?(y*b.width+x)*4:0
    if (!a || !b || y>=a.height || y>=b.height || x>=a.width || x>=b.width ||
      Math.abs(a.data[i]-b.data[j])+Math.abs(a.data[i+1]-b.data[j+1])+Math.abs(a.data[i+2]-b.data[j+2])>24) {
      changes++
      cells[Math.floor(y/cell)*cols+Math.floor(x/cell)]=1
    }
  }
  return {changes:changes>0 || !sameSize,cells,cell,cols}
}

function Side({image,mask,old,zoom,wide,tall,scroller,sync}:{image?:ImageData;mask?:ReturnType<typeof compare>;
  old:boolean;zoom:number;wide:number;tall:number;scroller:{current:HTMLDivElement|null};sync:()=>void}) {
  const ref=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const c=ref.current
    if (!image || !c) return
    c.width=image.width;c.height=image.height
    const ctx=c.getContext('2d')!
    ctx.putImageData(image,0,0)
    if (!mask) return
    ctx.fillStyle=old?'#ff485052':'#1980ff52'
    const {cells,cell,cols}=mask
    for (let i=0;i<cells.length;i++) if (cells[i]) ctx.fillRect(i%cols*cell,Math.floor(i/cols)*cell,cell,cell)
  },[image,mask,old])
  return <div className="proof-scroll" ref={scroller} onScroll={sync}>
    {image?<div className="proof-fit" style={{width:zoom+'%',aspectRatio:wide+'/'+tall}}>
      <canvas ref={ref} aria-label={old?'変更前の表示':'変更後の表示'} style={{width:image.width/wide*100+'%'}}/>
    </div>:<p>この版にはないページです</p>}
  </div>
}

type Rendered={before?:ImageData;after?:ImageData;mask:ReturnType<typeof compare>}
export function Compare({list,index,onIndex,label,rightLabel='現在の版'}:{list:Pair[];index:number;onIndex:(i:number)=>void;label:string;rightLabel?:string}) {
  const [zoom,setZoom]=useState(100)
  const [diff,setDiff]=useState(true)
  const [result,setResult]=useState<Rendered>()
  const [error,setError]=useState('')
  const a=useRef<HTMLDivElement>(null),b=useRef<HTMLDivElement>(null)
  const pair=list[clamp(index,0,list.length-1)]
  const {before,after}=pair
  useEffect(()=>{
    let stale=false
    setResult(undefined);setError('')
    const draw=async()=>{
      const sizes=[before,after].flatMap(p=>p?[visibleSize(p)]:[])
      const scale=Math.min(2.5,...sizes.map(({w,h})=>Math.min(2300/Math.max(w,h),Math.sqrt(3600000/(w*h)))))
      const a=await pixels(before,scale)
      if (stale) return
      const b=before===after?a:await pixels(after,scale)
      if (!stale) setResult({before:a,after:b,mask:compare(a,b)})
    }
    const timer=setTimeout(()=>void draw().catch(()=>{if (!stale) setError('プレビューを作れません。書体とページ設定をご確認ください。')}),50)
    return ()=>{stale=true;clearTimeout(timer)}
  },[before,after])
  function sync(left:boolean) {
    const src=left?a.current:b.current,other=left?b.current:a.current
    if (!src || !other || !before || !after) return
    if (Math.abs(other.scrollLeft-src.scrollLeft)>.5) other.scrollLeft=src.scrollLeft
    if (Math.abs(other.scrollTop-src.scrollTop)>.5) other.scrollTop=src.scrollTop
  }
  const wide=Math.max(result?.before?.width??0,result?.after?.width??0)
  const tall=Math.max(result?.before?.height??0,result?.after?.height??0)
  const mask=diff?result?.mask:undefined
  return <div className="proof-panel">
    <div className="proof-controls group">
      <Button label="比較の前ページ" disabled={!index} onClick={()=>onIndex(index-1)}><ChevronLeft/></Button>
      <span>{index+1} / {list.length}</span>
      <Button label="比較の次ページ" disabled={index>=list.length-1} onClick={()=>onIndex(index+1)}><ChevronRight/></Button>
      <i/><Button label="比較を縮小" disabled={zoom<=100} onClick={()=>setZoom(zoom-25)}><Minus/></Button>
      <button className="proof-zoom" onClick={()=>setZoom(100)}>{zoom}%</button>
      <Button label="比較を拡大" disabled={zoom>=300} onClick={()=>setZoom(zoom+25)}><Plus/></Button>
      <span className="fill"/>
      <label><input type="checkbox" checked={diff} onChange={e=>setDiff(e.target.checked)}/>差分を表示</label>
    </div>
    <div className="proof-labels">
      <b><i/>{label} {pair.left && ' · '+pair.left+' ページ'}</b>
      <b><i/>{rightLabel} {pair.right && ' · '+pair.right+' ページ'}</b>
    </div>
    <div className="proof-pages">
      {result?<><Side old image={result.before} {...{mask,wide,tall,zoom}} scroller={a} sync={()=>sync(true)}/>
        <Side old={false} image={result.after} {...{mask,wide,tall,zoom}} scroller={b} sync={()=>sync(false)}/></>
        :<div className="proof-empty">{error||<><LoaderCircle/>版を比較しています…</>}</div>}
    </div>
    <div className="proof-status">
      <strong>{result?(!before?'ページ追加':!after?'ページ削除':result.mask.changes?'表示に差分あり':pair.left!==pair.right?'ページの移動':'表示に差分なし'):'　'}</strong>
      <span>左右のスクロールは連動します</span>
    </div>
  </div>
}
