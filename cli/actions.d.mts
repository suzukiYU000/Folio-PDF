import type { Page, PDFImage, TextLine } from '../src/model'
import type { Edit } from '../src/changes'
import type { PageInfo, Step } from '../src/codexPlan'

type Engine={
  textLines(page:Page):TextLine[]
  listImages(page:Page):PDFImage[]
  comments(pages:Page[]):never[]
  loadTypeface(face:string):void
  missingGlyph(data:{face:string;text:string}):string
}
export class Editor {
  constructor(doc:{pages:Page[];records:Edit[]},author:string,assets:Map<string,unknown>,engine:Engine)
  pages:Page[]
  records:Edit[]
  inspect(n:number):PageInfo
  apply(step:Step):void
}
