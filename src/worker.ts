import { previewPNG, textLines, listImages, releaseSources, comments, exportPDF, missingGlyph, openFile, printSheets, raster, search, setFonts } from './pdf'
import type { RequestMap } from './model'

const handlers: { [K in keyof RequestMap]: (payload: RequestMap[K][0]) => RequestMap[K][1] } = {
  fonts: setFonts,
  release: releaseSources,
  missingGlyph,
  open: openFile,
  images: listImages,
  structure: page=>({lines:textLines(page),images:listImages(page)}),
  preview: ({page,scale})=>previewPNG(page,scale),
  raster: ({ page, scale, lines }) => raster(page, scale, lines),
  search: ({ pages, query }) => search(pages, query),
  comments: ({ pages }) => comments(pages),
  print: ({ pages }) => printSheets(pages),
  export: ({ pages, review, flatten }) => exportPDF(pages,review,flatten),
}
self.onmessage = ({ data: { id, op, payload } }) => {
  try {
    const result = handlers[op as keyof RequestMap](payload)
    const transfer: Transferable[] = []
    if (result instanceof Uint8Array) transfer.push(result.buffer)
    else if (result && typeof result === 'object' && 'pixels' in result && result.pixels instanceof Uint8ClampedArray) transfer.push(result.pixels.buffer)
    self.postMessage({ id, result }, { transfer })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
