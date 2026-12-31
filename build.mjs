import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { mkdir, readFile, writeFile, copyFile, chmod } from 'node:fs/promises'

const desktop=process.argv.includes('--desktop')
const read = path => readFile(path, 'utf8')
const base64 = async path => (await readFile(path)).toString('base64')
const options = { bundle: true, write: false, minify: true, target: 'es2022', legalComments: 'inline' }
const bundle = async (entry, settings) =>
  (await build({ ...options, entryPoints: [entry], ...settings })).outputFiles[0].text
const worker = await bundle('src/worker.ts', { format: 'esm', define: { 'import.meta.url':'self.location.href' }, external: ['node:fs', 'module'] })
const app = await bundle('src/main.tsx', {
  plugins:desktop?[{name:'desktop',setup(api){
    api.onResolve({filter:/^\.\/native$/},()=>({path:resolve('src/native.desktop.ts')}))
  }}]:[],
  define: { 'process.env.NODE_ENV': '"production"' } })
const css = await bundle('src/style.css', {loader:{'.ttf':'dataurl'}})
const faces = JSON.parse(await read('src/fonts.json'))
const fontData = {}
for (const [id,,,file] of faces) {
  fontData['font-'+id] = gzipSync(await readFile('assets/'+file),{level:6}).toString('base64')
}
const notices = await Promise.all([
  ...(desktop?['node_modules/@tauri-apps/api/LICENSE-MIT','node_modules/flatted/LICENSE']:[]),
  'LICENSE', 'node_modules/react/LICENSE', 'node_modules/react-dom/LICENSE',
  'node_modules/scheduler/LICENSE', 'node_modules/lucide-react/LICENSE',
  'node_modules/fflate/LICENSE','assets/ui/OFL.txt',
  ...faces.filter(row=>row[3].startsWith('fonts/')).map(([id])=>'assets/fonts/'+id+'-OFL.txt'),
  'assets/zenkakugothicnew-OFL.txt','assets/zenoldmincho-OFL.txt','assets/librecaslontext-OFL.txt'
].map(async path => path + '\n' + await read(path)))
// Same PDF code as the desktop UI. Swap the canvas-based metrics and the
// browser worker bridge for direct MuPDF calls when running under Node.
const cli=await bundle('cli/folio.mjs',{platform:'node',format:'esm',target:'node22',minify:false,
  plugins:[{name:'headless',setup(api) {
    api.onResolve({filter:/^\.\/(backend|metrics)$/},()=>({path:resolve('cli/backend.mjs')}))
  }}]})

const bridge=await bundle('cli/bridge.mjs',{platform:'node',format:'esm',target:'node22',minify:false,
  loader:{'.html':'text'}})

const scripts = {
  ...(!desktop && {bridge: Buffer.from(bridge).toString('base64'),cli: Buffer.from(cli).toString('base64')}),
  wasm: await base64('node_modules/mupdf/dist/mupdf-wasm.wasm'),
  ...fontData,
  mountain: await base64('assets/kamikochi.jpg'),
  forest: await base64('assets/forest.jpg'),
  sample: await base64('assets/sample.pdf'),
  notices: notices.join('\n\n'),
  worker
}
if (desktop) {
  // No HTTP server, external URLs, inline script, or executable downloads.
  const out='desktop-dist/'
  await mkdir(out,{recursive:true})
  const {instructions}=await import('./cli/instructions.mjs')
  const schema=await bundle('src/codexPlan.ts',{format:'esm'})
  const {outputSchema}=await import('data:text/javascript;base64,'+Buffer.from(schema).toString('base64'))
  const catalog=await bundle('src/mcpTools.ts',{format:'esm'})
  const {mcpTools}=await import('data:text/javascript;base64,'+Buffer.from(catalog).toString('base64'))
  const resources='for (const [key,text] of Object.entries('+JSON.stringify(scripts)+')) {'+
    'const el=document.createElement("script");el.type="application/octet-stream";el.id=key;el.textContent=text;document.body.append(el)}'
  await Promise.all([
    writeFile(out+'mcp-tools.json',JSON.stringify(mcpTools)),
    writeFile(out+'codex-schema.json',JSON.stringify(outputSchema)),
    writeFile(out+'instructions.txt',instructions(faces)),
    writeFile(out+'assets.js',resources),writeFile(out+'editor.js',app),writeFile(out+'style.css',css),
    writeFile(out+'index.html',[
      '<!doctype html><html lang="ja"><head><meta charset="UTF-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      '<title>Folio PDF</title><link rel="stylesheet" href="style.css"></head>',
      '<body><div id="app"><div class="splash">Folio PDF を開いています…</div></div>',
      '<script src="assets.js"></script><script src="editor.js"></script></body></html>'
    ].join('\n'))
  ])
  console.log('Folio Desktop assets ready')
  process.exit(0)
}
const inert = Object.entries(scripts).map(([name, value]) =>
  `<script type="application/octet-stream" id="${name}">${value.replaceAll('</script', '<\\/script')}</script>`
).join('\n')
const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="folio-version" content="${JSON.parse(await read('package.json')).version}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src http://127.0.0.1:47631; script-src 'unsafe-inline' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; font-src data:; img-src blob: data:; frame-src blob:; object-src blob:; base-uri 'none'; form-action 'none'">
<title>Folio PDF</title>
<style>${css}</style></head><body>
<div id="app"><div class="splash">Folio PDF を開いています…</div></div>
${inert}
<script>${app.replaceAll('</script', '<\\/script')}</script></body></html>`
await mkdir('dist', { recursive: true })
await writeFile('dist/Folio.html', html)
console.log('dist/Folio.html', (Buffer.byteLength(html) / 1048576).toFixed(1), 'MiB')

await writeFile('dist/folio.mjs',cli)

await writeFile('dist/Folio-Codex.mjs',bridge)
for (const name of ['Folio-Codex.command','Folio-Codex.cmd']) await copyFile('cli/'+name,'dist/'+name)
await chmod('dist/Folio-Codex.command',0o755)
let guide=await read('assets/guide.html')
for (const name of ['workspace','phone','request','review']) {
  const image='guide/'+name+'.png'
  guide=guide.replace('"'+image+'"','"data:image/png;base64,'+await base64('assets/'+image)+'"')
}
await writeFile('dist/Folio-Guide.html',guide)
