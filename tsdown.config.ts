/**
 * dsh-genui build: node-half lib (host plugin, prompt injection) + browser
 * client bundle (the dsh-ui renderer) speaking the dsh module-loader
 * protocol (`window.__ModuleLoader__.load`). Mirrors the dsh repo's
 * packages/client/tsdown.client.ts preset, simplified for one package.
 *
 * Deterministic output: the CSS Modules class map is emitted in fixed
 * UTF-16 local-name order (never localeCompare — system-locale drift), and
 * the production browser bundle carries no sourcemap, so the same source
 * builds byte-identical client.js every time.
 */
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile, realpath } from 'node:fs/promises'
import { basename, dirname, extname, relative, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { UserConfig } from 'tsdown'
import { Rolldown } from 'tsdown'
import { transform } from 'lightningcss'

const ID = '@changfenhuang/dsh-genui'
const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url))

/** Module-table entries this bundle may leave external: platform seed rows
 * (react family, cordis, ui-primitives) answered by the loader's require.
 * `react-dom` and `react-dom/client` join the list for the DOM render channel
 * (pure-plugin fence rendering mounts its own React roots): a bundled
 * react-dom would pair with the host's external React and crash on
 * `ReactCurrentBatchConfig` whenever their majors differ. */
const EXTERNALS = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis', '@deepseek-ai/dsh-client-ui-primitives',
]

const CSS_VIRTUAL_PREFIX = '\0dsh-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'


function cssModulesPlugin(): NonNullable<UserConfig['plugins']>[number] {
  return {
    name: 'dsh-css-modules-inline',
    resolveId(source: string, importer: string | undefined) {
      if (source === 'virtual:genui-register-style') return resolvePath(PROJECT_ROOT, 'src/client/register-style.ts')
      if (!source.endsWith('.module.css')) return null
      // The bundle builds straight from src, so the importer's directory is
      // always the source tree — no lib/types backtracking needed.
      const abs = importer !== undefined ? resolvePath(dirname(importer), source) : source
      const stableId = relative(PROJECT_ROOT, abs).replaceAll('\\', '/')
      return CSS_VIRTUAL_PREFIX + stableId + CSS_VIRTUAL_SUFFIX
    },
    async load(virtualId: string) {
      if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX)) return null
      const stableId = virtualId.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
      const fileId = resolvePath(PROJECT_ROOT, stableId)
      this.addWatchFile(fileId)
      const source = await readFile(fileId)
      const { code, exports: cssExports } = transform({
        filename: stableId,
        code: source,
        cssModules: { pattern: '[hash]_[local]' },
        minify: true,
      })
      // Deterministic key order: fixed UTF-16 comparison on the LOCAL class
      // names (localeCompare depends on the system locale). Values unchanged.
      const entries = Object.entries(cssExports ?? {})
        .map(([local, exp]) => [local, exp.name] as const)
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      const classMap = Object.fromEntries(entries)
      // Share the registration code across all styles in each browser bundle.
      return [
        "import { registerStyle } from 'virtual:genui-register-style';",
        `registerStyle(${JSON.stringify(basename(fileId))}, ${JSON.stringify(code.toString())});`,
        `export default ${JSON.stringify(classMap)};`,
      ].join('\n')
    },
  }
}

const MAPLIBRE_VERSION = '6.16.0'
const MAPLIBRE_MAIN_SHA256 = 'fbbdf8ddd9a48e49059a4be6795a4f214a711314bb5809f72d3730b48e7897e3'
const MAPLIBRE_WORKER_SHA256 = '0bf06492bdb7ba3d4132b78e435621bfba60d5250967991c02b1a73affea8cd5'
const WORKER_FACTORY_PREFIX = 'async function al(){let e=kn.WORKER_URL||el(),t=!tl(e);'

