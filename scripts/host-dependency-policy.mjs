/** Merge already approved exact versions; pnpm otherwise uses the first matching name. */
export function mergeExactVersionExceptions(rules) {
  const result = []
  const positions = new Map()
  for (const rule of rules) {
    const at = rule.indexOf('@', rule.startsWith('@') ? 1 : 0)
    if (at < 0) { result.push(rule); continue }
    const name = rule.slice(0, at)
    const index = positions.get(name)
    if (index === undefined) { positions.set(name, result.length); result.push(rule); continue }
    const versions = new Set([...result[index].slice(name.length + 1).split('||'), ...rule.slice(at + 1).split('||')].map(value => value.trim()))
    result[index] = `${name}@${[...versions].join(' || ')}`
  }
  return result
}

// DSH still exports ./pipeline after the standalone executor stopped shipping.
// Only a successful registry lookup can establish that a version is absent.
export function needsNativeExecutor(toolExports, version, readVersions) {
  if (toolExports['./pipeline'] === undefined) return false
  const versions = JSON.parse(readVersions())
  if (!Array.isArray(versions) || !versions.length || !versions.every(v => typeof v === 'string')) {
    throw new Error('Invalid version list for @deepseek-ai/dsh-tool-executor-native')
  }
  return versions.includes(version)
}

/** Detect when dsh-client-ui-input-trigger splits its runtime into dsh-client-input-trigger (DSH 0.4.0-alpha.2+). */
export function needsClientInputTrigger(inputTriggerPkg) {
  const name = '@deepseek-ai/dsh-client-input-trigger'
  const inject = inputTriggerPkg?.dsh?.client?.inject
  if (Array.isArray(inject) && inject.includes(name)) return true
  return Boolean(
    inputTriggerPkg?.devDependencies?.[name]
    || inputTriggerPkg?.peerDependencies?.[name]
    || inputTriggerPkg?.dependencies?.[name],
  )
}

/** Detect whether the selected host ships @deepseek-ai/dsh-session-store (0.3.0+ and 0.4.0+ via dsh-agent-loop). */
export function needsSessionStore(hostDeps, agentPeers, agentLoopPeers) {
  const name = '@deepseek-ai/dsh-session-store'
  return Boolean(
    (hostDeps && name in hostDeps)
    || (agentPeers && name in agentPeers)
    || (agentLoopPeers && name in agentLoopPeers),
  )
}
