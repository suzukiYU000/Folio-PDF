import './runtime.mjs'
import { createHash } from 'node:crypto'
import { copyFileSync, constants, existsSync, readFileSync, writeFileSync, unlinkSync, linkSync } from 'node:fs'
import { resolve, dirname, join, basename, extname } from 'node:path'
import { parseArgs } from 'node:util'
import { loadTypeface, customTypeface } from './backend.mjs'
import { Editor, check, commands } from './actions.mjs'
import { library, inspectFont } from '../src/faces'
import { compose, overflowPage } from '../src/layout'
import { exportPDF, previewPNG, openFile, textLines, comments, listImages, missingGlyph, releaseSources } from '../src/pdf'
import { packProject, readProject, openProject } from '../src/project'
import { uid, hasRedactions } from '../src/model'
import pkg from '../package.json'
import { Image } from 'mupdf'
import { importedEdits } from '../src/changes'

const engine={loadTypeface,missingGlyph,textLines,comments,listImages,decodeImage(data) {
  const bitmap=new Image(new Uint8Array(data))
  const type=data[0]===0xff?'jpeg':'png'
  try {return {aspect:bitmap.getWidth()/bitmap.getHeight(),image:'data:image/'+type+';base64,'+data.toString('base64')}}
  finally {bitmap.destroy()}
}}

async function load(data,name) {
  if (/\.folio$/i.test(name)) {
    const project=await readProject(new File([data],name))
    const {pages}=await openProject(project)
    return {pages:compose(pages),records:importedEdits(pages)}
  }
  const source=uid(),info=openFile({key:source,primary:true,data:new Uint8Array(data)})
  const pages=info.sizes.map((size,index)=>({...size,id:uid(),source,index,turn:0,cuts:[],marks:[],
    previous:info.previous[index],sourceStrikes:info.strikes[index],highlights:info.highlights[index]}))
  return {pages,records:importedEdits(pages)}
}
function dispose(pages) {
  releaseSources({keys:[...new Set(pages.map(p=>p.source).filter(Boolean))]})
}

const help='Folio PDF '+pkg.version+'  |  ローカルPDF編集 (Node.js 22+)\n'+
  'node folio.mjs inspect IN.pdf [--page 1] [--find 文字列]\n'+
  'node folio.mjs apply IN.pdf --plan edits.json --output OUT.folio [--dry-run]\n'+
  'node folio.mjs apply IN.folio --plan - -o OUT.pdf [--review] [--author Codex]\n'+
  'node folio.mjs export IN.folio -o OUT.pdf [--review]\n'+
  'node folio.mjs render IN.pdf --page 1 --dpi 120 -o page.png\n'+
  'node folio.mjs schema | fonts | doctor\n'+
  'PDF と .folio が入力できます。座標は表示中の用紙左上から mm、文字は pt。\n'+
  '画像 --asset logo=logo.png、追加書体 --font local.ttf。入力・既存ファイルは上書きしません。'
const out=value=>process.stdout.write(JSON.stringify(value)+'\n')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')

