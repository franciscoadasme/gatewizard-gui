/**
 * Command-line parsing for GateWizard GUI launches.
 * Electron and Chromium switches are ignored; GateWizard flags become a load request.
 */

import { existsSync, readFileSync, statSync } from 'fs'
import path from 'path'
import { sidecarFsCandidates } from './wslPaths.js'

export const TOPOLOGY_ONLY_SUFFIXES = new Set(['.psf', '.prmtop', '.parm7', '.top', '.itp', '.tpr'])

export const TRAJECTORY_SUFFIXES = new Set([
  '.dcd',
  '.xtc',
  '.trr',
  '.nc',
  '.mdcrd',
  '.crd',
  '.dtr',
  '.lammpstrj',
  '.h5md'
])

const AMBER_RESTART_SUFFIXES = new Set(['.rst7', '.restrt', '.inpcrd'])

const VALUE_FLAGS = new Set([
  '-top',
  '--top',
  '-coord',
  '--coord',
  '-stride',
  '--stride',
  '-first',
  '--first',
  '-last',
  '--last',
  '-models',
  '--models',
  '-view',
  '--view',
  '-animation',
  '--animation'
])

const LIST_FLAGS = new Set(['-traj', '--traj', '-mol', '--mol', '-traj-mols', '--traj-mols'])

/** Chromium / Electron switches that may appear on the same argv as user files. */
const IGNORED_SWITCHES = new Set([
  '--disable-gpu',
  '--use-angle',
  '--enable-unsafe-swiftshader',
  '--ozone-platform',
  '--disable-gpu-sandbox',
  '--ignore-gpu-blocklist',
  '--enable-gpu-rasterization',
  '--enable-zero-copy',
  '--disable-accelerated-video-decode',
  '--disable-accelerated-video-encode',
  '--disable-features',
  '--js-flags',
  '--use-gl',
  '--in-process-gpu',
  '--disable-software-rasterizer',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--enable-logging',
  '--v',
  '--inspect',
  '--inspect-brk',
  '--remote-debugging-port',
  '--allow-file-access-from-files'
])

/**
 * @param {string} token
 */
function suffixOf(token) {
  const base =
    String(token || '')
      .split(/[/\\]/)
      .pop() || ''
  const lower = base.toLowerCase()
  if (lower.endsWith('.mae.gz')) return '.maegz'
  const dot = lower.lastIndexOf('.')
  return dot >= 0 ? lower.slice(dot) : ''
}

/**
 * @param {string} token
 */
export function isTopologyOnlyName(token) {
  return TOPOLOGY_ONLY_SUFFIXES.has(suffixOf(token))
}

/**
 * @param {string} token
 */
export function isTrajectorySuffixName(token) {
  return TRAJECTORY_SUFFIXES.has(suffixOf(token))
}

/**
 * PDB, GRO, and the other coordinate files that can also stand in as a trajectory.
 * @param {string} token
 */
export function isTrajectoryCapableName(token) {
  const suf = suffixOf(token)
  return TRAJECTORY_SUFFIXES.has(suf) || suf === '.pdb' || suf === '.ent' || suf === '.gro'
}

/**
 * @param {string} token
 */
export function isAmberRestartName(token) {
  return AMBER_RESTART_SUFFIXES.has(suffixOf(token))
}

/**
 * @param {string} token
 */
export function isPdbIdToken(token) {
  return /^[0-9][A-Za-z0-9]{3}$/.test(String(token || '').trim())
}

/**
 * @param {string} flag
 */
function flagName(flag) {
  const eq = flag.indexOf('=')
  return eq >= 0 ? flag.slice(0, eq) : flag
}

/**
 * @param {string} flag
 */
function isIgnoredSwitch(flag) {
  if (!flag.startsWith('-')) return false
  const name = flagName(flag)
  if (name.startsWith('--gatewizard-')) return true
  if (IGNORED_SWITCHES.has(name)) return true
  if (name.startsWith('--inspect')) return true
  return false
}

/**
 * Drop the executable, the dev app path, and Chromium switches.
 * @param {string[]} argv
 * @param {{ defaultApp?: boolean }} [opts]
 * @returns {string[]}
 */