/**
 * Local, version-locked packaging adaptation, not a public MapLibre API.
 * Chromium cannot start the module worker from file://. Its file origin also
 * sends a .cjs Blob through vendor fetch(), forbidden by our offline CSP.
 * Only our exact live Blob takes the direct classic Worker path on file://;
 * native Worker still enforces CSP/origin rules. Every unowned/HTTP path and
 * the vendor pool lifecycle remain unchanged. Fail closed on vendor changes.
 */
export function adaptMaplibreWorkerFactory(code: string, version: string, ownershipModule: string): string {
  if (version !== MAPLIBRE_VERSION || createHash('sha256').update(code).digest('hex') !== MAPLIBRE_MAIN_SHA256
    || code.split(WORKER_FACTORY_PREFIX).length !== 2) throw new Error('MapLibre worker adapter requires the audited 6.16.0 main distribution')
  return `import { isOwnedMapWorkerUrl as __genuiOwnsWorker } from ${JSON.stringify(ownershipModule)};\n`
    + code.replace(WORKER_FACTORY_PREFIX, WORKER_FACTORY_PREFIX
      + 'if(globalThis.location?.protocol==="file:"&&e.startsWith("blob:")&&__genuiOwnsWorker(e))return new Worker(e);')
}

/** Rebundle the official worker as a single classic-compatible IIFE, no runtime dependencies. */
export async function buildMaplibreClassicWorker(workerFile: string): Promise<string> {
  const source = await readFile(workerFile, 'utf8')
  if (createHash('sha256').update(source).digest('hex') !== MAPLIBRE_WORKER_SHA256) throw new Error('MapLibre worker adapter requires the audited 6.16.0 worker distribution')
  const bundle = await Rolldown.rolldown({
    // The package marks modules side-effect-free; the worker entry's self.worker
    // initialization must survive even though its default export is unused.
    input: '\0genui-maplibre-worker', platform: 'browser', treeshake: false,
    plugins: [{
      name: 'genui-maplibre-worker-entry',
      resolveId(id) { if (id === '\0genui-maplibre-worker') return id },
      load(id) { if (id === '\0genui-maplibre-worker') return `import ${JSON.stringify(workerFile)};` },
    }],
  })
  try {
    const { output } = await bundle.generate({ format: 'iife', minify: true, codeSplitting: false })
    const [chunk] = output
    if (output.length !== 1 || chunk?.type !== 'chunk' || chunk.imports.length !== 0 || chunk.dynamicImports.length !== 0) throw new Error('MapLibre worker must be a self-contained classic script')
    return chunk.code
  } finally { await bundle.close() }
}

/** CSS and the self-contained worker stay inert until the lazy map mounts. */
function maplibreResourcesPlugin(): NonNullable<UserConfig['plugins']>[number] {
  const source = resolvePath(PROJECT_ROOT, 'src/client/maplibre-resources.ts')
  const virtualId = '\0dsh-genui-maplibre-resources'
  return {
    name: 'dsh-genui-maplibre-resources',
    async transform(code, id) {
      if (!id.endsWith('/maplibre-gl/dist/maplibre-gl.mjs')) return null
      const main = resolvePath(PROJECT_ROOT, 'node_modules/maplibre-gl/dist/maplibre-gl.mjs')
      if (await realpath(id) !== await realpath(main)) throw new Error('Unexpected MapLibre main distribution')
      const pkg = JSON.parse(await readFile(resolvePath(main, '../../package.json'), 'utf8')) as { version: string }
      return adaptMaplibreWorkerFactory(code, pkg.version, resolvePath(PROJECT_ROOT, 'src/client/map-worker-ownership.ts'))
    },
    resolveId(id: string, importer: string | undefined) {
      return importer !== undefined && resolvePath(dirname(importer), id) === source ? virtualId : null
    },
    async load(id: string) {
      if (id !== virtualId) return null
      const dist = resolvePath(PROJECT_ROOT, 'node_modules/maplibre-gl/dist')
      const cssFile = resolvePath(dist, 'maplibre-gl.css')
      const workerFile = resolvePath(dist, 'maplibre-gl-worker.mjs')
      this.addWatchFile(cssFile)
      this.addWatchFile(workerFile)
      const css = await readFile(cssFile, 'utf8')
      const worker = await buildMaplibreClassicWorker(workerFile)
      return `export const maplibreCss = ${JSON.stringify(css)}; export const maplibreWorker = ${JSON.stringify(worker)};`
    },
  }
}

