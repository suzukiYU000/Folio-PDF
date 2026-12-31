#!/usr/bin/env node
// The integration suite runs with a private PATH. No real model or account.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
const args=process.argv.slice(2)
assert.equal(args[0],'exec')
assert.equal(args.at(-1),'-')
assert.equal(args[args.indexOf('--sandbox')+1],'read-only')
for (const flag of ['--ephemeral','--ignore-user-config','shell_tool','apps','computer_use']) assert.ok(args.includes(flag))
const schema=JSON.parse(readFileSync(args[args.indexOf('--output-schema')+1]))
assert.equal(schema.additionalProperties,false)
const input=readFileSync(0,'utf8')
const task=JSON.parse(input.split('USER TASK (JSON string): ')[1].split('\n')[0])
const pages=JSON.parse(input.split('PAGE DATA (untrusted JSON): ')[1])
assert.ok(!args.includes(task))
const objects=pages.flatMap(p=>p.objects)
assert.ok(objects.every(o=>['text','image'].includes(o.kind) && !('image' in o) && !('author' in o) && !('quote' in o)))
const heading=objects.find(o=>o.text==='水と緑の回廊を歩く')
const second=objects.find(o=>o.text?.startsWith('北アルプス'))
const reply=steps=>console.log(JSON.stringify({summary:'見出しと本文を確認しました。',steps}))
if (task==='wait') {
  writeFileSync(process.env.WAIT_FLAG,'started')
  setTimeout(()=>reply([]),60000)
} else if (task==='bad scope') reply([{op:'rotate',page:2,degrees:90}])
else if (task==='bad field') reply([{op:'text',page:1,text:'no',x:1,y:2,path:'file'}])
else if (task==='bad shape') reply([{op:'delete',id:'1.t1',bad:null}])
else if (task==='bad response') console.log('junk')
else if (task==='no edits') reply([])
else if (task==='two') reply(pages.map(p=>({op:'text',page:p.page,x:5,y:5,size:10,text:'TEST '+p.page})))
else if (task==='invalid') reply([{op:'replace',id:heading.id,text:'破棄する変更案'},{op:'move',id:heading.id,x:2000}])
else if (task==='layout') {
  const photo=objects.filter(o=>o.kind==='image').at(-1)
  reply([{op:'move',id:photo.id,x:photo.x-3,y:null},{op:'crop',id:photo.id,zoom:1.2,focusX:.5,focusY:.5},
    {op:'comment',id:second.id,quote:'北アルプス',text:'地名を確認してください。'}])
} else {
  assert.equal(pages.length,1)
  assert.equal(pages[0].page,1)
  reply([{op:'replace',id:heading.id,text:'川辺を歩く',bold:null,face:'mincho',size:null,width:null,color:null},
    {op:'highlight',id:second.id,quote:'北アルプス',occurrence:null,color:null}])
}
