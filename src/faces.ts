import bundled from './fonts.json'

export type Typeface = { id:string; family:string; tag:string; group:'日本語'|'欧文'|'追加'; variant:string }
export const library = new Map<string,Typeface>(bundled.map(([id,family,tag,file])=>
  [id,{id,family,tag,group:tag.startsWith('欧文')?'欧文':'日本語',variant:file.match(/-(Bold|Medium)\./)?.[1] ?? 'Regular'}]))
export const familyName = (id:string) => library.get(id)?.family ?? '未登録の書体'
export const isLatin = (id:string) => library.get(id)?.group==='欧文'

export async function inspectFont(file:File) {
  if (file.size>32*1024*1024 || !/\.ttf$/i.test(file.name) || file.size<12)
    throw Error('32 MB 以内の静的な TrueType フォント（.ttf）を選んでください。')
  const data=new Uint8Array(await file.arrayBuffer())
  const view=new DataView(data.buffer)
  const tables=new Map<string,number>()
  const count=view.getUint16(4)
  if (view.getUint32(0)!==0x10000 || data.length<12+16*count)
    throw Error('対応していないフォント形式です。')
  for (let i=12;i<12+16*count;i+=16) {
    const offset=view.getUint32(i+8), length=view.getUint32(i+12)
    if (offset+length>data.length) throw Error('書体データが破損しています。')
    if (length) tables.set(String.fromCharCode(...data.slice(i,i+4)),offset)
  }
  if (!tables.has('glyf') || tables.has('fvar') || !tables.has('OS/2'))
    throw Error('可変フォントやカラー専用フォントには対応していません。静的な .ttf をお使いください。')
  const flags=view.getUint16(tables.get('OS/2')!+8)
  if (flags & 0x302 || (flags & 4 && !(flags & 8)))
    throw Error('この書体は編集用の埋め込み、またはサブセット化が制限されています。')
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data))
  const id='local'+Array.from(hash.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('')
  let family=file.name.slice(0,-4),variant='Regular'
  const off=tables.get('name')
  if (off) {
    const base=off+view.getUint16(off+4)
    for (let i=0;i<view.getUint16(off+2);i++) {
      const start=off+6+i*12, key=view.getUint16(start+6)
      if (view.getUint16(start)!==3 || view.getUint16(start+4)!==0x409 || ![1,2].includes(key)) continue
      const pos=base+view.getUint16(start+10)
      const name=new TextDecoder('utf-16be').decode(data.slice(pos,pos+view.getUint16(start+8))).trim().slice(0,100)
      if (name && key===1) family=name
      if (name && key===2) variant=name
    }
  }
  return {data,info:{id,family,variant,tag:variant,group:'追加'} as Typeface}
}