// Write under a temporary name, then publish it without overwriting another
// process's output. The plan may specify edits, never file-system paths.
function publish(path,bytes) {
  const temp=join(dirname(path),'.folio-'+uid()+'.tmp')
  writeFileSync(temp,bytes,{flag:'wx',mode:0o600})
  try {
    try {linkSync(temp,path)}
    catch (err) {
      if (!['ENOSYS','ENOTSUP','EOPNOTSUPP','EPERM','EXDEV'].includes(err.code)) throw err
      copyFileSync(temp,path,constants.COPYFILE_EXCL)
    }
  } finally {unlinkSync(temp)}
}
async function run() {
  const {positionals,values:v}=parseArgs({allowPositionals:true,strict:true,options:{
    help:{type:'boolean',short:'h'},version:{type:'boolean'},page:{type:'string'},dpi:{type:'string'},
    find:{type:'string'},plan:{type:'string'},output:{type:'string',short:'o'},
    review:{type:'boolean'},'dry-run':{type:'boolean'},author:{type:'string'},
    font:{type:'string',multiple:true},asset:{type:'string',multiple:true}
  }})
  const [command,input]=positionals
  if (v.version) return out({version:pkg.version})
  if (v.help || !command || command==='help') return console.log(help)
  if (command==='schema') return out({format:'FolioEdit/1',version:pkg.version,
    units:'mm from visible page top left. Fonts in pt. Pages, occurrences and object numbers are 1-based.',
    instructions:'Read inspect JSON first. IDs address the input throughout a plan. Optional fields end in ?. Use --plan - for stdin. Output comes only from -o. Use [] for a plain export.',
    example:{format:'FolioEdit/1',steps:[{op:'replace',id:'1.t1',expect:'初稿',text:'校了'},{op:'move',id:'1.i1',y:18}]},
    coordinates:'x,y are absolute. crop.zoom 1..8. focusX and focusY are 0..1. Use #rrggbb. rotate.degrees is clockwise 90,180 or 270. Specify --asset key=path for image and --font file.ttf for additional fonts.',
    optional:'Use sha256 from inspect as a top-level document guard. Include --review for history in a PDF.',
    commands})
  if (command==='doctor') return out({ok:true,version:pkg.version,node:process.version,network:false,fonts:library.size})
  for (const path of v.font??[]) {
    const {info,data}=await inspectFont(new File([readFileSync(path)],basename(path)))
    customTypeface(info,data)
  }
  if (command==='fonts') return out([...library.values()])
  check(['inspect','apply','render','export'].includes(command) && input && positionals.length===2,'コマンドと入力ファイルを確認してください。--help で使い方を表示します。')
  const allowed={export:['review','dry-run','output','font'],inspect:['page','find','font'],apply:['plan','review','dry-run','asset','author','font','output'],render:['page','dpi','output','font']}
  for (const name of Object.keys(v)) check(allowed[command].includes(name),'このコマンドでは --'+name+' を使用できません。')
  const filename=v.output && resolve(v.output)
  if (command!=='inspect') {
    check(filename || v['dry-run'],'--output で新規ファイルを指定してください。')
    if (filename) {
      check(command==='render'?/\.png$/i.test(filename):/\.(pdf|folio)$/i.test(filename),'出力ファイルの拡張子を確認してください。')
      check(!existsSync(filename),'既存ファイルを上書きできません。別名を指定してください。')
    }
  }
  const bytes=readFileSync(input),sha256=hash(bytes)
  const document=await load(bytes,input)
  const editor=new Editor(document,v.author?.trim()||'Folio CLI',new Map(),engine)
  check(editor.author.length<=60,'編集者名は60文字以内です。')
  const count=editor.pages.length
  const page=Number(v.page??1)
  if (v.page!==undefined) editor.page(page)
  const hidden=hasRedactions(editor.pages)
  if (command==='inspect') {
    // A .folio with pending redactions still contains the original text.
    // Deliberately withhold objects until the flattened PDF is opened.
    return out({format:'FolioEdit/1',sha256,pageCount:count,units:'mm',redacted:hidden,
      pages:hidden?[]:v.page!==undefined?[editor.inspect(page,v.find)]:editor.pages.map((_,i)=>editor.inspect(i+1,v.find))})
  }
  if (command==='render') {
    const dpi=Number(v.dpi??120)
    check(Number.isFinite(dpi) && dpi>=20 && dpi<=600,'dpi は 20 ～ 600 です。')
    const png=previewPNG(editor.page(page),dpi/72)
    publish(filename,png)
    return out({ok:true,page,output:filename,width:Buffer.from(png).readUInt32BE(16),height:Buffer.from(png).readUInt32BE(20)})
  }
  check(command==='export' || v.plan,'--plan で JSON ファイル、または - を指定してください。')
  const raw=command==='export'?[]:JSON.parse(readFileSync(v.plan==='-'?0:v.plan,'utf8'))
  const plan=Array.isArray(raw)?{steps:raw}:raw
  check(plan && (plan.format===undefined || plan.format==='FolioEdit/1') &&
    Object.keys(plan).every(k=>['format','sha256','steps'].includes(k)) &&
    Array.isArray(plan.steps) && plan.steps.length<=10000,'編集指示の形式が正しくありません。schema を確認してください。')
  check(plan.sha256===undefined || plan.sha256===sha256,'入力ファイルが変更されています。inspect で確認してください。')
  check(!hidden || !plan.steps.length,'黒塗りがある編集用ファイルは PDF 出力またはプレビューのみ行えます。')
  for (const spec of v.asset??[]) {
    const pos=spec.indexOf('=')
    check(pos>0,'--asset name=path で指定してください。')
    const data=readFileSync(spec.slice(pos+1))
    check(data.length<=32*1024*1024 && (data.subarray(0,8).toString('hex')==='89504e470d0a1a0a' ||
      data.subarray(0,3).toString('hex')==='ffd8ff'),'画像は32 MB以下の PNG・JPEG を指定してください。')
    editor.assets.set(spec.slice(0,pos),data)
  }
  for (const [i,step] of plan.steps.entries()) {
    try {
      editor.apply(step)
      editor.pages=compose(editor.pages)
    } catch (error) {throw Error('steps['+i+'] '+error.message)}
  }
  const project=filename && extname(filename).toLowerCase()==='.folio'
  const redacted=hasRedactions(editor.pages)
  check(!project || !v.review,'--review は PDF 出力専用です。')
  check(!redacted || (!project && !v.review),'黒塗りは履歴のない PDF に出力してください。')
  const over=overflowPage(editor.pages)
  check(project || over<0,(over+1)+' ページに収まらない原稿があります。')
  const review=v.review?{includeHistory:true,edits:editor.records.filter(e=>!e.imported ||
    editor.pages.some(p=>p.id===e.page && p.archived))}:undefined
  const result=project?await packProject(editor.pages,editor.records):exportPDF(editor.pages,review)
  check(!project || result.length<=400*1024*1024,'編集用ファイルが400 MBを超えます。')
  // Reopen before publishing. Validate the generated document even in dry runs.
  const reopened=await load(result,project?'out.folio':'out.pdf')
  check(reopened.pages.length===count,'出力のページ数が一致しません。')
  dispose(reopened.pages)
  if (!v['dry-run']) publish(filename,result)
  out({ok:true,dryRun:!!v['dry-run'],steps:plan.steps.length,changes:editor.edits,pages:count,
    format:project?'folio':'pdf',redacted,output:v['dry-run']?undefined:filename,bytes:result.length,sha256:hash(result)})
}
run().catch(error=>{
  process.stderr.write(JSON.stringify({ok:false,error:String(error?.message||error).slice(0,600)})+'\n')
  process.exitCode=1
})
