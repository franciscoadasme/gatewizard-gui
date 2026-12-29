import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { parseCliArgs, userArgsFromArgv } from './cli-args.js'

const cwd = path.resolve('/data/project')

/** @param {string[]} names */
function existsSet(names) {
  const set = new Set(names.map((name) => path.resolve(cwd, name)))
  return (filePath) => set.has(path.resolve(filePath))
}

/**
 * @param {string[]} args
 * @param {string[]} files
 * @param {Record<string, unknown>} [scenes]
 */
function parse(args, files, scenes = {}) {
  const formats = new Map(
    Object.entries(scenes).map(([name, data]) => [path.resolve(cwd, name), data])
  )
  return parseCliArgs({
    args,
    cwd,
    exists: existsSet(files),
    readJson: (filePath) => {
      const data = formats.get(path.resolve(filePath))
      if (!data) throw new Error(`No scene fixture for ${filePath}`)
      return data
    },
    version: '1.0.16',
    commandName: 'gatewizard-gui-linux'
  })
}

test('userArgsFromArgv drops the dev app path and GPU flags', () => {
  assert.deepEqual(
    userArgsFromArgv(
      [
        'electron',
        'out/main/index.js',
        '--gatewizard-gpu-safe-mode=1',
        '--disable-gpu',
        'protein.pdb'
      ],
      { defaultApp: true }
    ),
    ['protein.pdb']
  )
})

test('one PDB resolves against the launch directory', () => {
  const req = parse(['protein.pdb'], ['protein.pdb'])
  assert.equal(req.error, null)
  assert.equal(req.molecules.length, 1)
  assert.equal(req.molecules[0].path, path.resolve(cwd, 'protein.pdb'))
  assert.equal(req.trajectory, null)
})

test('several structures stay independent molecules', () => {
  const req = parse(['a.pdb', 'b.cif'], ['a.pdb', 'b.cif'])
  assert.equal(req.error, null)
  assert.deepEqual(
    req.molecules.map((m) => path.basename(m.path)),
    ['a.pdb', 'b.cif']
  )
  assert.equal(req.trajectory, null)
})

test('topology plus DCD opens one trajectory', () => {
  const req = parse(['system.prmtop', 'run.dcd'], ['system.prmtop', 'run.dcd'])
  assert.equal(req.error, null)
  assert.equal(req.molecules.length, 0)
  assert.equal(path.basename(req.trajectory.topology), 'system.prmtop')
  assert.deepEqual(
    req.trajectory.files.map((f) => path.basename(f.path)),
    ['run.dcd']
  )
  assert.equal(req.trajectory.files[0].stride, 1)
})

test('PDB followed by DCD uses the PDB as topology', () => {
  const req = parse(['system.pdb', 'run.dcd'], ['system.pdb', 'run.dcd'])
  assert.equal(req.error, null)
  assert.equal(path.basename(req.trajectory.topology), 'system.pdb')
  assert.equal(path.basename(req.trajectory.files[0].path), 'run.dcd')
})

test('concatenated trajectories and a bare stride', () => {
  const req = parse(
    ['system.prmtop', 'run1.dcd', 'run2.dcd', '--stride', '5'],
    ['system.prmtop', 'run1.dcd', 'run2.dcd']
  )
  assert.equal(req.error, null)
  assert.deepEqual(
    req.trajectory.files.map((f) => f.stride),
    [5, 5]
  )
})

test('stride after one traj group stays on that group', () => {
  const req = parse(
    [
      '--top',
      'system.pdb',
      '--traj',
      'run1.dcd',
      '--stride',
      '5',
      '--traj',
      'run2.dcd',
      '--stride',
      '2'
    ],
    ['system.pdb', 'run1.dcd', 'run2.dcd']
  )
  assert.equal(req.error, null)
  assert.deepEqual(
    req.trajectory.files.map((f) => [path.basename(f.path), f.stride]),
    [
      ['run1.dcd', 5],
      ['run2.dcd', 2]
    ]
  )
})

test('--traj-mols uses the first coordinate file as topology', () => {
  const req = parse(['--traj-mols', 'pose1.pdb', 'pose2.pdb'], ['pose1.pdb', 'pose2.pdb'])
  assert.equal(req.error, null)
  assert.equal(path.basename(req.trajectory.topology), 'pose1.pdb')
  assert.deepEqual(
    req.trajectory.files.map((f) => path.basename(f.path)),
    ['pose1.pdb', 'pose2.pdb']
  )
})

