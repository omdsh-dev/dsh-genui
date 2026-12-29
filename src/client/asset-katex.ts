/**
 * KaTeX asset bundle — shipped as a standalone on-demand IIFE (`lib/assets/katex.js`)
 * and fetched only when a GenUI card renders TeX math expressions.
 * @module @changfenhuang/dsh-genui/client/asset-katex
 */
import katex from 'katex'

export interface KatexAssetApi {
  render: typeof katex.render
}

const win = globalThis as unknown as { __GenuiAssets__?: Record<string, unknown> }
const assets = win.__GenuiAssets__ ?? (win.__GenuiAssets__ = {})
assets.katex = { render: katex.render }
