import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import {
  TextSelect, Ellipsis, Group, Crop, ChevronDown, Circle, CircleHelp, Copy, Hand, History, Highlighter, ImagePlus, MessageSquare,
  MessagesSquare, Minus, MousePointer2, MoveUpRight, PanelLeft, PenLine, Pencil, Redo2,
  Signature, Square, RectangleHorizontal, Strikethrough, Trash2, Type, Undo2, X
} from 'lucide-react'
import { Button, Colors, Menu } from './controls'
import { isShape, isTextMarkup } from './model'
import type { Mark, Style, Tool, TextMarkup } from './model'

type NavigationProps = {
  side:boolean; toggleSide:()=>void
  undo:()=>void; redo:()=>void; canUndo:boolean; canRedo:boolean
}

type Props = {
  tool:Tool; choose:(tool:Tool)=>void
  navigation:ReactNode
  showHistory:boolean; toggleHistory:()=>void; count:number
  comments:boolean; toggleComments:()=>void; help:()=>void
}
const primary=[
  ['select','選択 (V)','移動',MousePointer2,'ドラッグで移動、文字をダブルクリックで編集 (V)'],
  ['text','テキスト','文字',Type,'文字をクリックで編集、空白をクリックで追加 (T)'],
  ['image','画像','画像',ImagePlus,'画像を追加'],
  ['passage','文章を選択 (S)','文字選択',TextSelect,'文字をなぞってコピー・コメント・蛍光ペン (S)'],
  ['note','コメント','コメント',MessageSquare,'文字をなぞってコメント、空白をクリックでメモ'],
  ['highlight','蛍光ペン','蛍光ペン',Highlighter,'文字に蛍光ペンを付ける (M)'],
  ['strike','取り消し線','取消線',Strikethrough,'同じ文字をもう一度なぞると線を消せます'],
  ['redact','黒塗り','黒塗り',RectangleHorizontal,'選んだ文字や範囲を黒塗り']
] as const
const other=[
  ['multi','複数選択 (G)',Group],['hand','手のひら (H)',Hand],
  ['pen','ペン',Pencil],['signature','署名',Signature],
  ['rect','長方形',Square],['ellipse','楕円',Circle],['line','直線',Minus],['arrow','矢印',MoveUpRight]
] as const

export function Navigation(props:NavigationProps) {
  return <div className="group history">
      <Button label="ページ一覧の表示切り替え" active={props.side} className={props.side?'expanded':''}
        onClick={props.toggleSide}><PanelLeft/></Button>
      <i/>
      <Button label="元に戻す (Ctrl+Z)" disabled={!props.canUndo} onClick={props.undo}><Undo2/></Button>
      <Button label="やり直す (Ctrl+Shift+Z)" disabled={!props.canRedo} onClick={props.redo}><Redo2/></Button>
    </div>
}

// The same tool moves into the overflow menu on smaller screens.
// Keep its current name, icon and pressed state on the menu trigger.
const narrow=matchMedia('(max-width:620px)'), phone=matchMedia('(max-width:480px)')
const watchWidth=(update:()=>void)=>{
  for (const query of [narrow,phone]) query.addEventListener('change',update)
  return ()=>{for (const query of [narrow,phone]) query.removeEventListener('change',update)}
}
const widthMode=()=>phone.matches?'phone':narrow.matches?'narrow':'wide'

export function Toolbar(props:Props) {
  const {tool,choose}=props
  const mode=useSyncExternalStore(watchWidth,widthMode)
  const inMenu=(id:Tool)=>mode!=='wide' && (id==='image'||id==='redact'||mode==='phone' && id==='passage')
  const extra=other.find(([id])=>id===tool)
  const overflow=primary.find(([id])=>tool===id && inMenu(id))
  const Icon=overflow?.[3]??extra?.[2]??Ellipsis
  const name=overflow?.[2]??extra?.[1].split(' ')[0]??'その他'
  const toggle=(id:Tool)=>choose(id===tool?'select':id)
  return <div className="toolbar">
    {props.navigation}
    <div className="group tools" role="toolbar" aria-label="編集ツール">
      {primary.filter(([id])=>!inMenu(id)).map(([id,label,short,Graphic,title])=>
        <Button key={id} label={label} title={title} active={id===tool}
          className={'tool '+id} onClick={()=>toggle(id)}>
          <Graphic fill={id==='select' && tool===id?'currentColor':'none'}/>
          <span>{short}</span>
        </Button>)}
      <Menu label="その他のツール" className="tool additional" title={extra||overflow?name+'・その他のツール':'その他のツール'}
        active={!!extra || !!overflow} align="right" trigger={<><Icon/><span>{name}</span><ChevronDown className="small"/></>}>
        <div className="extra-tools">
          {primary.filter(([id])=>inMenu(id)).map(([id,label,,Graphic])=>
            <button key={id} aria-pressed={tool===id} onClick={()=>toggle(id)}>
              <Graphic/>{label}</button>)}
          {other.map(([id,label,Graphic])=><button key={id} aria-pressed={tool===id} onClick={()=>toggle(id)}>
            <Graphic/>{label}</button>)}
        </div>
      </Menu>
    </div>
    <div className="group secondary">
      <Button label="変更履歴" className="history-toggle" active={props.showHistory} onClick={props.toggleHistory}>
        <History/><span>履歴</span>{props.count>0 && <b/>}
      </Button>
      <Button label="コメント一覧" active={props.comments} onClick={props.toggleComments}><MessagesSquare/></Button>
      <Button label="使い方" onClick={props.help}><CircleHelp/></Button>
    </div>
  </div>
}

