// Browser builds never import Tauri. Only the desktop build resolves this
// module to native.desktop.ts at bundle time.
export const native:typeof import('./desktop')|undefined=undefined