export function userArgsFromArgv(argv, opts = {}) {
  const raw = Array.isArray(argv) ? argv.slice(1) : []
  let args = raw
  if (opts.defaultApp && args.length && !String(args[0]).startsWith('-')) {
    args = args.slice(1)
  } else if (
    args.length &&
    !String(args[0]).startsWith('-') &&
    (args[0] === '.' ||
      String(args[0]).endsWith('.js') ||
      String(args[0]).endsWith('.asar') ||
      String(args[0]).includes('electron.vite'))
  ) {
    args = args.slice(1)
  }
  /** @type {string[]} */
  const out = []
  for (let i = 0; i < args.length; i++) {
    const token = String(args[i])
    if (token === '--') {
      out.push(...args.slice(i).map(String))
      break
    }
    if (isIgnoredSwitch(token)) {
      const name = flagName(token)
      if (
        !token.includes('=') &&
        i + 1 < args.length &&
        !String(args[i + 1]).startsWith('-') &&
        (name === '--use-angle' ||
          name === '--ozone-platform' ||
          name === '--js-flags' ||
          name === '--use-gl' ||
          name === '--remote-debugging-port' ||
          name === '--v' ||
          name === '--disable-features')
      ) {
        i += 1
      }
      continue
    }
    out.push(token)
  }
  return out
}

/**
 * @param {string} filePath
 * @param {(p: string) => boolean} exists
 */
function existingPath(filePath, exists) {
  for (const candidate of sidecarFsCandidates(filePath)) {
    try {
      if (exists(candidate)) return candidate
    } catch {
      /* try the next form */
    }
  }
  return filePath
}

/**
 * @param {string} token
 * @param {string} cwd
 * @param {(p: string) => boolean} exists
 */
export function resolveCliPath(token, cwd, exists) {
  const raw = String(token || '').trim()
  if (!raw) return ''
  const joined = path.isAbsolute(raw) ? raw : path.resolve(cwd || process.cwd(), raw)
  return existingPath(joined, exists)
}

/**
 * @param {string} token
 * @param {string} cwd
 * @param {(p: string) => boolean} exists
 */
function fileExists(token, cwd, exists) {
  const resolved = resolveCliPath(token, cwd, exists)
  try {
    return Boolean(resolved && exists(resolved))
  } catch {
    return false
  }
}

/**
 * @param {string} commandName
 * @param {string} version
 */
export function formatCliHelp(commandName, version) {
  const cmd = commandName || 'gatewizard-gui'
  return [
    `GateWizard GUI ${version || ''}`.trim(),
    '',
    `Usage: ${cmd} [options] [structure ...]`,
    '',
    'Open structures, trajectories, saved views, and animations in Visualize.',
    '',
    '  protein.pdb                     one structure',
    '  a.pdb b.cif                     independent molecules',
    '  system.prmtop run.dcd           topology and trajectory',
    '  scene_view.json                 a saved view',
    '  animation.json                  a saved animation',
    '  6rv2                            PDB ID, when that name is not a file',
    '',
    'Options:',
    '  -top, --top PATH                topology',
    '  -coord, --coord PATH            coordinates that use --top',
    '  -traj, --traj PATH...           trajectory files, in order; repeatable',
    '  -stride, --stride N             keep every Nth frame (1-999)',
    '                                  after -traj, applies to those files',
    '  -first, --first N               first raw frame, 0-based',
    '  -last, --last N                 last raw frame, inclusive',
    '  -mol, --mol PATH...             independent molecules',
    '  -traj-mols, --traj-mols PATH... coordinate files as one trajectory',
    '  -models, --models pick|all|first',
    '                                  multi-model PDB, SDF, or Maestro entries',
    '  --no-companion                  skip the same-stem topology',
    '  -view, --view PATH              saved view',
    '  -animation, --animation PATH    saved animation',
    '  --replace                       clear Visualize before loading',
    '  -h, --help                      show this help',
    '  -V, --version                   show the version',
    '',
    'A second launch sends the files to the open window.',
    ''
  ].join('\n')
}

/**
 * @param {string} raw
 * @param {string} flag
 * @param {{ min: number, max: number }} range
 */