test('a 4-character token that is not a file is a PDB ID', () => {
  const req = parse(['6rv2'], [])
  assert.equal(req.error, null)
  assert.equal(req.molecules[0].pdbId, true)
  assert.equal(req.molecules[0].path, '6RV2')
})

test('--help and --version do not require files', () => {
  const help = parse(['--help'], [])
  assert.equal(help.help, true)
  assert.match(help.helpText, /--traj/)
  const version = parse(['--version'], [])
  assert.equal(version.version, true)
  assert.match(version.versionText, /1\.0\.16/)
})

test('a trajectory with no topology is an error', () => {
  const req = parse(['run.dcd'], ['run.dcd'])
  assert.match(req.error, /needs a topology/)
})

test('an unknown flag is an error', () => {
  const req = parse(['--wat', 'protein.pdb'], ['protein.pdb'])
  assert.match(req.error, /Unknown option/)
})

test('missing files are recorded and the request still parses', () => {
  const req = parse(['gone.pdb'], [])
  assert.equal(req.error, null)
  assert.equal(req.missing.length, 1)
})

test('--models all and --replace are kept', () => {
  const req = parse(['--models', 'all', '--replace', 'nmr.pdb'], ['nmr.pdb'])
  assert.equal(req.models, 'all')
  assert.equal(req.replace, true)
})

test('--first and --last attach to the trajectory', () => {
  const req = parse(
    ['--top', 'system.pdb', '--traj', 'run.dcd', '--first', '10', '--last', '40'],
    ['system.pdb', 'run.dcd']
  )
  assert.equal(req.error, null)
  assert.equal(req.trajectory.first, 10)
  assert.equal(req.trajectory.last, 40)
})

test('a saved view JSON opens as a view', () => {
  const req = parse(['scene_view.json'], ['scene_view.json'], {
    'scene_view.json': { format: 'gatewizard-viewpoint' }
  })
  assert.equal(req.error, null)
  assert.equal(path.basename(req.view), 'scene_view.json')
  assert.equal(req.animation, null)
  assert.equal(req.molecules.length, 0)
})

test('a saved animation JSON opens as an animation', () => {
  const req = parse(['--animation', 'animation.json'], ['animation.json'], {
    'animation.json': { format: 'gatewizard-animation' }
  })
  assert.equal(req.error, null)
  assert.equal(path.basename(req.animation), 'animation.json')
  assert.equal(req.view, null)
})

test('--view rejects an animation file', () => {
  const req = parse(['--view', 'animation.json'], ['animation.json'], {
    'animation.json': { format: 'gatewizard-animation' }
  })
  assert.match(req.error, /not a GateWizard view/)
})

test('two scene files are an error', () => {
  const req = parse(['a_view.json', 'b_view.json'], ['a_view.json', 'b_view.json'], {
    'a_view.json': { format: 'gatewizard-viewpoint' },
    'b_view.json': { format: 'gatewizard-viewpoint' }
  })
  assert.match(req.error, /one saved view or animation/)
})

test('a JSON file that is not a view or animation is an error', () => {
  const req = parse(['notes.json'], ['notes.json'], {
    'notes.json': { format: 'other' }
  })
  assert.match(req.error, /not a GateWizard view or animation/)
})

test('a missing view is recorded', () => {
  const req = parse(['--view', 'gone_view.json'], [])
  assert.equal(req.error, null)
  assert.equal(req.missing.length, 1)
  assert.equal(path.basename(req.view), 'gone_view.json')
})

test('help mentions saved views and animations', () => {
  const help = parse(['--help'], [])
  assert.match(help.helpText, /--view/)
  assert.match(help.helpText, /--animation/)
})

test('a molecule can sit beside a trajectory', () => {
  const req = parse(
    ['ligand.pdb', '--top', 'system.prmtop', '--traj', 'run.dcd', '--stride', '10'],
    ['ligand.pdb', 'system.prmtop', 'run.dcd']
  )
  assert.equal(req.error, null)
  assert.equal(req.molecules.length, 1)
  assert.equal(path.basename(req.molecules[0].path), 'ligand.pdb')
  assert.equal(req.trajectory.files[0].stride, 10)
})
