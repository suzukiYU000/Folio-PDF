import { familyName } from './faces'
import type { Rect } from 'mupdf'
import { bounds } from './model'
import type { Kind, Mark, Page, TextLine } from './model'

// Keep the review text separate from page content. Never store the source file,
// images or an entire deleted page in a history comment.
export type Description = {
  title:string
  before?:string
  after?:string
  detail?:string
  rect?:Rect
  turn?:number
}
export type Edit = Description & {
  id:string
  page:string
  author:string
  time:number
  imported?:boolean
  undone?:boolean
}
export type PDFHistory = Omit<Edit,'page'>
export type Review = { includeHistory:boolean; edits:Edit[] }

export const kinds: Record<Kind,string> = {
  text:'テキスト', note:'コメント', pen:'ペン', signature:'手書き署名', image:'画像',
  highlight:'マーカー', strike:'取り消し線', redact:'黒塗り', rect:'長方形', ellipse:'楕円', line:'直線', arrow:'矢印',
}

const number = (n:number) => Number(n.toFixed(1))
const position = (m:Mark) => '('+number(m.x)+', '+number(m.y)+') pt'
const dimensions = (m:Mark) => number(m.w)+' × '+number(m.h)+' pt'

export function markEdit(old:Mark|undefined, mark:Mark|undefined, line?:TextLine):Description {
  const item = mark ?? old!
  const name = line ? 'テキスト' : item.anchor && item.kind==='note'?'引用コメント':item.frame?'テキストフレーム':kinds[item.kind]
  const location = item ? {rect:bounds(item),turn:item.turn} : {rect:line!.rect,turn:0}
  if (item?.kind==='redact') return {...location,title:!mark?'黒塗りを削除':old?'黒塗りの範囲を変更':'黒塗りを追加'}
  if (item?.kind==='strike' || (item?.kind==='highlight' && item.anchor))
    return {...location,detail:item.anchor?.quote || '手動で範囲を指定',
      title:name+(!mark?'を削除':old?'の色を変更':'を追加')}
  const before = line?.text ?? old?.text
  if (!mark) return { ...location, title:name+'を削除', before }
  if (!old && !line) return { ...location, title:name+'を追加', after:mark.text }
  const original = old ?? line!
  if (before!==mark.text) return { ...location, title:name+'を変更', before, after:mark.text }
  if (line && (Math.abs(line.baseline[0]-mark.x)>.05||Math.abs(line.baseline[1]-mark.size-mark.y)>.05))
    return {...location,title:'テキストを移動',before:position({...mark,x:line.baseline[0],y:line.baseline[1]-line.size}),after:position(mark)}
  if (line && mark.flow?.fixed) return {...location,title:'テキストの折り返し幅を変更',after:dimensions(mark)}
  if (old && (old.x!==mark.x || old.y!==mark.y))
    return { ...location, title:name+'を移動', before:position(old), after:position(mark) }
  if (old && (old.w!==mark.w || old.h!==mark.h))
    return { ...location, title:name+'のサイズを変更', before:dimensions(old), after:dimensions(mark) }
  if (old && !!old.locked!==!!mark.locked) return {...location,title:name+(mark.locked?'をロック':'のロックを解除')}
  if (old && old.crop!==mark.crop) return {...location,title:'画像のトリミングを変更',
    detail:mark.crop?'倍率 '+Math.round(mark.crop.zoom*100)+'%':'元の切り抜きに戻す'}
  if (old && old.fit!==mark.fit) return {...location,title:'画像の配置方法を変更',after:mark.fit==='cover'?'枠を埋める':'全体を表示'}
  const alignment={left:'左揃え',right:'右揃え',center:'中央揃え',justify:'両端揃え'}
  const format = (value:Mark|TextLine) => [
    mark.kind==='text' ? familyName(value.face)+' '+number(value.size)+' pt'+(value.bold?' 太字':'') : '',
    'width' in value && !['text','note','highlight'].includes(mark.kind) ? number(value.width)+' pt' : '',
    value.color.toUpperCase(),
    'flow' in value && value.flow?alignment[value.flow.align]+' 行送り '+value.flow.leading+'%':'',
    'frame' in value && value.frame?alignment[value.frame.align]+' '+value.frame.columns+' 段（段間 '+number(value.frame.gutter)+' pt） 行送り '+value.frame.leading+'% 字間 '+value.frame.tracking+'‰'+(value.frame.balance && value.frame.columns>1?' 均等配置':''):'',
  ].filter(Boolean).join(' · ')
  return { ...location, title:name+'の書式を変更', before:format(original), after:format(mark) }
}

// The only surviving record of a deleted page is the deletion itself.
// Its summary is placed on the first remaining page at export.
export function activeEdits(log:Edit[],pages:Page[]) {
  const ids = new Set(pages.map(p=>p.id))
  return log.filter(e=>!e.page || ids.has(e.page) || e.undone)
    .map(e=>ids.has(e.page) ? e : {...e,page:pages[0].id})
}

export function importedEdits(pages:Page[]) {
  return pages.flatMap(page=>(page.previous ?? []).map(e=>({
    ...e, imported:true, page:page.id, id:page.id+'-'+e.id,
  }))).sort((a,b)=>a.time-b.time)
}

export function historyBody(edit:Edit) {
  const lines = [edit.title]
  if (edit.detail) lines.push(edit.detail)
  if (edit.before!==undefined) lines.push('変更前　'+edit.before)
  if (edit.after!==undefined) lines.push('変更後　'+edit.after)
  return lines.join('\r').replace(/\r?\n/g,'\r')
}