function parseIntFlag(raw, flag, range) {
  const n = Number(raw)
  if (!Number.isInteger(n) || n < range.min || n > range.max) {
    throw new Error(`${flag} needs an integer from ${range.min} to ${range.max}`)
  }
  return n
}

/**
 * @typedef {{ path: string, topology: string | null, pdbId: boolean }} CliMolecule
 * @typedef {{ path: string, stride: number, strideSet: boolean }} CliTrajFile
 * @typedef {{
 *   topology: string,
 *   files: Array<{ path: string, stride: number }>,
 *   first: number | null,
 *   last: number | null
 * }} CliTrajectory
 * @typedef {{
 *   help: boolean,
 *   version: boolean,
 *   replace: boolean,
 *   useCompanionTopology: boolean,
 *   models: 'pick' | 'all' | 'first',
 *   molecules: CliMolecule[],
 *   trajectory: CliTrajectory | null,
 *   view: string | null,
 *   animation: string | null,
 *   missing: string[],
 *   error: string | null
 * }} CliRequest
 */

/**
 * @param {string[]} positionals
 * @param {string} cwd
 * @param {(p: string) => boolean} exists
 * @returns {{ molecules: CliMolecule[], trajectory: { topology: string, files: string[] } | null, error: string | null }}
 */
function classifyPositionals(positionals, cwd, exists) {
  /** @type {CliMolecule[]} */
  const molecules = []
  let i = 0
  while (i < positionals.length) {
    const token = positionals[i]
    const rest = positionals.slice(i + 1)
    const topOnly = isTopologyOnlyName(token)
    const coordTop =
      suffixOf(token) === '.pdb' || suffixOf(token) === '.ent' || suffixOf(token) === '.gro'
    const nextIsTrajSuffix = rest.length > 0 && isTrajectorySuffixName(rest[0])

    if ((topOnly || (coordTop && nextIsTrajSuffix)) && rest.length) {
      const anyTrajSuffix = rest.some((p) => isTrajectorySuffixName(p))
      const allTrajCapable = rest.every(
        (p) => isTrajectoryCapableName(p) || isTrajectorySuffixName(p)
      )
      if (anyTrajSuffix || (topOnly && rest.length > 1 && allTrajCapable)) {
        if (!rest.every((p) => isTrajectoryCapableName(p))) {
          return {
            molecules,
            trajectory: null,
            error: `Trajectory after ${token} includes a file that is not a trajectory: ${rest.find((p) => !isTrajectoryCapableName(p))}`
          }
        }
        return {
          molecules,
          trajectory: { topology: token, files: rest },
          error: null
        }
      }
      if (topOnly && rest.length === 1 && (isAmberRestartName(rest[0]) || coordTopName(rest[0]))) {
        molecules.push({ path: rest[0], topology: token, pdbId: false })
        i += 2
        continue
      }
    }

    if (topOnly && rest.length === 0) {
      return {
        molecules,
        trajectory: null,
        error: `${token} is a topology. Add coordinates with --coord, or a trajectory.`
      }
    }

    if (isTrajectorySuffixName(token)) {
      return {
        molecules,
        trajectory: null,
        error: `${token} needs a topology. Pass the topology first, or use --top and --traj.`
      }
    }

    const pdbId = isPdbIdToken(token) && !fileExists(token, cwd, exists)
    molecules.push({ path: token, topology: null, pdbId })
    i += 1
  }
  return { molecules, trajectory: null, error: null }
}

/**
 * @param {string} token
 */
function coordTopName(token) {
  const suf = suffixOf(token)
  return suf === '.pdb' || suf === '.ent' || suf === '.gro' || suf === '.cif' || suf === '.mmcif'
}

/**
 * @param {{
 *   argv?: string[],
 *   args?: string[],
 *   cwd?: string,
 *   defaultApp?: boolean,
 *   exists?: (p: string) => boolean,
 *   readJson?: (p: string) => unknown,
 *   version?: string,
 *   commandName?: string
 * }} [opts]
 * @returns {CliRequest & { helpText: string, versionText: string }}
 */
