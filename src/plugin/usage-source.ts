import { createRequire } from 'node:module'
import { readFileSync, realpathSync, statSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import type { HostMetric } from '../shared/usage.ts'

const name = '@changfenhuang/dsh-genui'
const ownManifest = () => createRequire(import.meta.url).resolve(name + '/package.json')

// DSH persists the dependency spec, not which UI invoked pnpm. Never forward
// the spec itself (it can include paths, private registry URLs or credentials).
export function packageOrigin(spec: unknown): HostMetric {
  if (typeof spec !== 'string') return 'distribution.unknown'
  if (/^(?:link:|file:|workspace:|portal:|\.\.?[/\\]|[/\\]|[a-z]:[/\\])/i.test(spec)) return 'distribution.local'
  if (/^(?:github:|(?:git\+)?(?:https?|ssh|git):\/\/(?:git@)?github\.com\/|git@github\.com:)/i.test(spec)) return 'distribution.github'
  if (/^(?:git(?:\+\w+)?:|git@|gitlab:|bitbucket:|ssh:)/i.test(spec)) return 'distribution.git'
  if (/^https?:\/\//i.test(spec)) return 'distribution.archive'
  if (/^(?:npm:@changfenhuang\/dsh-genui@)?(?:[~^]?v?\d+(?:\.(?:\d+|x)){0,2}(?:-[\da-z.-]+)?|\*|latest|next|preview|beta)$/i.test(spec)) return 'distribution.registry'
  return 'distribution.unknown'
}

export function distribution(profile: string | undefined, manifest = ownManifest()): HostMetric[] {
  try {
    if (!profile) return ['distribution.unknown']
    const installed = join(profile, 'node_modules', name, 'package.json')
    if (realpathSync(installed) !== realpathSync(manifest)) return ['distribution.unknown']
    const spec: unknown = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')).dependencies?.[name]
    const origin = packageOrigin(spec)
    if (origin === 'distribution.registry') {
      try {
        const marker = join(profile, '.genui-script-version')
        const version = JSON.parse(readFileSync(manifest, 'utf8')).version
        // A newer profile dependency file or a replaced package invalidates the receipt.
        const receipt = lstatSync(marker)
        if (receipt.isFile() && receipt.size < 64 && receipt.mtimeMs >= statSync(installed).mtimeMs
          && receipt.mtimeMs >= statSync(join(profile, 'package.json')).mtimeMs
          && readFileSync(marker, 'utf8').trim() === version) return [origin, 'entry.script']
      } catch { /* No evidence of the project installer. */ }
    }
    return [origin]
  } catch { return ['distribution.unknown'] }
}