/** Packages that make up the official `twitter-text` counter (and its own dependencies). */
const TWITTER_TEXT_PACKAGES = /^(?:twitter-text|twemoji-parser|punycode|@babel\/runtime|core-js)(?:\/|$)/u

/**
 * Bundle the official `twitter-text` parser (X counting for `x-post`) without
 * its ES5-era side effects. Its per-function CJS files `require()` core-js 2
 * polyfill modules for Array/RegExp/Object built-ins every supported browser
 * and Node already ship natively; loaded for real they add globals
 * (`__core-js_shared__`, `core`) and may patch built-ins in the host page.
 * Those imports resolve to an empty module here. `punycode` is pinned to the
 * package's own npm dependency rather than Node's deprecated built-in.
 * The counting code itself is bundled unchanged.
 */
function twitterTextPlugin(): NonNullable<UserConfig['plugins']>[number] {
  const emptyId = '\0dsh-genui-core-js-noop'
  const fromTwitterText = (importer: string | undefined): boolean =>
    importer !== undefined && /[\\/](?:twitter-text|twemoji-parser)[\\/]/u.test(importer)
  return {
    name: 'dsh-genui-twitter-text',
    resolveId(source: string, importer: string | undefined) {
      if (!fromTwitterText(importer)) return null
      if (source.startsWith('core-js/modules/')) return { id: emptyId, moduleSideEffects: false }
      if (source === 'punycode') return createRequire(importer!).resolve('punycode/')
      return null
    },
    load(id: string) {
      return id === emptyId ? 'export {}' : null
    },
  }
}

function purityGate(): NonNullable<UserConfig['plugins']>[number] {
  return {
    name: 'dsh-client-bundle-purity',
    resolveId(source: string) {
      if (!source.startsWith('@deepseek-ai/')) return null
      if (EXTERNALS.includes(source)) return null
      throw new Error(
        `client bundle purity: "${source}" is not in the module table (EXTERNALS) — `
        + 'cross-plugin value imports are forbidden; collaborate through cordis services',
      )
    },
  }
}

function standaloneAliasPlugin(): NonNullable<UserConfig['plugins']>[number] {
  const adapterPath = resolvePath(PROJECT_ROOT, 'src/client/primitive-adapter.ts')
  const standaloneAdapterPath = resolvePath(PROJECT_ROOT, 'src/client/standalone/primitive-adapter.tsx')
  const assetLoaderPath = resolvePath(PROJECT_ROOT, 'src/client/asset-loader.ts')
  const standaloneAssetLoaderPath = resolvePath(PROJECT_ROOT, 'src/client/standalone/asset-loader.ts')
  const visualFileLoaderPath = resolvePath(PROJECT_ROOT, 'src/client/visual-file.ts')
  const standaloneVisualFileLoaderPath = resolvePath(PROJECT_ROOT, 'src/client/standalone/visual-file.ts')
  return {
    name: 'dsh-genui-standalone-primitives',
    resolveId(source: string, importer: string | undefined) {
      if (importer === undefined) return null
      const resolved = resolvePath(dirname(importer), source)
      if (resolved === adapterPath) return standaloneAdapterPath
      if (resolved === assetLoaderPath) return standaloneAssetLoaderPath
      return resolved === visualFileLoaderPath ? standaloneVisualFileLoaderPath : null
    },
  }
}