export function parseCliArgs(opts = {}) {
  const exists = opts.exists ?? defaultExists
  const readJson = opts.readJson ?? defaultReadJson
  const cwd = opts.cwd || process.cwd()
  const version = opts.version || ''
  const commandName = opts.commandName || 'gatewizard-gui'
  const args =
    opts.args ?? userArgsFromArgv(opts.argv ?? process.argv, { defaultApp: opts.defaultApp })

  /** @type {CliRequest & { helpText: string, versionText: string }} */
  const result = {
    help: false,
    version: false,
    replace: false,
    useCompanionTopology: true,
    models: 'pick',
    molecules: [],
    trajectory: null,
    view: null,
    animation: null,
    missing: [],
    error: null,
    helpText: formatCliHelp(commandName, version),
    versionText: version ? `GateWizard GUI ${version}` : 'GateWizard GUI'
  }

  try {
    /** @type {string[]} */
    const positionals = []
    /** @type {string | null} */
    let topFlag = null
    /** @type {string | null} */
    let viewFlag = null
    /** @type {string | null} */
    let animationFlag = null
    /** @type {string[]} */
    const coordFlags = []
    /** @type {CliTrajFile[]} */
    const trajFlagFiles = []
    /** @type {string[]} */
    const molFlags = []
    /** @type {string[]} */
    const trajMolFlags = []
    let defaultStride = 1
    let strideAppliesToAll = false
    /** @type {CliTrajFile[] | null} */
    let lastTrajGroup = null
    /** @type {number | null} */
    let first = null
    /** @type {number | null} */
    let last = null
    let endOfFlags = false

    for (let i = 0; i < args.length; i++) {
      const token = args[i]
      if (!endOfFlags && token === '--') {
        endOfFlags = true
        continue
      }
      if (!endOfFlags && token.startsWith('-') && token !== '-') {
        const eq = token.indexOf('=')
        const name = eq >= 0 ? token.slice(0, eq) : token
        const inline = eq >= 0 ? token.slice(eq + 1) : null

        if (name === '-h' || name === '--help') {
          result.help = true
          continue
        }
        if (name === '-V' || name === '--version') {
          result.version = true
          continue
        }
        if (name === '--replace') {
          result.replace = true
          continue
        }
        if (name === '--no-companion') {
          result.useCompanionTopology = false
          continue
        }

        if (LIST_FLAGS.has(name)) {
          /** @type {string[]} */
          const values = []
          if (inline) values.push(inline)
          while (i + 1 < args.length && (endOfFlags || !String(args[i + 1]).startsWith('-'))) {
            i += 1
            values.push(args[i])
          }
          if (!values.length) throw new Error(`${name} needs at least one path`)
          if (name === '-traj' || name === '--traj') {
            const group = values.map((p) => ({ path: p, stride: defaultStride, strideSet: false }))
            trajFlagFiles.push(...group)
            lastTrajGroup = group
          } else if (name === '-mol' || name === '--mol') {
            molFlags.push(...values)
            lastTrajGroup = null
          } else {
            trajMolFlags.push(...values)
            lastTrajGroup = null
          }
          continue
        }

        if (VALUE_FLAGS.has(name)) {
          let value = inline
          if (value == null) {
            if (i + 1 >= args.length) throw new Error(`${name} needs a value`)
            i += 1
            value = args[i]
          }
          if (name === '-top' || name === '--top') {
            topFlag = value
            lastTrajGroup = null
          } else if (name === '-coord' || name === '--coord') {
            coordFlags.push(value)
            lastTrajGroup = null
          } else if (name === '-stride' || name === '--stride') {
            const stride = parseIntFlag(value, name, { min: 1, max: 999 })
            if (lastTrajGroup) {
              for (const file of lastTrajGroup) {
                file.stride = stride
                file.strideSet = true
              }
              lastTrajGroup = null
            } else {
              defaultStride = stride
              strideAppliesToAll = true
            }
          } else if (name === '-first' || name === '--first') {
            first = parseIntFlag(value, name, { min: 0, max: 1_000_000_000 })
            lastTrajGroup = null
          } else if (name === '-last' || name === '--last') {
            last = parseIntFlag(value, name, { min: 0, max: 1_000_000_000 })
            lastTrajGroup = null
          } else if (name === '-models' || name === '--models') {
            if (value !== 'pick' && value !== 'all' && value !== 'first') {
              throw new Error('--models must be pick, all, or first')
            }
            result.models = value
            lastTrajGroup = null
          } else if (name === '-view' || name === '--view') {
            viewFlag = value
            lastTrajGroup = null
          } else if (name === '-animation' || name === '--animation') {
            animationFlag = value
            lastTrajGroup = null
          }
          continue
        }

        throw new Error(`Unknown option: ${token}`)
      }
      positionals.push(token)
    }

    if (result.help || result.version) return result

    if (first != null && last != null && last < first) {
      throw new Error('--last must be greater than or equal to --first')
    }

    const sceneTokens = []
    const structurePositionals = []
    for (const token of positionals) {
      if (isSceneJsonName(token)) sceneTokens.push({ token, expect: null })
      else structurePositionals.push(token)
    }
    const structureMolFlags = []
    for (const token of molFlags) {
      if (isSceneJsonName(token)) sceneTokens.push({ token, expect: null })
      else structureMolFlags.push(token)
    }
    molFlags.length = 0
    molFlags.push(...structureMolFlags)
    if (viewFlag) sceneTokens.push({ token: viewFlag, expect: 'gatewizard-viewpoint' })
    if (animationFlag) sceneTokens.push({ token: animationFlag, expect: 'gatewizard-animation' })
    if (sceneTokens.length > 1) {
      throw new Error('Load one saved view or animation at a time')
    }
    if (sceneTokens.length === 1) {
      const scene = readSceneFile(sceneTokens[0], cwd, exists, readJson, result.missing)
      if (scene.kind === 'view') result.view = scene.path
      else if (scene.kind === 'animation') result.animation = scene.path
    }

    const classified = classifyPositionals(structurePositionals, cwd, exists)
    if (classified.error) throw new Error(classified.error)

    if (coordFlags.length && !topFlag) {
      throw new Error('--coord needs --top')
    }

    /** @type {CliMolecule[]} */
    const molecules = []
    for (const mol of classified.molecules) {
      molecules.push(resolveMolecule(mol, cwd, exists, result.missing))
    }
    for (const token of molFlags) {
      const pdbId = isPdbIdToken(token) && !fileExists(token, cwd, exists)
      molecules.push(
        resolveMolecule({ path: token, topology: null, pdbId }, cwd, exists, result.missing)
      )
    }
    if (topFlag && coordFlags.length) {
      const topology = resolveNamedPath(topFlag, cwd, exists, result.missing)
      for (const coord of coordFlags) {
        molecules.push({
          path: resolveNamedPath(coord, cwd, exists, result.missing),
          topology,
          pdbId: false
        })
      }
    }

    /** @type {{ topology: string, files: CliTrajFile[] } | null} */
    let trajectory = null
    if (trajFlagFiles.length) {
      if (!topFlag && !classified.trajectory) {
        throw new Error(
          '--traj needs a topology. Pass --top, or a topology file before the trajectory.'
        )
      }
      const topologyToken = topFlag || classified.trajectory?.topology
      trajectory = {
        topology: String(topologyToken),
        files: trajFlagFiles.map((f) => ({ ...f }))
      }
    } else if (trajMolFlags.length) {
      const topologyToken = topFlag || trajMolFlags[0]
      trajectory = {
        topology: topologyToken,
        files: trajMolFlags.map((p) => ({ path: p, stride: defaultStride, strideSet: false }))
      }
    } else if (classified.trajectory) {
      trajectory = {
        topology: topFlag || classified.trajectory.topology,
        files: classified.trajectory.files.map((p) => ({
          path: p,
          stride: defaultStride,
          strideSet: false
        }))
      }
    } else if (topFlag && !coordFlags.length) {
      const rest = positionals.filter((p) => p !== topFlag)
      if (rest.length && rest.every((p) => isTrajectoryCapableName(p))) {
        trajectory = {
          topology: topFlag,
          files: rest.map((p) => ({ path: p, stride: defaultStride, strideSet: false }))
        }
        // Positionals already classified as molecules; those same files are the trajectory.
        for (const token of rest) {
          const idx = molecules.findIndex((m) => m.path === token || m.path.endsWith(token))
          if (idx >= 0) molecules.splice(idx, 1)
        }
      } else if (!molecules.length) {
        throw new Error('--top needs --coord or --traj')
      }
    }

    if (trajectory) {
      if (strideAppliesToAll) {
        for (const file of trajectory.files) {
          if (!file.strideSet) file.stride = defaultStride
        }
      }
      const topology = resolveNamedPath(trajectory.topology, cwd, exists, result.missing)
      const files = trajectory.files.map((f) => ({
        path: resolveNamedPath(f.path, cwd, exists, result.missing),
        stride: f.stride
      }))
      if (!files.length) throw new Error('Trajectory has no coordinate files')
      result.trajectory = { topology, files, first, last }
    } else if (first != null || last != null || strideAppliesToAll) {
      throw new Error('--stride, --first, and --last need a trajectory')
    }

    result.molecules = molecules
    return result
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err)
    return result
  }
}

