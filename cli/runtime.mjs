// Read only embedded binary resources. No HTML or document scripts are executed.
import { readFileSync } from 'node:fs'
import pkg from '../package.json'
let html
function fail(message) {
  process.stderr.write(JSON.stringify({ok:false,error:message})+'\n')
  process.exit(1)
}
if (Number(process.versions.node.split('.')[0])<22) fail('Node.js 22 以降をお使いください。')
try {html=readFileSync(new URL('Folio.html',import.meta.url))}
catch {fail('folio.mjs と同じフォルダに Folio.html を置いてください。')}
if (!html.subarray(0,512).includes('name="folio-version" content="'+pkg.version+'"'))
  fail('同じ版の Folio.html と folio.mjs をお使いください。')
export function asset(name) {
  const marker=Buffer.from('type="application/octet-stream" id="'+name+'">')
  const found=html.indexOf(marker)
  const start=found+marker.length,end=html.indexOf('</script>',start)
  if (found<0 || end<0) fail('Folio.html が一致しません。アプリと同じ版のコマンドをお使いください。')
  return new Uint8Array(Buffer.from(html.toString('ascii',start,end),'base64'))
}
globalThis.$libmupdf_wasm_Module={wasmBinary:asset('wasm'),print:console.error,printErr:console.error}