function standaloneKatexCssPlugin(): NonNullable<UserConfig['plugins']>[number] {
  const sourcePath = resolvePath(PROJECT_ROOT, 'src/client/standalone/katex-style.ts')
  const virtualId = '\0dsh-genui-standalone-katex'
  const cssPath = resolvePath(PROJECT_ROOT, 'node_modules/katex/dist/katex.min.css')
  return {
    name: 'dsh-genui-standalone-katex',
    resolveId(source: string, importer: string | undefined) {
      const resolved = importer !== undefined ? resolvePath(dirname(importer), source) : resolvePath(PROJECT_ROOT, source)
      if (resolved === sourcePath) return virtualId
      return null
    },
    async load(id: string) {
      if (id !== virtualId) return null
      const transformed = transform({
        filename: cssPath,
        code: await readFile(cssPath),
        analyzeDependencies: true,
        visitor: {
          Rule: {
            /** 独立 HTML 面向支持 WOFF2 的浏览器，每种字体只需内嵌一份。 */
            'font-face'(rule) {
              const source = rule.value.properties.find(property => property.type === 'source')
              if (source === undefined) throw new Error('KaTeX font face has no source')
              const woff2 = source.value.filter(entry => entry.type === 'url' && entry.value.format?.type === 'woff2')
              if (woff2.length !== 1) throw new Error('KaTeX font face must have exactly one WOFF2 source')
              source.value = woff2
              return rule
            },
          },
        },
      })
      let css = transformed.code.toString()
      for (const dependency of transformed.dependencies ?? []) {
        if (dependency.type !== 'url' || dependency.url.startsWith('data:') || dependency.url.startsWith('#')) continue
        const fontPath = resolvePath(dirname(cssPath), dependency.url)
        const extension = extname(new URL(dependency.url, 'https://genui.invalid/').pathname)
        if (extension !== '.woff2') throw new Error(`unsupported KaTeX asset: ${dependency.url}`)
        const font = await readFile(fontPath)
        css = css.replaceAll(dependency.placeholder, `data:font/woff2;base64,${font.toString('base64')}`)
      }
      return [
        `if (!document.querySelector('style[data-genui-standalone-katex]')) {`,
        `  const style = document.createElement('style');`,
        `  style.dataset.genuiStandaloneKatex = '';`,
        `  style.textContent = ${JSON.stringify(css)};`,
        `  document.head.appendChild(style);`,
        `}`,
        `const win = globalThis;`,
        `(win.__GenuiAssets__ ?? (win.__GenuiAssets__ = {})).katexStyle = true;`,
      ].join('\n')
    },
  }
}

