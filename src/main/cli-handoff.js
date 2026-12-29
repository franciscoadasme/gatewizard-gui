/**
 * Hand a second launch to the open GateWizard window.
 * Unix socket on Linux/macOS, named pipe on Windows.
 */

import { existsSync, unlinkSync } from 'fs'
import net from 'net'
import path from 'path'
import { getAppConfigDir } from '../../scripts/gpu-cache.cjs'

/**
 * @param {{ platform?: string, configDir?: string }} [opts]
 */
export function cliSocketPath(opts = {}) {
  const platform = opts.platform || process.platform
  const configDir = opts.configDir || getAppConfigDir()
  if (platform === 'win32') return '\\\\.\\pipe\\gatewizard-gui-cli'
  return path.join(configDir, 'cli.sock')
}

/**
 * @param {string} socketPath
 * @param {object} payload
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<boolean>}
 */
export function forwardCliRequest(socketPath, payload, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 1500
  return new Promise((resolve) => {
    const socket = net.connect(socketPath)
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      try {
        socket.destroy()
      } catch {
        /* already closed */
      }
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    socket.setEncoding('utf8')
    let buf = ''
    socket.on('connect', () => {
      socket.write(`${JSON.stringify(payload)}\n`)
    })
    socket.on('data', (chunk) => {
      buf += chunk
      if (buf.includes('\n')) {
        clearTimeout(timer)
        finish(buf.trim().startsWith('ok'))
      }
    })
    socket.on('error', () => {
      clearTimeout(timer)
      finish(false)
    })
    socket.on('end', () => {
      clearTimeout(timer)
      finish(buf.trim().startsWith('ok'))
    })
  })
}

/**
 * Retry until the open window accepts the request, or the wait runs out.
 * @param {string} socketPath
 * @param {object} payload
 * @param {{ attempts?: number, delayMs?: number, timeoutMs?: number }} [opts]
 */
export async function forwardCliRequestWithRetry(socketPath, payload, opts = {}) {
  const attempts = opts.attempts ?? 20
  const delayMs = opts.delayMs ?? 250
  for (let i = 0; i < attempts; i++) {
    const ok = await forwardCliRequest(socketPath, payload, { timeoutMs: opts.timeoutMs ?? 800 })
    if (ok) return true
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
  return false
}

/**
 * @param {string} socketPath
 * @returns {Promise<boolean>}
 */
export function cliServerIsLive(socketPath) {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath)
    const finish = (ok) => {
      try {
        socket.destroy()
      } catch {
        /* already closed */
      }
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), 400)
    socket.on('connect', () => {
      clearTimeout(timer)
      finish(true)
    })
    socket.on('error', () => {
      clearTimeout(timer)
      finish(false)
    })
  })
}

/**
 * @param {string} socketPath
 * @param {(payload: object) => void} onRequest
 * @returns {Promise<import('net').Server>}
 */
export async function startCliServer(socketPath, onRequest) {
  if (process.platform !== 'win32' && existsSync(socketPath)) {
    const live = await cliServerIsLive(socketPath)
    if (live) {
      const err = new Error('CLI socket is already in use')
      err.code = 'EADDRINUSE'
      throw err
    }
    try {
      unlinkSync(socketPath)
    } catch {
      /* stale socket already gone */
    }
  }
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.setEncoding('utf8')
      let buf = ''
      socket.on('data', (chunk) => {
        buf += chunk
        const nl = buf.indexOf('\n')
        if (nl < 0) return
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        try {
          const payload = JSON.parse(line)
          onRequest(payload)
          socket.end('ok\n')
        } catch {
          socket.end('err\n')
        }
      })
    })
    server.once('error', reject)
    server.listen(socketPath, () => {
      server.off('error', reject)
      resolve(server)
    })
  })
}

/**
 * Bind the socket, or report that another window already owns it.
 * @param {string} socketPath
 * @param {(payload: object) => void} onRequest
 * @returns {Promise<import('net').Server | null>}
 */
export async function startCliServerOrBusy(socketPath, onRequest) {
  try {
    return await startCliServer(socketPath, onRequest)
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : ''
    if (code === 'EADDRINUSE') return null
    throw err
  }
}
