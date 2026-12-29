import { readFile, stat } from 'node:fs/promises'

const bundlePath = new URL('../lib/assets/standalone-runtime.js', import.meta.url)
await stat(bundlePath)
const bundle = await readFile(bundlePath, 'utf8')
if (!bundle.includes('__GenuiStandalone__')) {
  throw new Error('standalone runtime is missing required content: __GenuiStandalone__')
}
const eagerKatex = ['genuiStandaloneKatex', 'data:font/woff2;base64,']
const leakedKatex = eagerKatex.filter(value => bundle.includes(value))
if (leakedKatex.length > 0) {
  throw new Error(`standalone runtime should not eagerly inline KaTeX fonts/styles: ${leakedKatex.join(', ')}`)
}
const forbidden = [
  'window.__ModuleLoader__',
  '/plugins/@changfenhuang/dsh-genui',
  'conversation.send',
  '@deepseek-ai/dsh-client-ui-primitives',
]
const found = forbidden.filter(value => bundle.includes(value))
if (found.length > 0) throw new Error(`standalone runtime contains forbidden host references: ${found.join(', ')}`)

const katexPath = new URL('../lib/assets/katex.js', import.meta.url)
await stat(katexPath)
const katexBundle = await readFile(katexPath, 'utf8')
if (!katexBundle.includes('__GenuiAssets__')) {
  throw new Error('katex asset bundle is missing __GenuiAssets__ registration')
}

const katexStylePath = new URL('../lib/assets/katex-style.js', import.meta.url)
await stat(katexStylePath)
const katexStyleBundle = await readFile(katexStylePath, 'utf8')
const requiredStyle = ['genuiStandaloneKatex', 'data:font/woff2;base64,', 'katexStyle']
const missingStyle = requiredStyle.filter(value => !katexStyleBundle.includes(value))
if (missingStyle.length > 0) throw new Error(`katex-style asset is missing required content: ${missingStyle.join(', ')}`)
const fontFallbacks = ['data:font/woff;base64,', 'data:font/ttf;base64,']
const embeddedFallbacks = fontFallbacks.filter(value => katexStyleBundle.includes(value))
if (embeddedFallbacks.length > 0) throw new Error(`katex-style asset contains redundant font formats: ${embeddedFallbacks.join(', ')}`)

console.log('standalone runtime and KaTeX asset bundle check passed')