const clientConfig: UserConfig = {
  name: `${ID}/client`,
  entry: { client: 'src/client/index.tsx' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  dts: false,
  // Minified production bundles: the host serves plugin bytes uncompressed,
  // so every byte counts at first-load time.
  minify: true,
  // No sourcemap in the production bundle: nothing ships the map, nothing
  // rewrites paths, builds are byte-identical.
  sourcemap: false,
  clean: false,
  deps: {
    neverBundle: [...EXTERNALS],
    alwaysBundle: (id: string) => !EXTERNALS.includes(id),
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
  },
  plugins: [purityGate(), twitterTextPlugin(), cssModulesPlugin()],
  outputOptions: {
    entryFileNames: 'client.js',
    // The loader fetches one script per plugin; the lazy mermaid/three
    // engines are NOT part of this bundle anymore — they ship as standalone
    // IIFE assets under lib/assets/, fetched on demand by the runtime loaders
    // (see asset-loader.ts). Nothing heavy may re-enter this bundle.
    codeSplitting: false,
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(ID)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

const standaloneConfig: UserConfig = {
  name: `${ID}/standalone`,
  entry: { 'assets/standalone-runtime': 'src/client/standalone/runtime.tsx' },
  outDir: 'lib',
  format: 'iife',
  platform: 'browser',
  dts: false,
  minify: true,
  sourcemap: false,
  clean: false,
  deps: { alwaysBundle: () => true },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
  },
  plugins: [standaloneAliasPlugin(), twitterTextPlugin(), cssModulesPlugin()],
  outputOptions: { entryFileNames: '[name].js', codeSplitting: false },
}

/**
 * Lazy engine assets: mermaid and three ship as standalone single-entry
 * IIFEs that register themselves on `window.__GenuiAssets__` (no
 * module-loader protocol — the loaders read the global directly after script
 * injection). Two configs because rolldown refuses IIFE with multiple
 * entries; each bundle is fully independent (no cross-entry chunks). The
 * main client bundle never contains either engine, so the eager download
 * drops from ~9 MB to the small renderer core.
 */
function assetConfig(name: 'mermaid' | 'three' | 'echarts' | 'echarts-core' | 'echarts-full' | 'icons' | 'maplibre' | 'katex' | 'katex-style', entry: string): UserConfig {
  return {
    name: `${ID}/assets/${name}`,
    entry: { [`assets/${name}`]: entry },
    outDir: 'lib',
    format: 'iife',
    platform: 'browser',
    dts: false,
    // Minified: these engines are huge unminified (6.7 MB / 1.8 MB) and the
    // host serves uncompressed bytes; on-demand loads still want them small.
    minify: true,
    sourcemap: false,
    clean: false,
    deps: {
      neverBundle: [...EXTERNALS],
      alwaysBundle: (id: string) => !EXTERNALS.includes(id),
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      // The IIFE has no module URL. Every mount supplies our embedded worker Blob URL.
      ...(name === 'maplibre' ? { 'import.meta.url': 'undefined' } : {}),
    },
    plugins: [purityGate(), maplibreResourcesPlugin(), ...(name === 'katex-style' ? [standaloneKatexCssPlugin()] : [])],
    outputOptions: {
      entryFileNames: '[name].js',
    },
  }
}

const libConfig: UserConfig = {
  name: ID,
  // Keep the root plugin bundle at lib/index.js, built from src/index.ts.
  entry: { index: 'src/index.ts' },
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  // Use the browser build’s minifier for the published Node entry, too.
  minify: true,
  // Keep the output name aligned with the package's root export.
  outputOptions: { entryFileNames: '[name].js' },
  // The native projection (dsh-go) counts X posts with twitter-text too: bundle
  // it with the same polyfill-free resolution instead of loading core-js into
  // the host process at runtime.
  deps: { alwaysBundle: TWITTER_TEXT_PACKAGES },
  plugins: [twitterTextPlugin()],
  // Cleanup happens in the build script (`rm -rf lib` before tsc): tsdown
  // must never wipe lib/types (tsc's declaration output) mid-pipeline.
  clean: false,
}

export default [
  libConfig,
  // Node cannot strip TypeScript in installed node_modules. Build the offline
  // reader/collector separately so importing GenUI never starts the CLI.
  {
    name: 'genui-usage',
    entry: { 'genui-usage': 'scripts/genui-usage.mjs' },
    outDir: 'lib', platform: 'node', format: ['esm'], target: 'es2024',
    clean: false, dts: false, fixedExtension: false,
    minify: true,
    outputOptions: { entryFileNames: '[name].js' },
  } satisfies UserConfig,
  clientConfig,
  standaloneConfig,
  assetConfig('mermaid', 'src/client/asset-mermaid.ts'),
  assetConfig('three', 'src/client/asset-three.ts'),
  assetConfig('maplibre', 'src/client/asset-maplibre.ts'),
  assetConfig('echarts-core', 'src/client/asset-echarts-core.ts'),
  assetConfig('echarts-full', 'src/client/asset-echarts.ts'),
  // Full 749-glyph icon catalogue (~1 MB of path data): fetched once, only
  // when a spec names a glyph outside the 64 inlined in icon-data.ts.
  assetConfig('icons', 'src/client/icons/asset-icons.ts'),
  assetConfig('katex', 'src/client/asset-katex.ts'),
  assetConfig('katex-style', 'src/client/standalone/katex-style.ts'),
]
