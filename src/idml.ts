// The IDML package has a design map, one spread per page, and one Story per
// thread. Linked graphics stay next to the IDML, inside the outer delivery ZIP.
import { strToU8, zipSync } from 'fflate'
import type { Zippable } from 'fflate'
import { notices, previewFace, request } from './backend'
import { familyName, library } from './faces'
import bundled from './fonts.json'
import { gridFor, threads } from './layout'
import { hasRedactions, between, imageBox, transform, visibleSize } from './model'
import type { Mark, Page } from './model'

const mime='application/vnd.adobe.indesign-idml-package'
const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const namespace='xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="8.0"'
const num=(n:number)=>Number(n.toFixed(5))
const coords=(...a:number[])=>a.map(num).join(' ')
const esc=(s:string)=>s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const colorID=(s:string)=>'Color/Folio'+s.slice(1)
function swatch(s:string) {
  const values=[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)).join(' ')
  return '<Color Self="'+colorID(s)+'" Name="Folio'+s.slice(1)+'" Space="RGB" Model="Process" ColorValue="'+values+'"/>'
}
function geometry(w:number,h:number) {
  const points=[[0,0],[0,h],[w,h],[w,0]].map(p=>{
    const pt=coords(...p)
    return '<PathPointType Anchor="'+pt+'" LeftDirection="'+pt+'" RightDirection="'+pt+'"/>'
  })
  return '<Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>'+
    points.join('')+'</PathPointArray></GeometryPathType></PathGeometry></Properties>'
}
function story(id:string,m:Mark) {
  const {frame:f,size,face}=m
  const align={left:'LeftAlign',right:'RightAlign',center:'CenterAlign',justify:'LeftJustified'}[f?.align??m.flow?.align??'left']
  const leading=num(size*(f?.leading??m.flow?.leading??135)/100)
  const font=library.get(face)!
  const bold=m.bold?' StrokeWeight="'+num(size*.035)+'" StrokeColor="'+colorID(m.color)+'"':''
  const content=(m.text??'').split('\n').map(row=>'<Content>'+esc(row)+'</Content>').join('<Br/>')
  return '<Story Self="'+id+'"><ParagraphStyleRange Justification="'+align+'" Hyphenation="false" SpaceBefore="0" SpaceAfter="0">'+
    '<CharacterStyleRange PointSize="'+num(size)+'" FontStyle="'+esc(font.variant)+'" Tracking="'+Math.round(f?.tracking??0)+
    '" FillColor="'+colorID(m.color)+'" Ligatures="false" KerningMethod="$ID/None"'+bold+'>'+
    '<Properties><AppliedFont type="string">'+esc(font.family)+'</AppliedFont><Leading type="unit">'+leading+'</Leading></Properties>'+
    content+'</CharacterStyleRange></ParagraphStyleRange></Story>'
}
function textFrame(m:Mark,attrs:string,storyId:string,prev:string,next:string) {
  const f=m.frame
  return '<TextFrame '+attrs+' ContentType="TextType" ParentStory="'+storyId+
    '" PreviousTextFrame="'+prev+'" NextTextFrame="'+next+'">'+
    geometry(f||m.flow?.fixed?m.w:m.w+Math.min(10,m.size*.5),f?m.h:m.h+m.size*.2)+
    '<TextFramePreference TextColumnCount="'+(f?.columns??1)+'" TextColumnGutter="'+num(f?.gutter??0)+
    '" VerticalBalanceColumns="'+!!f?.balance+'" FirstBaselineOffset="FixedHeight" MinimumFirstBaselineOffset="'+num(m.size)+'" VerticalJustification="TopAlign"/>'+
    '</TextFrame>'
}
function rectangle(m:Mark,attrs:string,i:number,file:string,w:number,h:number) {
  const img=imageBox(m)
  const matrix=coords(img.w/w,0,0,img.h/h,img.x-m.x,img.y-m.y)
  const format=file.endsWith('jpg')?'JPEG':'PNG'
  return '<Rectangle '+attrs+' ContentType="GraphicType">'+geometry(m.w,m.h)+
    '<Image Self="image'+i+'" ImageTypeName="$ID/'+format+'" ActualPpi="72 72" ItemTransform="'+matrix+'">'+
    '<Properties><GraphicBounds Left="0" Top="0" Right="'+w+'" Bottom="'+h+'"/></Properties>'+
    '<Link Self="link'+i+'" LinkResourceURI="file:'+file+'" LinkResourceFormat="$ID/'+format+
    '" LinkClassID="35906" LinkClientID="257" StoredState="Normal" LinkType="Normal"/>'+
    '</Image></Rectangle>'
}