const hints:Partial<Record<Tool,string>> = {
  passage:'文字をなぞって操作を選択 · クリックで1行',
  multi:'同じページで要素を選択 · 選んだ要素をドラッグで移動',
  frame:'ドラッグで枠を描く、クリックで余白に合わせる',
  text:'文字をクリックして編集 · 空白をクリックして追加',
  note:'文章をドラッグして引用、クリックでメモを配置',
  highlight:'蛍光ペン · 文字をなぞるか、クリックで1行',
  strike:'取り消し線 · もう一度なぞると消えます',
  redact:'文字をなぞるか、範囲をドラッグ · PDF保存時に全ページを画像化',
  pen:'ドラッグして描画',
}

export function FormatBar({tool,mark,photo,crop,position,style,update,duplicate,remove,edit,comment,markup,close}:{
  tool:Tool;mark?:Mark;photo:boolean;crop:boolean;position:ReactNode;style:Style;update:(s:Partial<Style>)=>void
  duplicate:()=>void;remove:()=>void;edit:()=>void;comment:()=>void;markup:(kind:TextMarkup)=>void;close:()=>void
}) {
  const kind=mark?.kind ?? tool
  const draw=kind==='pen' || isShape(kind) || kind==='signature'
  const hint = isShape(kind) ? other.find(s=>s[0]===kind)![1]+'をドラッグして描画' : hints[kind]
  const colorPicker=<Colors color={style.color} change={color=>update({color})}/>
  return <div className={'formatbar'+(position?' photo-bar':mark && kind==='text'?' text-actions':'')}>
    {position}
    {mark && kind==='image' && crop && <Button label="トリミング" onClick={edit}><Crop/>トリミング</Button>}
    {!mark && <span>{hint}</span>}
    {mark && (kind==='text'||kind==='note') &&
      <Button label="編集" onClick={edit}><PenLine/><span>{kind==='text'?'文字を編集':'編集'}</span></Button>}
    {mark && kind==='text' && <>
      <Button label="選択した文章にコメント" onClick={comment}><MessageSquare/><span>コメント</span></Button>
      <Button label="選択した文章に蛍光ペン" onClick={()=>markup('highlight')}><Highlighter/></Button>
      <Button label="選択した文章に取り消し線" onClick={()=>markup('strike')}><Strikethrough/></Button>
      <Button label="選択した文章を黒塗り" onClick={()=>markup('redact')}><RectangleHorizontal fill="currentColor"/></Button>
    </>}
    {mark && isTextMarkup(kind) && <span>{kind==='redact'?'黒塗り · PDF保存時に全ページを画像化':kind==='strike'?'取り消し線':'蛍光ペン'}</span>}
    {mark && kind==='text'?<Menu label="文字色" trigger={<><span className="swatch" style={{background:style.color}}/><ChevronDown className="small"/></>}>
      <div className="format-color">{colorPicker}</div>
    </Menu>:(draw || kind==='highlight' || kind==='strike' || mark && kind==='note') && colorPicker}
    {draw && <select aria-label="線の太さ" value={style.width} onChange={e=>update({ width:Number(e.target.value) })}>
      {Array.from(new Set([1,2,3,4,6,8,12,style.width])).sort((a,b)=>a-b)
        .map(n=><option key={n} value={n}>{Number(n.toFixed(1))} pt</option>)}
    </select>}
    {mark && !photo && <>
      <i/>{!mark.anchor && <Button label="複製" onClick={duplicate}><Copy/></Button>}
      <Button label="削除" onClick={remove}><Trash2/></Button>
    </>}
    <i/><Button label="選択を解除" onClick={close}><X/></Button>
  </div>
}
