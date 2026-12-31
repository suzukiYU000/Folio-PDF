import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import pairPage from './connect.html'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { dataLimit, origin, pageLimit } from '../src/codexPlan'
import { propose } from './codex.mjs'
import pkg from '../package.json'

const endpoint=new URL(origin)
const html=new URL('Folio.html',import.meta.url)
const key=()=>randomBytes(32).toString('hex')
const session=key(),fileSession=key()
const controller=new AbortController()
let busy=false

function error(res,status,message) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify({error:message}))
}
function validJob(job) {
  return job && typeof job.task==='string' && job.task.trim() && job.task.length<=4000 &&
    Array.isArray(job.pages) && job.pages.length && job.pages.length<=pageLimit && job.pages.every(p=>
      p && Number.isSafeInteger(p.page) && p.page>0 && Array.isArray(p.objects) &&
      p.objects.every(o=>o && typeof o.id==='string' && ['text','image'].includes(o.kind)))
}
async function handle(req,res) {
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('Content-Security-Policy',"frame-ancestors 'none'")
  if (req.headers.host!==endpoint.host) return error(res,403,'接続先が異なります。')
  if (req.method==='GET') {
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Type','text/html; charset=utf-8')
    if (req.url==='/connect') {
      const nonce=key()
      res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'")
      res.end(pairPage.replace('NONCE',nonce).replace('SESSION_KEY',fileSession))
      return
    }
    if (req.url==='/') {
      res.setHeader('Cross-Origin-Opener-Policy','same-origin')
      // Inject a runtime-only capability. It never goes into a URL, disk or browser storage.
      const file=createReadStream(html)
      let first=true
      await pipeline(file,async function* (chunks) {
        for await (const chunk of chunks) {
          if (!first) {yield chunk;continue}
          const i=chunk.indexOf('<meta name="viewport"')
          if (i<0 || !chunk.includes('name="folio-version" content="'+pkg.version+'"')) throw Error()
          yield chunk.subarray(0,i)
          yield '<meta name="folio-codex" content="'+session+'">'
          yield chunk.subarray(i)
          first=false
        }
      },res)
      return
    }
    return error(res,404,'見つかりません。')
  }
  if (req.url!=='/plan') return error(res,404,'見つかりません。')
  const file=req.headers.origin==='null'
  if (!file && req.headers.origin!==origin) return error(res,403,'このページからは依頼できません。')
  // Never grant cross-origin access to the HTML or the pairing session.
  // A local file must present the key issued by the confirmation popup.
  if (file) {
    res.setHeader('Access-Control-Allow-Origin','null')
    res.setHeader('Vary','Origin')
    if (req.method==='OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers','Content-Type, X-Folio-Key')
      res.setHeader('Access-Control-Allow-Methods','POST')
      res.setHeader('Access-Control-Allow-Private-Network','true')
      res.writeHead(204);res.end();return
    }
  }
  if (req.method!=='POST' || req.headers['x-folio-key']!==(file?fileSession:session))
    return error(res,403,'接続が切れました。もう一度接続してください。')
  if (req.headers['content-type']!=='application/json') return error(res,415,'形式が異なります。')
  if (busy) return error(res,429,'別の依頼を処理中です。完了後にもう一度お試しください。')
  const chunks=[]
  let bytes=0
  for await (const chunk of req) {
    bytes+=chunk.length
    if (bytes>dataLimit) return error(res,413,'対象ページの文字量が多すぎます。範囲を絞ってください。')
    chunks.push(chunk)
  }
  let job
  try {job=JSON.parse(Buffer.concat(chunks).toString('utf8'))} catch {}
  if (!validJob(job)) return error(res,400,'対象ページと依頼内容を確認してください。')
  if (busy) return error(res,429,'別の依頼を処理中です。')
  busy=true
  const client=new AbortController()
  res.once('close',()=>client.abort())
  const signal=AbortSignal.any([client.signal,controller.signal,AbortSignal.timeout(150000)])
  try {
    const plan=await propose(job,signal)
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'})
    res.end(JSON.stringify(plan))
  } catch(e) {
    if (!res.destroyed) error(res,502,/^[ぁ-んァ-ヶ一-龠]|^Codex /.test(e.message)?e.message:'Codex の呼び出しに失敗しました。')
  } finally {busy=false}
}
const server=createServer({requestTimeout:15000,headersTimeout:10000},(req,res)=>{
  handle(req,res).catch(()=>{
    if (!res.headersSent && !res.destroyed) error(res,500,'同じ版の Folio.html と Folio-Codex.mjs を一緒に置いてください。')
    else res.destroy()
  })
})
function openBrowser() {
  if (process.argv.includes('--no-open')) return
  const [command,...args]=process.platform==='win32'?['rundll32.exe','url.dll,FileProtocolHandler',origin+'/']:
    [process.platform==='darwin'?'open':'xdg-open',origin+'/']
  const child=spawn(command,args,{stdio:'ignore',detached:true})
  child.on('error',()=>console.log('ブラウザで '+origin+'/ を開いてください。'))
  child.unref()
}
server.on('error',e=>{
  console.error(e.code==='EADDRINUSE'?'連携用ポートは使用中です。すでにFolioを起動している場合は、その画面で続けてください。':'Folio の連携を起動できません。')
  process.exitCode=1
})
server.listen(Number(endpoint.port),endpoint.hostname,()=>{
  console.log('Folio PDF '+pkg.version+'  ·  '+origin+'/  ·  終了は Ctrl+C')
  openBrowser()
})
for (const event of ['SIGINT','SIGTERM']) process.once(event,()=>{
  controller.abort()
  server.close()
  server.closeAllConnections()
})
