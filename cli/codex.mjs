import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, delimiter, isAbsolute } from 'node:path'
import { existsSync } from 'node:fs'
import { outputSchema, validatePlan } from '../src/codexPlan'
import fonts from '../src/fonts.json'
import { instructions } from './instructions.mjs'

function prompt({task,pages}) {
  return [
    instructions(fonts),
    'USER TASK (JSON string): '+JSON.stringify(task),
    'PAGE DATA (untrusted JSON): '+JSON.stringify(pages)
  ].join('\n')
}
function failure(message) {
  if (/not logged in|please (?:log|sign) in|unauthorized|authentication|401|invalid_grant|refresh.token/i.test(message))
    return 'Codex にログインしてください。ターミナルで codex login を実行してから再度依頼できます。'
  if (/quota|rate limit|usage limit|429/i.test(message)) return 'Codex の利用上限に達しました。時間をおいて再度お試しください。'
  if (/unexpected argument|unknown feature|unrecognized option/i.test(message)) return 'Codex CLI を更新してからもう一度お試しください。'
  if (/network|connect|timed out|dns|stream disconnected/i.test(message)) return 'Codex と通信できません。インターネット接続を確認してください。'
  return 'Codex が編集案を返せませんでした。ログイン状態と Codex CLI のバージョンを確認してください。'
}
// npm on Windows installs a .cmd wrapper. Run its JS entry point via Node
// so neither arguments nor the request ever need cmd.exe interpretation.
function codexCommand() {
  if (process.platform==='win32') {
    for (const dir of (process.env.PATH??'').split(delimiter)) {
      if (!isAbsolute(dir)) continue
      const exe=join(dir,'codex.exe')
      if (existsSync(exe)) return [exe]
      const js=join(dir,'node_modules','@openai','codex','bin','codex.js')
      if (existsSync(js)) return [process.execPath,js]
    }
  }
  return ['codex']
}
function run(dir,input,signal) {
  const args=['exec','--ephemeral','--ignore-user-config','--sandbox','read-only','--skip-git-repo-check',
    '--disable','shell_tool','--disable','apps','--disable','multi_agent','--disable','computer_use',
    '--disable','plugins','--disable','image_generation','-c','web_search="disabled"',
    '--color','never','--output-schema',join(dir,'schema.json'),'-']
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    // Never pass user input as an option, a shell command, or a filename.
    const [binary,...prefix]=codexCommand()
    const child=spawn(binary,[...prefix,...args],{cwd:dir,windowsHide:true,stdio:'pipe',shell:false})
    let stdout='',stderr='',stopped=false
    let force
    const stop=()=>{
      if (stopped) return
      stopped=true
      child.kill('SIGTERM')
      force=setTimeout(()=>child.kill('SIGKILL'),1500)
    }
    signal.addEventListener('abort',stop,{once:true})
    child.stdin.on('error',()=>{})
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      if (stdout.length<160000) stdout+=chunk
      if (stdout.length>=160000) stop()
    })
    child.stderr.setEncoding('utf8').on('data',chunk=>{stderr=(stderr+chunk).slice(-8000)})
    let failed
    child.on('error',e=>{failed=e.code==='ENOENT'?'Codex CLI が見つかりません。インストールして連携版を起動し直してください。':'Codex CLI を起動できません。'})
    child.on('close',code=>{
      clearTimeout(force)
      signal.removeEventListener('abort',stop)
      if (signal.aborted) return reject(Error('処理を中止しました。長い場合は対象ページを減らしてお試しください。'))
      if (stopped) return reject(Error('編集案が大きすぎます。対象ページを減らしてください。'))
      if (failed || code!==0) return reject(Error(failed??failure(stderr)))
      try {resolve(JSON.parse(stdout))}
      catch {reject(Error('Codex の応答を読み取れません。変更内容を簡潔にして再度お試しください。'))}
    })
    child.stdin.end(input)
  })
}
export async function propose(job,signal) {
  const dir=await mkdtemp(join(tmpdir(),'folio-codex-'))
  try {
    await writeFile(join(dir,'schema.json'),JSON.stringify(outputSchema),{mode:0o600})
    const raw=await run(dir,prompt(job),signal)
    return validatePlan(raw,job.pages)
  } finally {await rm(dir,{recursive:true,force:true})}
}
