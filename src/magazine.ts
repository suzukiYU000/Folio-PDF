import { library } from './faces'
import { sampleImage, loadTypeface } from './backend'
import { blankPage, mm, textFrame } from './layout'
import { defaults, uid } from './model'
import type { Mark } from './model'

const story1='朝の川辺に立つと、まだ眠たそうな山の輪郭が水面に揺れていた。橋の上で見た深い青は、岸に降りると淡い緑に変わる。ひとすくいの水は、驚くほど透明だった。\n　川沿いの道を、流れに逆らって歩いてみる。水の色を決めているのは空だろうか。川底の白い石だろうか。木陰に入るたび、同じ川が違う色を見せる。立ち止まる回数が増えて、予定していた道のりはなかなか進まない。\n　小さな入り江で、写生帳を開いた。青に少しだけ黄色を混ぜる。紙の上に色を置き、もう一度顔を上げると、雲が切れて朝日が差し込んでいた。さっきの色はもう、どこにも見当たらない。\n　帰り道に同じ場所を通るときのために、石のかたちと木の影だけを鉛筆で書き留めた。'
const story2='木々の間から落ちる光が、木道に丸い模様をつくる。歩くたびに音が変わるのは、板の下に小さな水の流れが隠れているかららしい。\n　道の先にあるベンチで、しばらく耳を澄ませた。足音が遠ざかると、今度は頭の上から細い声が聞こえてくる。枝の隙間を渡る小鳥の姿を、目で追う。\n　森を抜けるころには、すっかり日が高くなっていた。朝と同じ橋に戻り、欄干に肘をつく。川の色は、今度はやわらかな銀色だった。'

export async function magazine() {
  await Promise.all(['spacemono','kleeone','spectral'].map(loadTypeface))
  const grid={margin:16*mm,columns:2,gutter:7*mm,numbers:true}
  const size={w:210*mm,h:297*mm}
  const a=grid.margin, w=size.w-2*a, col=(w-grid.gutter)/2, right=size.w-a-col
  const green='#116452', ink='#152f2f'
  function text(x:number,y:number,w:number,h:number,copy:string,pt:number,face:string,
    color=ink,tracking=0,columns=1,align:'left'|'right'|'justify'='left'):Mark {
    const m=textFrame({x,y,w,h},0,grid)
    return {...m,text:copy,size:pt,face,color,frame:{...m.frame!,tracking,columns,align,leading:pt>20?139:175}}
  }
  const photo=(x:number,y:number,w:number,h:number,id:'mountain'|'forest'):Mark=>({
    ...defaults,id:uid(),kind:'image',turn:0,image:sampleImage(id),x,y,w,h,
    aspect:id==='forest'?2/3:1.5,fit:'cover'
  })
  const line=(y:number):Mark=>({...defaults,id:uid(),kind:'line',turn:0,color:green,width:.7,x:a,y,w,h:.01})
  const head=(n:string)=>[
    text(a,31,col,17,'FIELD NOTES   /   '+n,9,'spacemono',green,110),
    text(right,31,col,17,'KAMIKOCHI   ·   JAPAN',9,'spacemono',green,65,1,'right'),
  ]
  const p1=blankPage(size,grid),p2=blankPage(size,grid)
  p1.marks=[...head('01'),photo(a,63,w,330,'mountain'),
    text(a,411,w,18,'水辺の散歩道　　梓川',9.5,'gothic',green,180),
    text(a,441,w,65,'水の色を追って。',41,'mincho',ink,50),
    text(a,510,w,23,'A walk along the Azusa River',13.5,'spectral',green,40),
    line(555),text(a,577,w,205,story1,11.5,'mincho','#252f32',0,2,'justify')]
  p2.marks=[...head('02'),line(60),photo(right,85,col,386,'forest'),
    text(a,87,col,19,'森の散歩道　　木道',9.5,'gothic',green,180),
    text(a,130,col,125,'木漏れ日の\nその先へ。',35,'mincho',ink,65),
    text(a,254,col,33,'Into the woods',13.5,'spectral',green,40),
    text(a,350,col,95,'「音をたどると、\n　見えなかった道が\n　浮かんでくる。」',16,'kleeone',green,20),
    line(506),text(a,539,w,176,story2,12,'mincho','#252f32',0,2,'justify'),
    text(a,741,w,19,'FIELD NOTES    /    EARLY SUMMER',9,'spacemono',green,90)]
  return [p1,p2]
}

// A two-page font specimen doubles as an editable typesetting example.
export async function typeSpecimen() {
  const faces=Array.from(library.values()).filter(face=>face.group!=='追加')
  // Limit simultaneous font decompression on smaller machines.
  for (let i=0;i<faces.length;i+=3) await Promise.all(faces.slice(i,i+3).map(f=>loadTypeface(f.id)))
  return (['日本語','欧文'] as const).map((group,i)=>{
    const set=faces.filter(f=>f.group===group)
    const grid={margin:40,columns:1,gutter:0,numbers:false}
    const page=blankPage({w:210*mm,h:297*mm},grid)
    const ink='#17272f',grey='#53636d',accent='#d83e2c'
    const add=(x:number,y:number,w:number,text:string,face:string,size:number,color=ink,tracking=0)=>{
      const mark=textFrame({x,y,w,h:size*1.45},0,grid)
      page.marks.push({...mark,text,face,size,color,frame:{...mark.frame!,align:'left',tracking}})
    }
    const rule=(y:number,color:string,width=.4)=>page.marks.push({
      id:uid(),...defaults,kind:'line',x:40,y,w:page.w-80,h:.001,turn:0,color,width
    })
    add(40,27,355,'FOLIO    /    TYPE SPECIMEN', 'spacemono',9,accent,100)
    add(491,27,78,'0'+(i+1)+'   /   02','spacemono',9,grey)
    add(40,52,320,group+'書体','mincho',30,ink,50)
    add(424,65,138,i?'Latin  /  10':'Japanese  /  14','spectral',15,grey)
    rule(108,ink,.85)
    const step=666/set.length
    set.forEach(({id,family,tag},j)=>{
      const y=108+j*step
      add(40,y+step/2-6,25,String(j+1+i*14).padStart(2,'0'),'spacemono',8,accent)
      add(70,y+step/2-14,146,family,'lato',11)
      add(70,y+step/2+3,146,tag,'gothic',8,grey)
      add(224,y+step/2-(i?15:13),332,i?'Forest Light  Aa  123':'山と水のあいだ。 あア永 123',id,i?24:19.5)
      rule(y+step,'#cdd5d8')
    })
    add(40,794,510,'Folio PDF　　「書体を選択」で入力した文字を見比べられます。','gothic',9,grey)
    return page
  })
}
