import { asset } from './runtime.mjs'
import { gunzipSync } from 'node:zlib'
import { exportPDF, openFile, fontAdvance, setFonts } from '../src/pdf'
import { library } from '../src/faces'
const ready=new Set()
export function loadTypeface(face) {
  if (ready.has(face)) return
  if (!library.has(face)) throw Error('未登録の書体です。--font で元の TTF を指定してください。')
  setFonts({[face]:new Uint8Array(gunzipSync(asset('font-'+face)))})
  ready.add(face)
}
export function customTypeface(info,data) {
  setFonts({[info.id]:data})
  library.set(info.id,info)
  ready.add(info.id)
}
export function measure(face) {
  loadTypeface(face)
  return char=>fontAdvance(face,char)
}
export function openSource(options) {return openFile(options)}
export function request(op,{pages}) {
  if (op!=='export') throw Error('Unknown worker operation')
  return exportPDF(pages)
}