/**
 * @param {string} token
 * @param {string} cwd
 * @param {(p: string) => boolean} exists
 * @param {string[]} missing
 */
function resolveNamedPath(token, cwd, exists, missing) {
  if (isPdbIdToken(token) && !fileExists(token, cwd, exists)) return token.trim().toUpperCase()
  const resolved = resolveCliPath(token, cwd, exists)
  if (!fileExists(token, cwd, exists)) missing.push(resolved || token)
  return resolved
}

/**
 * @param {CliMolecule} mol
 * @param {string} cwd
 * @param {(p: string) => boolean} exists
 * @param {string[]} missing
 * @returns {CliMolecule}
 */
function resolveMolecule(mol, cwd, exists, missing) {
  if (mol.pdbId) {
    return { path: mol.path.trim().toUpperCase(), topology: null, pdbId: true }
  }
  const resolved = resolveNamedPath(mol.path, cwd, exists, missing)
  const topology = mol.topology ? resolveNamedPath(mol.topology, cwd, exists, missing) : null
  return { path: resolved, topology, pdbId: false }
}

/**
 * @param {string} filePath
 */
function defaultExists(filePath) {
  try {
    return existsSync(filePath) && statSync(filePath).isFile()
  } catch {
    return false
  }
}

/**
 * @param {string} token
 */