export async function designPackage(pages:Page[]) {
  const output:Zippable={}
  output['Proof.pdf']=[await request('export',{pages}),{level:0}]
  const files:Zippable={
    mimetype:[strToU8(mime),{level:0}],
    'META-INF/container.xml':strToU8(xml+'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'+
      '<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>')
  }
  const collections:{[key:string]:string[]}={Spread:[],Story:[],Graphic:[],Preferences:[]}
  function add(kind:string,file:string,body:string) {
    files[file]=strToU8(xml+'<idPkg:'+kind+' '+namespace+'>'+body+'</idPkg:'+kind+'>')
    collections[kind].push('<idPkg:'+kind+' src="'+file+'"/>')
  }
  const flatten=hasRedactions(pages)
  const marks=pages.map(p=>flatten?[]:[...p.marks,...(p.folio?[p.folio]:[])].filter(m=>m.kind==='text'||m.kind==='image'))
  const all=marks.flat()
  const ids=new Map(all.map((m,i)=>[m,'item'+(i+1)]))
  const groups=threads(pages)
  const stories=new Map<Mark,{id:string;prev:string;next:string}>()
  const storyIDs:string[]=[],faces=new Set<string>(),colors=new Set<string>()
  for (const m of all) {
    if (m.kind!=='text'||stories.has(m)) continue
    const group=m.frame?groups.get(m.frame.thread)!:[m]
    const first=group[0]
    const id='story'+(storyIDs.length+1)
    storyIDs.push(id)
    faces.add(first.face)
    colors.add(first.color)
    group.forEach((frame,i)=>stories.set(frame,{id,prev:ids.get(group[i-1])??'n',next:ids.get(group[i+1])??'n'}))
    add('Story','Stories/Story_'+id+'.xml',story(id,first))
  }
  const first=visibleSize(pages[0])
  add('Preferences','Resources/Preferences.xml','<DocumentPreference FacingPages="false" PageWidth="'+num(first.w)+
    '" PageHeight="'+num(first.h)+'" PagesPerDocument="'+pages.length+'"/>')
  add('Graphic','Resources/Graphic.xml',[...colors].map(swatch).join(''))
  let top=0,serial=0
  for (const [i,p] of pages.entries()) {
    const {w,h}=visibleSize(p),grid=gridFor({w,h},p.grid)
    const margin=num(grid.margin)
    const body=[
      '<Page Self="page'+i+'" Name="'+(i+1)+'" GeometricBounds="'+coords(0,0,h,w)+
      '" ItemTransform="1 0 0 1 0 '+num(-h/2)+'" AppliedMaster="n">'+
      '<MarginPreference Top="'+margin+'" Bottom="'+margin+'" Left="'+margin+'" Right="'+margin+
      '" ColumnCount="'+grid.columns+'" ColumnGutter="'+num(grid.gutter)+'"/></Page>'
    ]
    async function graphic(m:Mark,attrs:string,blob:Blob) {
      const path='Links/Art'+(++serial)+(blob.type==='image/jpeg'?'.jpg':'.png')
      const img=await createImageBitmap(blob)
      try {
        body.push(rectangle(m,attrs,serial,path,img.width,img.height))
        output[path]=[new Uint8Array(await blob.arrayBuffer()),{level:0}]
      } finally {img.close()}
    }
    const drawing=p.marks.filter(m=>!['text','image','note','strike'].includes(m.kind))
    if (flatten || p.source || drawing.length) {
      const [png]=await request('print',{pages:[flatten?p:{...p,marks:drawing,folio:undefined}]})
      await graphic({x:0,y:0,w,h} as Mark,'Self="bg'+i+'" ItemLayer="base" Locked="true" ItemTransform="1 0 0 1 0 '+num(-h/2)+'"',png)
    }
    for (const m of marks[i]) {
      const mat=between(p,m.turn,p.turn)
      const [x,y]=transform([m.x,m.y],mat)
      const attrs='Self="'+ids.get(m)+'" ItemLayer="art" Locked="'+!!m.locked+'" ItemTransform="'+
        coords(...mat.slice(0,4),x,y-h/2)+'" StrokeWeight="0"'
      if (m.kind==='text') {
        const {id,prev,next}=stories.get(m)!
        body.push(textFrame(m,attrs,id,prev,next))
      } else {
        const [prefix,data]=m.image!.split(',')
        const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
        await graphic(m,attrs,new Blob([bytes],{type:prefix.includes('jpeg')?'image/jpeg':'image/png'}))
      }
    }
    add('Spread','Spreads/Spread_spread'+i+'.xml','<Spread Self="spread'+i+'" PageCount="1" BindingLocation="0" ItemTransform="1 0 0 1 0 '+
      num(top)+'">'+body.join('')+'</Spread>')
    top+=h+72
  }
  files['designmap.xml']=strToU8(xml+'<?aid style="50" type="document" readerVersion="6.0" featureSet="257"?>'+
    '<Document '+namespace+' Self="d" ActiveLayer="art" StoryList="'+storyIDs.join(' ')+'">'+
    collections.Graphic.join('')+collections.Preferences.join('')+
    '<Layer Self="art" Name="Folio"/><Layer Self="base" Name="Background" Locked="true"/>'+
    collections.Spread.join('')+collections.Story.join('')+'</Document>')
  output['Layout.idml']=zipSync(files)
  const missing:string[]=[]
  for (const id of faces) {
    const font=bundled.find(f=>f[0]===id)
    if (font) output['Document fonts/'+font[3].split('/').at(-1)]=await previewFace(id)
    else missing.push(familyName(id))
  }
  if (faces.size>missing.length) output['Document fonts/Licenses.txt']=strToU8(notices())
  output['Readme.txt']=strToU8('Folio PDF  /  InDesign 用の書き出し（試験版）\n\nフォルダ全体を展開してから Layout.idml を開いてください。\n'+
    '画像のリンクが切れていたら Links フォルダから再リンクしてください。\n'+
    '元のPDFや描画は背景画像にしています。原稿や重なり順を Proof.pdf と照合してください。\n'+
    (missing.length?'別途必要な書体　'+missing.join(' / '):''))
  return new Uint8Array(zipSync(output))
}
