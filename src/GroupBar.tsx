import {
  AlignHorizontalDistributeCenter, AlignHorizontalJustifyStart, AlignHorizontalJustifyCenter, AlignHorizontalJustifyEnd,
  AlignVerticalDistributeCenter, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, X
} from 'lucide-react'
import { Button } from './controls'
import type { Axis } from './arrange'

export function GroupBar({count,apply,close}:{count:number;apply:(a:Axis)=>void;close:()=>void}) {
  return <div className="formatbar arrange" role="toolbar" aria-label="複数選択の整列">
    <strong>{count} 件選択</strong>
    {([['left','左端をそろえる',AlignHorizontalJustifyStart],['center','左右中央をそろえる',AlignHorizontalJustifyCenter],
      ['right','右端をそろえる',AlignHorizontalJustifyEnd],['top','上端をそろえる',AlignVerticalJustifyStart],
      ['middle','上下中央をそろえる',AlignVerticalJustifyCenter],['bottom','下端をそろえる',AlignVerticalJustifyEnd],
      ['evenX','水平方向に等間隔',AlignHorizontalDistributeCenter],['evenY','垂直方向に等間隔',AlignVerticalDistributeCenter]] as const)
      .map(([key,label,Icon],i)=><Button key={key} label={label} disabled={count<(i>=6?3:2)}
        onClick={()=>apply(key)}><Icon/></Button>)}
    <Button label="複数選択を解除" onClick={close}><X/></Button>
  </div>
}