function isSceneJsonName(token) {
  return suffixOf(token) === '.json'
}

/**
 * @param {string} filePath
 */
function defaultReadJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'))
}

/**
 * @param {{ token: string, expect: 'gatewizard-viewpoint' | 'gatewizard-animation' | null }} scene
 * @param {string} cwd
 * @param {(p: string) => boolean} exists
 * @param {(p: string) => unknown} readJson
 * @param {string[]} missing
 * @returns {{ path: string, kind: 'view' | 'animation' | null }}
 */
function readSceneFile(scene, cwd, exists, readJson, missing) {
  const resolved = resolveCliPath(scene.token, cwd, exists)
  if (!fileExists(scene.token, cwd, exists)) {
    missing.push(resolved || scene.token)
    if (scene.expect === 'gatewizard-animation') return { path: resolved, kind: 'animation' }
    return { path: resolved, kind: 'view' }
  }
  let data
  try {
    data = readJson(resolved)
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new Error(`Could not read ${scene.token} as a GateWizard view or animation: ${detail}`)
  }
  const format =
    data && typeof data === 'object' && 'format' in data
      ? /** @type {{ format?: unknown }} */ (data).format
      : null
  if (scene.expect && format !== scene.expect) {
    const wanted = scene.expect === 'gatewizard-animation' ? 'animation' : 'view'
    throw new Error(`${scene.token} is not a GateWizard ${wanted}`)
  }
  if (format === 'gatewizard-viewpoint') return { path: resolved, kind: 'view' }
  if (format === 'gatewizard-animation') return { path: resolved, kind: 'animation' }
  throw new Error(`${scene.token} is not a GateWizard view or animation`)
}

/**
 * True when the request asks the window to load something.
 * @param {CliRequest} request
 */
export function cliRequestHasLoad(request) {
  return Boolean(
    request?.molecules?.length || request?.trajectory || request?.view || request?.animation
  )
}
