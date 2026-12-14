/** Stop the detached host and wait for its output streams to close. */
export async function stopWebProcess(child, closed, timeoutMs = 3000) {
  const signal = name => {
    try { process.kill(-child.pid, name) } catch { /* Process group already exited. */ }
    try { child.kill(name) } catch { /* Process already exited. */ }
  }
  const wait = async () => {
    let timer
    try {
      return await Promise.race([
        closed.then(() => true),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), timeoutMs) }),
      ])
    } finally { clearTimeout(timer) }
  }
  signal('SIGTERM')
  if (await wait()) return
  signal('SIGKILL')
  if (!await wait()) throw new Error('DSH web process did not close after SIGKILL')
}
