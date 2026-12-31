import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import * as pdf from 'mupdf'

let browser,server,dir,origin,marker
before(async()=>{
  mkdirSync('tmp',{recursive:true})
  dir=resolve(mkdtempSync('tmp/codex-'))
  // Give this test its own loopback endpoint even when a user has Folio open.
  const pick=createServer()
  pick.listen(0,'127.0.0.1')
  await once(pick,'listening')
  const {port}=pick.address()
  pick.close()
  origin='http://127.0.0.1:'+port
  const html=readFileSync('dist/Folio.html','utf8').replaceAll('http://127.0.0.1:47631',origin)
  writeFileSync(dir+'/Folio.html',html)
  const bridge=readFileSync('dist/Folio-Codex.mjs','utf8')
  assert.ok(bridge.includes('http://127.0.0.1:47631'))
  writeFileSync(dir+'/Folio-Codex.mjs',bridge.replaceAll('http://127.0.0.1:47631',origin))
  const stub=readFileSync('tests/stub-codex.mjs')
  if (process.platform==='win32') {
    const bin=dir+'/node_modules/@openai/codex/bin'
    mkdirSync(bin,{recursive:true})
    writeFileSync(bin+'/codex.js',stub)
    writeFileSync(bin+'/package.json','{"type":"module"}')
  } else {
    symlinkSync(process.execPath,dir+'/node')
    writeFileSync(dir+'/codex',stub,{mode:0o755})
  }
  marker=dir+'/waiting'
  server=spawn(process.execPath,[dir+'/Folio-Codex.mjs','--no-open'],{
    env:{...process.env,PATH:dir,WAIT_FLAG:marker}
  })
  const started=await once(server.stdout,'data',{signal:AbortSignal.timeout(8000)})
  assert.ok(String(started[0]).includes(origin))
  const executablePath=process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(existsSync)
  browser=await chromium.launch({executablePath})
})
after(async()=>{
  await browser?.close()
  if (server?.exitCode===null) {server.kill();await once(server,'close')}
  if (dir) rmSync(dir,{recursive:true,force:true})
})
async function setup(t,file=false,mobile=false) {
  const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1400,height:970},locale:'ja-JP'})
  const errors=[],requests=[]
  page.setDefaultTimeout(8000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(r.url()===origin+'/plan' && r.method()==='POST') requests.push(r.postDataJSON())})
  await page.context().route('**/*',route=>{
    const url=route.request().url()
    if (/^https?:/.test(url) && !url.startsWith(origin+'/')) {errors.push('outside request');return route.abort()}
    return route.continue()
  })
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:()=>{document.body.dataset.clipboard='true'}}})
  })
  page.on('download',()=>errors.push('unexpected download'))
  t.after(async()=>{
    if (!t.passed) await page.screenshot({path:'tmp/codex-failure.png'})
    assert.equal(await page.getAttribute('body','data-clipboard'),null)
    await page.close()
    assert.deepEqual(errors,[])
  })
  await page.goto(file?pathToFileURL(dir+'/Folio.html').href:origin+'/')
  await page.waitForSelector('.paper canvas[width]')
  const button=name=>page.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const task=page.getByLabel('編集したい内容')
  const ask=async text=>{await task.fill(text);await click('Codexに依頼')}
  await click('AIに依頼')
  await page.locator('.ai-structure summary').waitFor()
  return {page,button,click,task,ask,requests}
}
test('only a paired Folio on this computer can request a plan',async()=>{
  for (const source of [origin,'null','https://example.org']) {
    const res=await fetch(origin+'/plan',{method:'POST',headers:{'Origin':source,'Content-Type':'application/json'},body:'{}'})
    assert.equal(res.status,403)
    assert.notEqual(res.headers.get('Access-Control-Allow-Origin'),'*')
  }
  for (const url of ['/Folio.html','/folio.mjs','/source','/other']) assert.equal((await fetch(origin+url)).status,404)
  const pair=await fetch(origin+'/connect',{headers:{Origin:'null'}})
  assert.equal(pair.headers.get('Access-Control-Allow-Origin'),null)
  assert.equal(pair.headers.get('X-Frame-Options'),'DENY')
})
test('direct request sends only the selected objects, shows a proof and supports individual undo and export',async t=>{
  const {page,click,requests,task}=await setup(t)
  assert.equal(requests.length,0)
  assert.equal(await page.locator('.ai-setup').count(),0)
  await task.fill('「水と緑の回廊を歩く」を「川辺を歩く」に変更し、\n「北アルプス」に蛍光ペンを付けてください。')
  await page.screenshot({path:'tmp/ai-preview.png',animations:'disabled'})
  await task.fill('')
  await page.locator('.ai-structure summary').click()
  await page.locator('.ai-objects button').filter({hasText:'画像1'}).first().click()
  assert.equal(await task.inputValue(),'1ページ目の画像1')
  assert.equal(await page.locator('.ai-structure[open]').count(),0)
  await task.fill('')
  await page.locator('.ai-structure summary').click()
  await page.locator('.ai-objects button').filter({hasText:'水と緑の回廊を歩く'}).click()
  const target=await task.inputValue()
  assert.match(target,/^1ページ目の文章\d+「水と緑の回廊を歩く」$/)
  await task.press('End')
  await task.pressSequentially(' repair')
  await click('Codexに依頼')
  await page.locator('.ai-review canvas').first().waitFor()
  assert.equal(requests.length,1)
  assert.deepEqual(requests[0].pages.map(p=>p.page),[1])
  const label=requests[0].pages[0].objects.find(o=>o.text==='水と緑の回廊を歩く').label
  assert.equal(target,'1ページ目の'+label+'「水と緑の回廊を歩く」')
  assert.doesNotMatch(JSON.stringify(requests[0]),/\.pdf|\.folio|data:|source|previous|author|上高地 旅のしおり/)
  const heading=page.locator('.paper [aria-label="水と緑の回廊を歩く"]').first()
  assert.ok(await heading.isVisible())
  await page.screenshot({path:'tmp/codex-review.png'})
  await click('依頼を修正')
  assert.match(await task.inputValue(),/repair/)
  await click('Codexに依頼')
  await page.locator('.ai-review canvas').first().waitFor()
  await click('変更を反映')
  await click('変更履歴')
  const cards=page.locator('.review-list article')
  assert.equal(await cards.filter({hasText:'Codex'}).count(),2)
  const title=cards.filter({hasText:'川辺を歩く'})
  await title.getByRole('button',{name:'この変更だけ取り消す'}).click()
  await heading.waitFor()
  assert.equal(await page.locator('.paper .mark.highlight').count(),1)
  await title.getByRole('button',{name:'この変更を再適用'}).click()
  await page.reload()
  await page.locator('.paper .mark.text').first().waitFor()
  assert.equal(await cards.filter({hasText:'Codex'}).count(),2)
  page.removeAllListeners('download')
  const wait=page.waitForEvent('download')
  await page.getByRole('button',{name:/^PDFを保存/}).first().click()
  const doc=new pdf.PDFDocument(readFileSync(await (await wait).path()))
  const text=doc.loadPage(0).toStructuredText('').asText()
  assert.match(text,/川辺を歩く/)
  assert.doesNotMatch(text,/水と緑の回廊を歩く/)
  doc.destroy()
})
test('file edition asks once per window, cancel leaves the source intact, and phone layout fits',async t=>{
  const {page,click,ask,requests}=await setup(t,true,true)
  assert.equal(await page.locator('.ai-setup summary').isVisible(),true)
  const first=page.waitForEvent('popup')
  await ask('layout')
  const denied=await first
  await denied.getByText('キャンセル').click()
  await page.locator('.local-edit .warning').waitFor()
  assert.equal(requests.length,0)
  const next=page.waitForEvent('popup')
  await click('Codexに依頼')
  const popup=await next
  await popup.getByRole('button',{name:'接続して依頼',disabled:false}).waitFor()
  assert.ok((await page.locator('.ai-progress').innerText()).includes(await popup.locator('#code').innerText()))
  await popup.getByText('接続して依頼').click()
  await page.locator('.ai-review canvas').first().waitFor()
  await page.screenshot({path:'tmp/codex-mobile.png'})
  assert.ok(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth))
  await click('依頼を修正')
  await ask('layout')
  await page.locator('.ai-review canvas').first().waitFor()
  assert.equal(requests.length,2)
  await click('変更を反映')
  assert.equal(await page.locator('.paper .mark.note').count(),1)
})
test('unsafe, invalid and partially failing plans stay outside the live document',async t=>{
  const {page,ask,click}=await setup(t)
  for (const [input,message] of [['bad scope',/指定範囲/],['bad field',/形式/],['bad shape',/形式/],['bad response',/応答/],['no edits',/見出し/],['invalid',/適用できません/]]) {
    await ask(input)
    await page.locator('.local-edit .warning').filter({hasText:message}).waitFor()
    assert.equal(await page.locator('.ai-review').count(),0)
  }
  await click('閉じる')
  assert.equal(await page.locator('.paper .mark.text').count(),0)
  assert.equal(await page.locator('.paper [aria-label="水と緑の回廊を歩く"]').count(),1)
})
test('cancel terminates the model process and the next request respects page numbers',async t=>{
  const {page,ask,click,requests}=await setup(t)
  await ask('wait')
  for (let i=0;i<100 && !existsSync(marker);i++) await delay(25)
  assert.ok(existsSync(marker))
  await click('依頼を中止')
  await page.getByLabel('依頼する範囲').selectOption('range')
  await page.getByLabel('対象ページ').fill('2,4')
  await page.locator('.ai-structure summary').waitFor()
  await ask('two')
  await page.locator('.ai-review canvas').first().waitFor()
  assert.deepEqual(requests.at(-1).pages.map(p=>p.page),[2,4])
  await click('比較の次ページ')
  assert.match(await page.locator('.proof-labels').innerText(),/4 ページ/)
  await click('変更を反映')
  await click('変更履歴')
  assert.equal(await page.locator('.review-list article').count(),2)
  await click('元に戻す (Ctrl+Z)')
  assert.equal(await page.locator('.review-list article').count(),1)
})
