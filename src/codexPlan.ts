// The two ends of the local connection agree on this restricted subset of
// FolioEdit. It has no file/path fields and no arbitrary commands.
export const origin='http://127.0.0.1:47631'
export const pageLimit=20
export const dataLimit=120000
export type ElementInfo={
  id:string; label:string; kind:string; x:number; y:number; width:number; height:number; text?:string
  size?:number; face?:string; color?:string; bold?:boolean; canCrop?:boolean; locked?:boolean
}
export type PageInfo={page:number;width:number;height:number;rotation:number;objects:ElementInfo[]}
export type Step={op:string;id?:string;page?:number;face?:string;[key:string]:unknown}
export type Plan={summary:string;steps:Step[]}

const styles=['face?','size?','bold?','color?','width?']
const quote=['id','quote?','occurrence?']
const operations:Record<string,string[]>={
  replace:['id','text',...styles],
  text:['page','x','y','text',...styles],
  move:['id','x?','y?'],
  crop:['id','zoom','focusX?','focusY?'],
  highlight:[...quote,'color?'],strike:[...quote,'color?'],unstrike:quote,comment:[...quote,'text'],
  rectangle:['page','x','y','width','height','color?'],
  rotate:['page','degrees'],delete:['id']
}
const fieldType=(k:string)=>['id','text','quote','color','face'].includes(k)?'string':
  ['page','occurrence','degrees'].includes(k)?'integer':k==='bold'?'boolean':'number'
function object<T extends Record<string,unknown>>(properties:T) {
  return {type:'object',additionalProperties:false,properties,required:Object.keys(properties)}
}
// Optional fields are null in strict model output, omitted in the local plan.
export const outputSchema=object({
  summary:{type:'string'},
  steps:{type:'array',items:{anyOf:Object.entries(operations).map(([op,fields])=>{
    const props:Record<string,{type:string|string[];enum?:string[]}>={op:{type:'string',enum:[op]}}
    for (const item of fields) {
      const k=item.replace(/\?$/,'')
      props[k]={type:k===item?fieldType(k):[fieldType(k),'null']}
    }
    return object(props)
  })}}
})
function plain(v:unknown):v is Record<string,unknown> {
  return !!v && typeof v==='object' && !Array.isArray(v)
}
function validValue(k:string,v:unknown) {
  switch (fieldType(k)) {
    case 'string':return typeof v==='string' && v.trim() && v.length<=16000
    case 'boolean':return typeof v==='boolean'
    case 'integer':return Number.isSafeInteger(v)
    default:return Number.isFinite(v)
  }
}
export function validatePlan(value:unknown,pages:PageInfo[]):Plan {
  const bad=()=>new Error('編集案の形式を確認できません。変更箇所を絞って、もう一度依頼してください。')
  if (!plain(value) || typeof value.summary!=='string' || value.summary.length>1200 ||
      !Array.isArray(value.steps) || value.steps.length>60 || Object.keys(value).length!==2) throw bad()
  const targets=new Set(pages.map(p=>p.page))
  const ids=new Set(pages.flatMap(p=>p.objects.map(m=>m.id)))
  const steps:Step[]=value.steps.map(raw=>{
    if (!plain(raw) || typeof raw.op!=='string' || !Object.hasOwn(operations,raw.op)) throw bad()
    const keys=operations[raw.op]
    const step:Step={op:raw.op}
    for (const key of Object.keys(raw)) {
      if (key==='op') continue
      if (!keys.includes(key) && !keys.includes(key+'?')) throw bad()
      if (raw[key]===null && keys.includes(key+'?')) continue
      if (!validValue(key,raw[key])) throw bad()
      step[key]=raw[key]
    }
    if (keys.some(k=>!k.endsWith('?') && !Object.hasOwn(step,k))) throw bad()
    if (step.id!==undefined && !ids.has(step.id) || step.page!==undefined && !targets.has(step.page))
      throw Error('指定範囲にない項目が含まれるため、変更案を破棄しました。')
    return step
  })
  return {summary:value.summary.trim(),steps}
}
