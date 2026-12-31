const metrics=new Map<string,Map<string,number>>()
export function resetMetrics(face:string) {metrics.delete(face)}
let context:CanvasRenderingContext2D
export function measure(face:string) {
  if (!metrics.has(face)) metrics.set(face,new Map())
  const cache=metrics.get(face)!
  context ??= document.createElement('canvas').getContext('2d')!
  context.font='1000px '+face
  context.fontKerning='none'
  return (c:string)=>{
    if (!cache.has(c)) cache.set(c,context.measureText(c).width/1000)
    return cache.get(c)!
  }
}
