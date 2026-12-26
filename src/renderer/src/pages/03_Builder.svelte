<script>
  import Button from '../components/ui/Button.svelte'
  import Checkbox from '../components/ui/Checkbox.svelte'
  import Divider from '../components/ui/Divider.svelte'
  import Spinner from '../components/ui/Spinner.svelte'
  import FollowLog from '../components/FollowLog.svelte'
  import OutputPathFields from '../components/OutputPathFields.svelte'
  import ResizableSidePanel from '../components/ResizableSidePanel.svelte'
  import SectionHelp from '../components/SectionHelp.svelte'
  import { builderStatus, logEvent } from '../lib/pageStatus.svelte.js'
  import {
    getAvailableLipids,
    getAvailableForceFields,
    validateBuilder,
    generatePreparation,
    runPreparation,
    cancelPreparation,
    detectLigands,
    parametrizeLigand,
    parametrizePeptideCaps,
    checkPeptideCapParametrization,
    getLigandImage,
    checkLigandParametrization,
    getJobStatus,
    getJobLog,
    scanJobs,
    getProteinHydrogenStatus,
    structureCheck
  } from '../lib/backendApi'
  import { builderBlockers, structureNoticeFromReport } from '../lib/builderChecks.js'
  import {
    defaultBuildFolderName,
    dirsEqual,
    nextBuildFolderName,
    outputFolderPath,
    parentDirPath,
    uniqueDirList
  } from '../lib/outputFolders.js'
  import { themeState } from '../lib/theme.svelte.js'
  import { themeBackgroundHex } from '../lib/viewerSettings.svelte.js'

  /** @param {string | undefined} status */
  function statusBadgeClass(status) {
    if (status === 'running') {
      return 'bg-yellow-100 text-yellow-900 dark:bg-yellow-800 dark:text-yellow-50'
    }
    if (status === 'completed') {
      return 'bg-green-100 text-green-900 dark:bg-green-800 dark:text-green-50'
    }
    if (status === 'failed') {
      return 'bg-red-100 text-red-900 dark:bg-red-800 dark:text-red-50'
    }
    return 'bg-neutral-200 text-neutral-800 dark:bg-neutral-700 dark:text-neutral-100'
  }

  /**
   * Amber 24 recommends GAFF with AM1-BCC and GAFF2 with ABCG2.
   * @param {string | undefined} atomType
   * @param {string | undefined} chargeMethod
   * @returns {string}
   */
  function ligandComboWarning(atomType, chargeMethod) {
    const ff = atomType === 'gaff' ? 'GAFF' : 'GAFF2'
    const charge = chargeMethod === 'bcc' ? 'AM1-BCC' : 'ABCG2'
    const mismatched =
      (atomType === 'gaff2' && chargeMethod === 'bcc') ||
      (atomType === 'gaff' && chargeMethod === 'abcg2')
    if (!mismatched) return ''
    return `${ff} with ${charge} is not a recommended Amber pairing. Use GAFF with AM1-BCC, or GAFF2 with ABCG2.`
  }

  /** @type {{ workingDir?: string }} */
  let { workingDir = '' } = $props()

  const paneBackgroundStyle = $derived(
    `background-color: ${themeBackgroundHex(themeState.current)}`
  )

  let workingFile = $state('')
  let outputFolderName = $state('')
  /** Parent directory for builder output; defaults to the top-bar working directory. */
  let outputParentDir = $state('')
  /** Include a protein PDB (default). Off = bilayer-only / free-molecule build. */
  let includeProtein = $state(true)

  function resolveOutputFolderName() {
    if (outputFolderName.trim()) return outputFolderName.trim()
    return includeProtein ? defaultBuildFolderName(workingFile) : '02_build_bilayer'
  }

  function syncOutputFolderName() {
    const resolved = resolveOutputFolderName()
    if (resolved && resolved !== outputFolderName.trim()) {
      outputFolderName = resolved
    }
    return resolved
  }

  const resolvedOutputParent = $derived((outputParentDir.trim() || workingDir).trim())
  const outputDir = $derived(outputFolderPath(resolvedOutputParent, resolveOutputFolderName()))
  const suggestedOutputFolderName = $derived(
    includeProtein && workingFile
      ? defaultBuildFolderName(workingFile)
      : '02_build_bilayer'
  )
  /** Folder name the user chose to regenerate. Cleared when the name changes. */
  let reuseFolderName = $state('')

  const LIPID_NAME_PREVIEW = 28
  /** Catalog notes from `packmol-memgen --available_lipids_all`. */
  const LIPID_EXT_NOTE = 'Parameters from PACKMOL-Memgen Lipid_ext'
  const LIPID21_ONLY_NOTE = 'Only available with Lipid21'
  const LIPID_SOURCE_AMBER = 'Amber lipid force field parameters'
  const LIPID_SOURCE_AMBER_LIPID21 = 'Amber lipid21 parameters only'
  const LIPID_SOURCE_MEMGEN =
    'PACKMOL-Memgen Lipid_ext parameters (no Amber parameters available, but the simulation will still run; verify their validity in the literature)'
  const LIPID_AMBER_COLUMN_HELP =
    '✓ Parameters ship with the Amber lipid force field (lipid21 / lipid17). ' +
    'Blank: no Amber parameters are available, but the simulation will still run using PACKMOL-Memgen Lipid_ext parameters. Verify their validity in the literature before relying on them.'

  /** @type {Record<string, { name: string, fullName: string, label: string }>} */
  let lipidByName = $state({})
  /** Width of the residue-name column, in `ch`, from the longest name in this catalog. */
  let lipidNameCh = $state(8)

  const lipidsPromise = getAvailableLipids().then((data) => {
    const choices = data.lipids.map((lipid, index) => ({
      ...lipidChoice(lipid),
      number: index + 1
    }))
    lipidByName = Object.fromEntries(choices.map((choice) => [choice.name, choice]))
    lipidNameCh = choices.reduce((max, choice) => Math.max(max, choice.name.length), 4)
    return choices
  })

  /**
   * Residue name plus a short chemical name. The closed field stays inside the sidebar.
   * The open list also shows the charge.
   * @param {string | { name: string, full_name?: string, charge?: number, note?: string }} lipid
   */
  function lipidChoice(lipid) {
    if (typeof lipid === 'string') {
      return {
        name: lipid,
        fullName: '',
        charge: null,
        note: '',
        lipidExt: false,
        amber: false,
        source: '',
        label: lipid
      }
    }
    const name = lipid.name
    const fullName = lipid.full_name ? String(lipid.full_name) : ''
    const note = lipid.note ? String(lipid.note) : ''
    const lipidExt = note === LIPID_EXT_NOTE
    const amber = !lipidExt
    const source = lipidExt
      ? LIPID_SOURCE_MEMGEN
      : note === LIPID21_ONLY_NOTE
        ? LIPID_SOURCE_AMBER_LIPID21
        : LIPID_SOURCE_AMBER
    const charge = Number.isFinite(lipid.charge) ? lipid.charge : null
    const preview =
      fullName.length > LIPID_NAME_PREVIEW
        ? `${fullName.slice(0, LIPID_NAME_PREVIEW).trimEnd()}…`
        : fullName
    const label = [preview ? `${name} — ${preview}` : name, lipidExt ? 'PACKMOL-Memgen' : '']
      .filter(Boolean)
      .join(' · ')
    return { name, fullName, charge, note, lipidExt, amber, source, label }
  }

  /**
   * @param {{ name: string, fullName: string, source?: string, charge?: number | null }} choice
   * @param {string} query
   */
  function lipidMatchesQuery(choice, query) {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
      choice.name.toLowerCase().includes(q) ||
      choice.fullName.toLowerCase().includes(q) ||
      (choice.source || '').toLowerCase().includes(q) ||
      (choice.charge !== null && String(choice.charge).includes(q))
    )
  }

  /** When true, the lipid list shows only lipids with Amber parameters. */
  let amberLipidsOnly = $state(false)
  /** @type {string | null} */
  let openLipidMenu = $state(null)
  let lipidMenuQuery = $state('')
  /** True until the open menu has painted a spinner and can mount its rows. */
  let lipidListReady = $state(false)
  let lipidMenuScroll = $state(0)
  /** @type {HTMLDivElement | null} */
  let lipidListEl = $state(null)
  /** @type {{ top: number, left: number, width: number } | null} */
  let lipidMenuAnchor = $state(null)
  const LIPID_ROW = 28
  const LIPID_VIEW = 208
  const LIPID_OVERSCAN = 8

  /** @param {HTMLElement} node */
  function focusOnMount(node) {
    node.focus()
  }

  /**
   * @param {string} menuId
   * @param {MouseEvent} event
   */
  function toggleLipidMenu(menuId, event) {
    if (openLipidMenu === menuId) {
      closeLipidMenu()
      return
    }
    const target = event.currentTarget
    if (!(target instanceof HTMLElement)) return
    const rect = target.getBoundingClientRect()
    const width = Math.max(rect.width, 320)
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const menuHeight = 280
    const spaceBelow = window.innerHeight - rect.bottom
    const top =
      spaceBelow < menuHeight && rect.top > menuHeight ? rect.top - menuHeight - 2 : rect.bottom + 2
    lipidMenuAnchor = { top, left, width }
    lipidMenuQuery = ''
    lipidMenuScroll = 0
    lipidListReady = false
    openLipidMenu = menuId
    const opened = menuId
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (openLipidMenu === opened) lipidListReady = true
      })
    })
  }

  function closeLipidMenu() {
    openLipidMenu = null
    lipidMenuQuery = ''
    lipidMenuAnchor = null
    lipidListReady = false
    lipidMenuScroll = 0
    lipidListEl = null
  }

  /**
   * @param {{ lipid: string, ratio: number }} entry
   * @param {string} name
   */
  function chooseLipid(entry, name) {
    entry.lipid = name
    closeLipidMenu()
  }

  $effect(() => {
    if (!openLipidMenu) return
    /** @param {PointerEvent} event */
    function onPointerDown(event) {
      const target = event.target
      if (target instanceof Element && target.closest('[data-lipid-menu]')) return
      closeLipidMenu()
    }
    /** @param {KeyboardEvent} event */
    function onKey(event) {
      if (event.key === 'Escape') closeLipidMenu()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  })
  const ffPromise = getAvailableForceFields()

  let waterModel = $state('opc')
  let mdEngine = $state('namd')
  let proteinFf = $state('ff19SB')
  let lipidFf = $state('lipid21')

  let preoriented = $state(true)
  let parametrize = $state(true)
  /** Skip packmol-memgen re-protonation; keep PropKa residue names (default on). */
  let notProtonate = $state(true)
  /** Strip protein H before packmol-memgen (keeps ligand / hetero H). Default off. */
  let removeProteinH = $state(false)
  let proteinHCount = $state(0)
  let nloop = $state(20)
  let nloopAll = $state(100)
  let tolerance = $state(2.0)
  let advancedOpen = $state(false)
  let addSalt = $state(true)
  let saltConcentration = $state(0.15)
  let cation = $state('K+')
  let anion = $state('Cl-')
  let dist = $state(12)
  let distWat = $state(26)
  let boxSizingMode = $state('water_layer')
  let boxDimX = $state(100)
  let boxDimY = $state(100)
  let boxDimZ = $state(100)
  /** packmol-memgen --distxy_fix; required when there is no protein. */
  let distxyFix = $state(100)
  /** Keep free molecules this far from the protein (Å). Empty = omit the flag. */
  let soluteProtDist = $state('')

  /**
   * @typedef {{
   *   pdb: string,
   *   name: string,
   *   concentration: string,
   *   inMembrane: boolean,
   *   charge: number,
   *   multiplicity: number,
   *   status: string,
   *   frcmod: string,
   *   lib: string,
   *   mol2: string
   * }} SoluteRow
   */
  /** @type {SoluteRow[]} */
  let solutes = $state([])

  /**
   * @typedef {{
   *   name: string,
   *   charge: number,
   *   multiplicity: number,
   *   status: string,
   *   frcmod: string,
   *   lib: string,
   *   mol2: string,
   *   pdb_lines: string[],
   *   imageView: 'initial' | 'final',
   *   initialImageBase64: string,
   *   finalImageBase64: string,
   *   imageLoading: boolean
   * }} LigandRow
   */
  /** @type {LigandRow[]} */
  let ligands = $state([])
  let peptideAmberWarning = $state('')
  /**
   * @typedef {{
   *   name: string,
   *   role: string,
   *   status: string,
   *   frcmod: string,
   *   lib: string,
   *   charge: number
   * }} PeptideCapRow
   */
  /** @type {PeptideCapRow[]} */
  let peptideCaps = $state([])
  let parametrizingCaps = $state(false)
  let detectingLigands = $state(false)

  // ── Jobs ──
  /**
   * @typedef {{ jobDir: string, name: string, status: string, currentStep: number, steps: string[], stepsCompleted: string[], error: string|null, startTime: string, endTime: string|null, elapsed: string, logLines: string[], showLog: boolean, stopping?: boolean, starting?: boolean }} Job
   */
  /** @type {Job[]} */
  let jobs = $state([])
  const BUILD_JOB_STATUSES = new Set([
    'not_started',
    'running',
    'completed',
    'error',
    'cancelled'
  ])
  const takenBuildJob = $derived(
    jobs.find(
      (job) => dirsEqual(job.jobDir, outputDir) && BUILD_JOB_STATUSES.has(job.status)
    )
  )
  const reuseAllowed = $derived(
    reuseFolderName !== '' && reuseFolderName === resolveOutputFolderName()
  )
  const folderBlocksGenerate = $derived(Boolean(takenBuildJob) && !reuseAllowed)
  const siblingFolderNames = $derived(
    jobs
      .filter((job) => dirsEqual(parentDirPath(job.jobDir), resolvedOutputParent))
      .map((job) => job.name)
  )
  const nextFolderName = $derived(
    nextBuildFolderName(resolveOutputFolderName(), siblingFolderNames)
  )

  function onReuseFolder() {
    reuseFolderName = resolveOutputFolderName()
  }

  function onUseNextFolder() {
    outputFolderName = nextFolderName
    reuseFolderName = ''
  }
  let launching = $state(false)
  let generatingInputFiles = $state(false)
  let validating = $state(false)
  /** @type {{ valid: boolean, warning: boolean, message: string } | null} */
  let validationResult = $state(null)
  /** @type {{ level: 'error' | 'warning', message: string } | null} */
  let ffCheck = $state(null)
  let structureNotice = $state('')
  let startBlockMessage = $state('')

  /** Ref to the poll interval so we can clear it */
  let pollIntervalId = $state(null)

  /** Newest not_started job (sidebar Build system target). */
  const pendingJob = $derived(jobs.find((j) => j.status === 'not_started'))
  const pendingJobCount = $derived(jobs.filter((j) => j.status === 'not_started').length)
  const hasGeneratedInputFiles = $derived(
    jobs.some((j) =>
      ['not_started', 'running', 'completed', 'error', 'cancelled'].includes(j.status)
    )
  )
  const canStartPreparation = $derived(
    resolvedOutputParent !== '' &&
      pendingJob !== undefined &&
      !pendingJob.starting &&
      !generatingInputFiles
  )

  // ── Sync to shared status bar store ──
  $effect(() => {
    builderStatus.jobCount = jobs.length
    builderStatus.runningCount = jobs.filter((j) => j.status === 'running').length
    builderStatus.completedCount = jobs.filter((j) => j.status === 'completed').length
    builderStatus.errorCount = jobs.filter(
      (j) => j.status === 'error' || j.status === 'cancelled'
    ).length
    builderStatus.generatingInput = generatingInputFiles
    const latest = jobs[0]
    builderStatus.latestName = latest?.name ?? ''
    builderStatus.latestStatus = latest?.status ?? ''
    builderStatus.latestElapsed = latest?.elapsed ?? ''
  })

  // When workingDir changes from App, scan for existing preparation jobs
  $effect(() => {
    if (workingDir && includeProtein && workingFile && !outputFolderName.trim()) {
      outputFolderName = defaultBuildFolderName(workingFile)
    }
  })

  $effect(() => {
    const roots = uniqueDirList(workingDir, outputParentDir)
    if (roots.length === 0) return
    Promise.all(roots.map((dir) => scanJobs(dir)))
      .then((results) => {
        const existing = new Set(jobs.map((j) => j.jobDir))
        /** @type {typeof jobs} */
        const newJobs = []
        for (const { jobs: found } of results) {
          for (const j of found) {
            if (existing.has(j.job_dir)) continue
            existing.add(j.job_dir)
            newJobs.push({
              jobDir: j.job_dir,
              name: j.name,
              status: j.status || 'unknown',
              currentStep: j.current_step || 0,
              steps:
                j.steps?.length > 0
                  ? j.steps
                  : j.steps_completed?.length > 0
                    ? j.steps_completed
                    : ['Packmol'],
              stepsCompleted: j.steps_completed || [],
              error: j.error || null,
              startTime: j.start_time || '',
              endTime: j.end_time || null,
              elapsed: formatElapsed(j.start_time, j.end_time),
              logLines: [],
              showLog: false
            })
          }
        }
        if (newJobs.length > 0) {
          jobs = [...newJobs, ...jobs].sort(
            (a, b) => new Date(b.startTime || 0) - new Date(a.startTime || 0)
          )
          if (newJobs.some((j) => j.status === 'running')) startPolling()
        }
      })
      .catch(() => {})
  })

  function startPolling() {
    if (pollIntervalId) return
    pollIntervalId = setInterval(pollAllJobs, 4000)
  }

  function stopPollingIfDone() {
    if (jobs.every((j) => j.status !== 'running')) {
      if (pollIntervalId) {
        clearInterval(pollIntervalId)
        pollIntervalId = null
      }
    }
  }

  /** Format elapsed seconds to human string */
  function formatElapsed(startIso, endIso) {
    if (!startIso) return ''
    const start = new Date(startIso).getTime()
    const end = endIso ? new Date(endIso).getTime() : Date.now()
    const s = Math.max(0, Math.round((end - start) / 1000))
    const m = Math.floor(s / 60)
    const h = Math.floor(m / 60)
    if (h > 0) return `${h}h ${m % 60}m ${s % 60}s`
    if (m > 0) return `${m}m ${s % 60}s`
    return `${s}s`
  }

  async function pollAllJobs() {
    for (let i = 0; i < jobs.length; i++) {
      if (jobs[i].status !== 'running') continue
      try {
        const st = await getJobStatus(jobs[i].jobDir)
        const prevStatus = jobs[i].status
        jobs[i] = {
          ...jobs[i],
          status: st.status || 'running',
          currentStep: st.current_step ?? jobs[i].currentStep,
          stepsCompleted: st.steps_completed || [],
          error: st.error || null,
          startTime: st.start_time || jobs[i].startTime,
          endTime: st.end_time || null,
          elapsed: formatElapsed(st.start_time || jobs[i].startTime, st.end_time || null)
        }
        // Log terminal transitions from running
        const newStatus = st.status || 'running'
        if (prevStatus === 'running' && newStatus !== 'running') {
          if (newStatus === 'completed') {
            logEvent(
              'info',
              'build',
              `Job completed: ${jobs[i].name}`,
              `Elapsed: ${jobs[i].elapsed}`
            )
          } else {
            logEvent('info', 'build', `Job ${newStatus}: ${jobs[i].name}`, st.error || '')
          }
        }
        // Also refresh log if visible
        if (jobs[i].showLog) {
          await refreshJobLog(i)
        }
      } catch {
        // Backend unreachable — skip this cycle
      }
    }
    // Update elapsed for running jobs (even between polls)
    for (let i = 0; i < jobs.length; i++) {
      if (jobs[i].status === 'running') {
        jobs[i] = {
          ...jobs[i],
          elapsed: formatElapsed(jobs[i].startTime, null)
        }
      }
    }
    stopPollingIfDone()
  }

  async function refreshJobLog(/** @type {number} */ index) {
    try {
      const { lines } = await getJobLog(jobs[index].jobDir)
      jobs[index] = { ...jobs[index], logLines: lines }
    } catch {
      // ignore
    }
  }

  async function toggleJobLog(/** @type {number} */ index) {
    const show = !jobs[index].showLog
    jobs[index] = { ...jobs[index], showLog: show }
    if (show) await refreshJobLog(index)
  }

  /** Resolve Builder output folder for ligand_params/; sync the left-panel name if needed. */
  function requireBuilderOutputDir() {
    if (!resolvedOutputParent) {
      throw new Error(
        'Set a Working Directory in the top bar, or browse an output path, before parametrizing ligands.'
      )
    }
    const folder = syncOutputFolderName()
    const dir = outputFolderPath(resolvedOutputParent, folder)
    if (!dir) {
      throw new Error('Could not resolve the Builder output folder for ligand parametrization.')
    }
    return dir
  }

  /**
   * Load/cached 2D image for the active view (initial = PDB lines, final = mol2).
   * @param {number} index
   * @param {'initial' | 'final'} [view]
   */
  async function loadLigandImage(index, view) {
    const lig = ligands[index]
    if (!lig) return
    const targetView = view ?? lig.imageView ?? (lig.mol2 ? 'final' : 'initial')
    if (targetView === 'final' && !lig.mol2) return
    if (targetView === 'initial' && !(lig.pdb_lines?.length > 0)) return

    const cached =
      targetView === 'final' ? lig.finalImageBase64 : lig.initialImageBase64
    if (cached) {
      if (lig.imageView !== targetView) {
        ligands[index] = { ...ligands[index], imageView: targetView }
      }
      return
    }

    ligands[index] = { ...ligands[index], imageView: targetView, imageLoading: true }
    try {
      /** @type {{ pdbLines?: string[], mol2Path?: string }} */
      const opts =
        targetView === 'final' ? { mol2Path: lig.mol2 } : { pdbLines: lig.pdb_lines }
      const theme = themeState.current
      const { image } = await getLigandImage({ ...opts, theme })
      if (theme !== themeState.current) {
        ligands[index] = { ...ligands[index], imageLoading: false }
        return
      }
      const next = { ...ligands[index], imageView: targetView, imageLoading: false }
      if (targetView === 'final') next.finalImageBase64 = image
      else next.initialImageBase64 = image
      ligands[index] = next
    } catch (error) {
      ligands[index] = { ...ligands[index], imageLoading: false }
      console.error(`Ligand 2D image (${targetView}) failed for ${lig.name}:`, error)
    }
  }

  /**
   * @param {number} index
   * @param {'initial' | 'final'} view
   */
  async function setLigandImageView(index, view) {
    const lig = ligands[index]
    if (!lig || lig.imageView === view) return
    if (view === 'final' && !lig.mol2) return
    await loadLigandImage(index, view)
  }

  // Redraw cached ligand pictures when the session theme changes.
  let ligandImagesTheme = ''
  $effect(() => {
    const theme = themeState.current
    if (ligandImagesTheme === theme) return
    const hadTheme = ligandImagesTheme !== ''
    ligandImagesTheme = theme
    if (!hadTheme) return
    ligands = ligands.map((lig) => ({
      ...lig,
      initialImageBase64: '',
      finalImageBase64: ''
    }))
    ligands.forEach((lig, i) => {
      if (lig.pdb_lines?.length > 0 || lig.mol2) void loadLigandImage(i, lig.imageView)
    })
  })

  /**
   * Scan polymer caps (FVA/FOR/ETA) for the current PDB and restore cached libs.
   * Called automatically on PDB select so users who skip ligand Detect still see caps.
   * @param {string} filePath
   */
  async function scanPeptideCapsForPdb(filePath) {
    if (!filePath) {
      peptideCaps = []
      peptideAmberWarning = ''
      return
    }
    try {
      const data = await detectLigands(filePath)
      const warn = Array.isArray(data.peptide_amber_warnings)
        ? data.peptide_amber_warnings
        : []
      const caps = Array.isArray(data.peptide_caps) ? data.peptide_caps : []
      peptideCaps = caps.map((c) => ({
        name: c.name,
        role: c.role || 'unknown',
        status: 'not_parametrized',
        frcmod: '',
        lib: '',
        charge: 0
      }))
      peptideAmberWarning = warn.length
        ? `Peptide caps ${warn.join(', ')} stay in the polymer (not free ligands). Parametrize them below before Build so tleap/packmol can load GAFF libs.`
        : ''

      if (peptideCaps.length === 0) return

      let outputDirForCache = ''
      try {
        if (resolvedOutputParent) outputDirForCache = requireBuilderOutputDir()
      } catch {
        // fall back to PDB directory on backend
      }
      const { parametrized } = await checkPeptideCapParametrization(
        filePath,
        peptideCaps.map((c) => c.name),
        outputDirForCache || null
      )
      for (let i = 0; i < peptideCaps.length; i++) {
        const cached = parametrized[peptideCaps[i].name]
        if (cached) {
          peptideCaps[i] = {
            ...peptideCaps[i],
            status: 'completed',
            frcmod: cached.frcmod,
            lib: cached.lib,
            charge: cached.charge || 0
          }
        }
      }
      peptideCaps = [...peptideCaps]
    } catch (error) {
      console.error('Peptide-cap scan error:', error)
      peptideCaps = []
      peptideAmberWarning = ''
    }
  }

  async function onDetectLigands() {
    if (!workingFile) return
    try {
      detectingLigands = true
      const data = await detectLigands(workingFile)
      ligands = data.ligands.map((l) => ({
        name: l.name,
        charge: 0,
        multiplicity: 1,
        atomType: 'gaff2',
        chargeMethod: 'abcg2',
        useTimeout: false,
        timeoutMinutes: 60,
        status: 'not_parametrized',
        frcmod: '',
        lib: '',
        mol2: '',
        pdb_lines: l.pdb_lines || [],
        imageView: /** @type {'initial' | 'final'} */ ('initial'),
        initialImageBase64: '',
        finalImageBase64: '',
        imageLoading: false
      }))

      await scanPeptideCapsForPdb(workingFile)

      const names = ligands.map((l) => l.name)
      logEvent(
        'detail',
        'build',
        `Detected ligands`,
        `${ligands.length} ligand(s): ${names.join(', ') || '—'}; ` +
          `${peptideCaps.length} peptide cap(s): ${peptideCaps.map((c) => c.name).join(', ') || '—'}`
      )
      if (names.length > 0) {
        let outputDirForCache = ''
        try {
          if (resolvedOutputParent) outputDirForCache = requireBuilderOutputDir()
        } catch {
          // Cache check can still fall back to the PDB directory on the backend
        }
        const { parametrized } = await checkLigandParametrization(
          workingFile,
          names,
          outputDirForCache || null
        )
        for (let i = 0; i < ligands.length; i++) {
          const cached = parametrized[ligands[i].name]
          if (cached) {
            ligands[i] = {
              ...ligands[i],
              status: 'completed',
              frcmod: cached.frcmod,
              lib: cached.lib,
              mol2: cached.mol2 || '',
              imageView: cached.mol2 ? 'final' : 'initial'
            }
          }
        }
      }

      await Promise.all(ligands.map((lig, i) => loadLigandImage(i, lig.imageView)))
    } catch (error) {
      console.error('Ligand detection error:', error)
    } finally {
      detectingLigands = false
    }
  }

  async function onParametrizePeptideCaps() {
    if (!workingFile || peptideCaps.length === 0) return
    try {
      const builderOut = requireBuilderOutputDir()
      parametrizingCaps = true
      peptideCaps = peptideCaps.map((c) => ({ ...c, status: 'running' }))
      const charges = Object.fromEntries(peptideCaps.map((c) => [c.name, c.charge || 0]))
      const result = await parametrizePeptideCaps(workingFile, builderOut, charges)
      const caps = result.caps || {}
      peptideCaps = peptideCaps.map((c) => {
        const done = caps[c.name]
        if (!done) return { ...c, status: 'failed' }
        return {
          ...c,
          status: 'completed',
          frcmod: done.frcmod || '',
          lib: done.lib || '',
          charge: done.charge ?? c.charge
        }
      })
      logEvent(
        'detail',
        'build',
        `Parametrized peptide caps: ${Object.keys(caps).join(', ')}`,
        `Output: ${builderOut}/peptide_cap_params/`
      )
    } catch (error) {
      peptideCaps = peptideCaps.map((c) =>
        c.status === 'running' ? { ...c, status: 'failed' } : c
      )
      alert(error instanceof Error ? error.message : String(error))
    } finally {
      parametrizingCaps = false
    }
  }

  /** @param {{ useTimeout?: boolean, timeoutMinutes?: number }} entry */
  function ligandTimeoutSeconds(entry) {
    if (!entry?.useTimeout) return null
    const minutes = Number(entry.timeoutMinutes)
    if (!Number.isFinite(minutes) || minutes < 1) return null
    return Math.round(minutes * 60)
  }

  async function onParametrizeLigand(/** @type {number} */ index) {
    const lig = ligands[index]
    const timeoutSeconds = ligandTimeoutSeconds(lig)
    if (lig.useTimeout && timeoutSeconds == null) {
      alert('Set the antechamber timeout to at least 1 minute, or leave Timeout unchecked.')
      return
    }
    try {
      const builderOut = requireBuilderOutputDir()
      ligands[index] = { ...lig, status: 'running' }
      const result = await parametrizeLigand(
        workingFile,
        lig.name,
        lig.charge,
        lig.multiplicity,
        builderOut,
        false,
        lig.chargeMethod || 'abcg2',
        lig.atomType || 'gaff2',
        timeoutSeconds
      )
      ligands[index] = {
        ...lig,
        status: 'completed',
        frcmod: result.frcmod || '',
        lib: result.lib || '',
        mol2: result.mol2 || '',
        imageView: 'final',
        finalImageBase64: '', // force reload from new mol2
        imageLoading: false
      }
      logEvent(
        'detail',
        'build',
        `Parametrized ligand: ${lig.name}`,
        `Output: ${builderOut}/ligand_params/${lig.name}`
      )
      await loadLigandImage(index, 'final')
    } catch (error) {
      ligands[index] = { ...lig, status: 'failed' }
      console.error(`Parametrization of ${lig.name} failed:`, error)
      alert(error instanceof Error ? error.message : String(error))
    }
  }

  async function onBrowseFrcmod(/** @type {number} */ index) {
    const result = await window.api.openLigandFileDialog(
      'Select frcmod file',
      ['frcmod'],
      workingDir || undefined
    )
    if (!result.canceled) {
      ligands[index] = { ...ligands[index], frcmod: result.filePath }
    }
  }

  async function onBrowseLib(/** @type {number} */ index) {
    const result = await window.api.openLigandFileDialog(
      'Select lib file',
      ['lib'],
      workingDir || undefined
    )
    if (!result.canceled) {
      ligands[index] = { ...ligands[index], lib: result.filePath }
    }
  }

  function removeLigand(/** @type {number} */ index) {
    ligands = ligands.filter((_, i) => i !== index)
  }

  function addManualLigand() {
    ligands = [
      ...ligands,
      {
        name: '',
        charge: 0,
        multiplicity: 1,
        atomType: 'gaff2',
        chargeMethod: 'abcg2',
        useTimeout: false,
        timeoutMinutes: 60,
        status: 'manual',
        frcmod: '',
        lib: '',
        mol2: '',
        pdb_lines: [],
        imageView: 'initial',
        initialImageBase64: '',
        finalImageBase64: '',
        imageLoading: false
      }
    ]
  }

  function emptySolute() {
    return {
      pdb: '',
      name: '',
      concentration: '4',
      inMembrane: false,
      charge: 0,
      multiplicity: 1,
      atomType: 'gaff2',
      chargeMethod: 'abcg2',
      useTimeout: false,
      timeoutMinutes: 60,
      status: 'idle',
      frcmod: '',
      lib: '',
      mol2: ''
    }
  }

  function addSolute() {
    solutes = [...solutes, emptySolute()]
  }

  function removeSolute(/** @type {number} */ index) {
    solutes = solutes.filter((_, i) => i !== index)
  }

  async function onBrowseSolute(/** @type {number} */ index) {
    const result = await window.api.openPdbDialog(workingDir || undefined)
    if (result.canceled) return
    const next = { ...solutes[index], pdb: result.filePath }
    if (!next.name) {
      const stem = result.filePath.split(/[/\\]/).pop()?.replace(/\.pdb$/i, '') || ''
      next.name = stem.slice(0, 3).toUpperCase()
    }
    solutes[index] = next
    solutes = [...solutes]
  }

  async function onParametrizeSolute(/** @type {number} */ index) {
    const solute = solutes[index]
    if (!solute?.pdb) {
      alert('Select a molecule PDB first.')
      return
    }
    if (!solute.name.trim()) {
      alert('Set a residue name (must match the PDB residue name).')
      return
    }
    const timeoutSeconds = ligandTimeoutSeconds(solute)
    if (solute.useTimeout && timeoutSeconds == null) {
      alert('Set the antechamber timeout to at least 1 minute, or leave Timeout unchecked.')
      return
    }
    try {
      const builderOut = requireBuilderOutputDir()
      solutes[index] = { ...solute, status: 'running' }
      solutes = [...solutes]
      const result = await parametrizeLigand(
        solute.pdb,
        solute.name.trim(),
        solute.charge,
        solute.multiplicity,
        builderOut,
        true,
        solute.chargeMethod || 'abcg2',
        solute.atomType || 'gaff2',
        timeoutSeconds
      )
      solutes[index] = {
        ...solute,
        status: 'completed',
        frcmod: result.frcmod || '',
        lib: result.lib || '',
        mol2: result.mol2 || ''
      }
      solutes = [...solutes]
      logEvent(
        'detail',
        'build',
        `Parametrized free molecule: ${solute.name}`,
        `Output: ${builderOut}/ligand_params/${solute.name}`
      )
    } catch (error) {
      solutes[index] = { ...solute, status: 'failed' }
      solutes = [...solutes]
      alert(error instanceof Error ? error.message : String(error))
    }
  }

  function buildParams() {
    syncOutputFolderName()
    const upperLipids = upperLeaflet.map((e) => e.lipid)
    const lowerLipids = lowerLeaflet.map((e) => e.lipid)
    const upperRatios = upperLeaflet.map((e) => e.ratio).join(':')
    const lowerRatios = lowerLeaflet.map((e) => e.ratio).join(':')
    const lipidRatios = `${upperRatios}//${lowerRatios}`
    const soluteRows = solutes.filter((s) => s.pdb)
    const ligandFromProtein = includeProtein
      ? ligands
          .filter((l) => l.frcmod && l.lib && l.name)
          .map((l) => ({
            name: l.name,
            frcmod: l.frcmod,
            lib: l.lib,
            atomType: l.atomType || 'gaff2'
          }))
      : []
    const ligandFromSolutes = soluteRows
      .filter((s) => s.frcmod && s.lib && s.name)
      .map((s) => ({
        name: s.name,
        frcmod: s.frcmod,
        lib: s.lib,
        atomType: s.atomType || 'gaff2'
      }))
    const peptideCapParams = peptideCaps
      .filter((c) => c.frcmod && c.lib && c.name)
      .map((c) => ({
        name: c.name,
        frcmod: c.frcmod,
        lib: c.lib,
        charge: c.charge || 0
      }))
    const protDist = parseFloat(String(soluteProtDist))
    return {
      path: includeProtein ? workingFile : '',
      upperLipids,
      lowerLipids,
      lipidRatios,
      waterModel,
      mdEngine: ['opc', 'tip4pd', 'tip4pew'].includes(String(waterModel).toLowerCase())
        ? mdEngine || null
        : null,
      proteinFf,
      lipidFf,
      preoriented: includeProtein ? preoriented : true,
      parametrize,
      notProtonate,
      removeProteinH: includeProtein ? removeProteinH : false,
      nloop: parseInt(String(nloop), 10),
      nloopAll: parseInt(String(nloopAll), 10),
      tolerance: parseFloat(String(tolerance)),
      addSalt,
      saltConcentration: addSalt ? parseFloat(saltConcentration) : 0,
      cation,
      anion,
      dist: parseFloat(dist),
      distWat: parseFloat(distWat),
      distxyFix: includeProtein
        ? null
        : boxSizingMode === 'explicit'
          ? parseFloat(boxDimX)
          : parseFloat(distxyFix),
      dims:
        boxSizingMode === 'explicit'
          ? [parseFloat(boxDimX), parseFloat(boxDimY), parseFloat(boxDimZ)]
          : null,
      outputFolderName: outputFolderName.trim() || null,
      workingDir: resolvedOutputParent || null,
      ligandParams: [...ligandFromProtein, ...ligandFromSolutes],
      peptideCapParams,
      solutes: soluteRows.map((s) => ({
        pdb: s.pdb,
        name: s.name,
        concentration: String(s.concentration || '1'),
        inMembrane: Boolean(s.inMembrane)
      })),
      soluteInmem: soluteRows.some((s) => s.inMembrane),
      soluteProtDist:
        includeProtein && Number.isFinite(protDist) && protDist > 0 ? protDist : null
    }
  }

  async function onValidate() {
    if (includeProtein && !workingFile) {
      validationResult = {
        valid: false,
        warning: false,
        message: 'Please select a working PDB file first.'
      }
      return
    }
    if (!includeProtein && boxSizingMode === 'water_layer') {
      const xy = parseFloat(String(distxyFix))
      if (!Number.isFinite(xy) || xy <= 0) {
        validationResult = {
          valid: false,
          warning: false,
          message: 'Set a membrane XY size (Å). packmol-memgen requires --distxy_fix when there is no protein.'
        }
        return
      }
    }
    if (!upperLeaflet.length && !lowerLeaflet.length) {
      validationResult = {
        valid: false,
        warning: false,
        message: 'Please add at least one lipid to a leaflet.'
      }
      return
    }
    try {
      validating = true
      validationResult = null
      const params = buildParams()
      const result = await validateBuilder(params)
      if (includeProtein && typeof result.protein_hydrogen_count === 'number') {
        proteinHCount = result.protein_hydrogen_count
      } else if (!includeProtein) {
        proteinHCount = 0
      }
      validationResult = {
        valid: result.valid,
        warning: result.warning ?? false,
        message: result.message ?? result.error ?? ''
      }
      logEvent(
        'detail',
        'build',
        `Configuration ${result.valid ? 'valid' : result.warning ? 'warning' : 'invalid'}`,
        validationResult.message
      )
    } catch (error) {
      validationResult = {
        valid: false,
        warning: false,
        message: error instanceof Error ? error.message : String(error)
      }
    } finally {
      validating = false
    }
  }

  function buildJobSteps() {
    const skipMemembed = preoriented || !includeProtein
    return parametrize
      ? skipMemembed
        ? ['Packmol', 'pdb4amber', 'tleap']
        : ['MEMEMBED', 'Packmol', 'pdb4amber', 'tleap']
      : skipMemembed
        ? ['Packmol']
        : ['MEMEMBED', 'Packmol']
  }

  async function onGenerateInput() {
    if (includeProtein && !workingFile) return
    try {
      generatingInputFiles = true
      const params = { ...buildParams(), overwrite: reuseAllowed }
      const result = await generatePreparation(params)
      if (result.success && result.job_dir) {
        const dirName = result.job_dir.split(/[/\\]/).pop() || result.job_dir
        outputFolderName = dirName
        const parent = parentDirPath(result.job_dir)
        if (parent) outputParentDir = parent
        /** @type {Job} */
        const newJob = {
          jobDir: result.job_dir,
          name: dirName,
          status: 'not_started',
          currentStep: 0,
          steps: buildJobSteps(),
          stepsCompleted: [],
          error: null,
          startTime: '',
          endTime: null,
          elapsed: '',
          logLines: [],
          showLog: false
        }
        jobs = [newJob, ...jobs.filter((job) => !dirsEqual(job.jobDir, newJob.jobDir))]
        reuseFolderName = ''
        logEvent(
          'info',
          'build',
          `Generated input: "${newJob.name}"`,
          result.job_dir
        )
      } else {
        alert(`Failed: ${result.message}`)
      }
    } catch (error) {
      alert(`Error: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      generatingInputFiles = false
    }
  }

  /**
   * Launch a generated (not_started) preparation job by directory.
   * Used by the sidebar button (newest pending) and by each job card.
   * @param {string} jobDir
   * @param {{ fromSidebar?: boolean }} [opts]
   */
  async function startPreparationForJob(jobDir, { fromSidebar = false } = {}) {
    const index = jobs.findIndex((j) => j.jobDir === jobDir)
    if (index < 0) return
    const job = jobs[index]
    if (!job || job.status !== 'not_started' || job.starting) return
    startBlockMessage = ''
    await onValidate()
    if (!validationResult?.valid) {
      startBlockMessage = validationResult?.message || 'Inputs are not valid.'
      return
    }
    try {
      jobs[index] = { ...job, starting: true }
      jobs = [...jobs]
      if (fromSidebar) launching = true
      const result = await runPreparation(job.jobDir)
      const liveIndex = jobs.findIndex((j) => j.jobDir === jobDir)
      if (liveIndex < 0) return
      if (result.success) {
        jobs[liveIndex] = {
          ...jobs[liveIndex],
          status: 'running',
          starting: false,
          startTime: new Date().toISOString(),
          elapsed: '0s'
        }
        jobs = [...jobs]
        startPolling()
        logEvent(
          'info',
          'build',
          `Started job: ${jobs[liveIndex].name}`,
          `Steps: ${jobs[liveIndex].steps.join(' → ')}`
        )
      } else {
        jobs[liveIndex] = { ...jobs[liveIndex], starting: false }
        jobs = [...jobs]
        alert(`Failed: ${result.message}`)
      }
    } catch (error) {
      const liveIndex = jobs.findIndex((j) => j.jobDir === jobDir)
      if (liveIndex >= 0) {
        jobs[liveIndex] = { ...jobs[liveIndex], starting: false }
        jobs = [...jobs]
      }
      alert(`Error: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      if (fromSidebar) launching = false
    }
  }

  async function onStartPreparation() {
    if (!pendingJob) return
    await startPreparationForJob(pendingJob.jobDir, { fromSidebar: true })
  }

  function removeJob(/** @type {number} */ index) {
    const job = jobs[index]
    if (job?.status === 'running') return
    jobs = jobs.filter((_, i) => i !== index)
    stopPollingIfDone()
  }

  /** @param {number} index */
  async function cancelJob(index) {
    const job = jobs[index]
    if (!job || job.status !== 'running' || job.stopping) return
    if (!confirm(`Cancel build "${job.name}"? This cannot be undone.`)) return
    try {
      jobs[index] = { ...job, stopping: true }
      jobs = [...jobs]
      await cancelPreparation(job.jobDir)
      logEvent('info', 'build', `Cancelled job: ${job.name}`, job.jobDir)
      try {
        const st = await getJobStatus(job.jobDir)
        jobs[index] = {
          ...jobs[index],
          status: st.status || 'cancelled',
          error: st.error ?? 'Cancelled by user',
          endTime: st.end_time ?? new Date().toISOString(),
          elapsed: formatElapsed(st.start_time || job.startTime, st.end_time),
          stopping: false
        }
      } catch {
        jobs[index] = {
          ...jobs[index],
          status: 'cancelled',
          error: 'Cancelled by user',
          endTime: new Date().toISOString(),
          stopping: false
        }
      }
      jobs = [...jobs]
      stopPollingIfDone()
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e))
      jobs[index] = { ...jobs[index], stopping: false }
      jobs = [...jobs]
    }
  }

  function onLoadDefaults() {
    waterModel = 'opc'
    mdEngine = 'namd'
    proteinFf = 'ff19SB'
    lipidFf = 'lipid21'
    preoriented = true
    parametrize = true
    notProtonate = true
    removeProteinH = false
    proteinHCount = 0
    nloop = 20
    nloopAll = 100
    tolerance = 2.0
    addSalt = true
    saltConcentration = 0.15
    cation = 'K+'
    anion = 'Cl-'
    dist = 12
    distWat = 26
    boxSizingMode = 'water_layer'
    boxDimX = 100
    boxDimY = 100
    boxDimZ = 100
    distxyFix = 100
    soluteProtDist = ''
    includeProtein = true
    upperLeaflet = [{ lipid: 'POPC', ratio: 1.0 }]
    lowerLeaflet = [{ lipid: 'POPC', ratio: 1.0 }]
    outputFolderName = ''
    outputParentDir = ''
    ligands = []
    peptideCaps = []
    peptideAmberWarning = ''
    solutes = []
  }

  /** Clear tab state (input, jobs, ligands) and restore form defaults. */
  function onClear() {
    if (pollIntervalId) {
      clearInterval(pollIntervalId)
      pollIntervalId = null
    }
    workingFile = ''
    outputFolderName = ''
    outputParentDir = ''
    jobs = []
    ligands = []
    peptideCaps = []
    peptideAmberWarning = ''
    solutes = []
    validationResult = null
    launching = false
    generatingInputFiles = false
    validating = false
    advancedOpen = false
    onLoadDefaults()
    builderStatus.jobCount = 0
    builderStatus.runningCount = 0
    builderStatus.completedCount = 0
    builderStatus.errorCount = 0
    builderStatus.latestName = ''
    builderStatus.latestStatus = ''
    builderStatus.latestElapsed = ''
    builderStatus.generatingInput = false
  }

  /** @type {{ lipid: string, ratio: number }[]} */
  let upperLeaflet = $state([{ lipid: 'POPC', ratio: 1.0 }])
  /** @type {{ lipid: string, ratio: number }[]} */
  let lowerLeaflet = $state([{ lipid: 'POPC', ratio: 1.0 }])

  /** @param {{ status?: string } | null | undefined} item */
  function itemNeedsParameters(item) {
    return Boolean(item) && item.status !== 'completed' && item.status !== 'manual'
  }

  const pendingParameters = $derived(
    parametrize &&
      (ligands.some(itemNeedsParameters) ||
        peptideCaps.some(itemNeedsParameters) ||
        solutes.some(itemNeedsParameters))
  )

  const lipidCount = $derived(
    [...upperLeaflet, ...lowerLeaflet].filter((entry) => String(entry.lipid || '').trim()).length
  )

  const generateProblems = $derived(
    builderBlockers({
      includeProtein,
      workingFile,
      lipidCount,
      needsMembraneSize: !includeProtein && boxSizingMode === 'water_layer',
      membraneSize: parseFloat(String(distxyFix)),
      addSalt,
      saltConcentration: parseFloat(String(saltConcentration)),
      forceFieldError: ffCheck?.level === 'error' ? ffCheck.message : '',
      pendingParameters
    })
  )

  const canGenerateInput = $derived(
    resolvedOutputParent !== '' &&
      generateProblems.length === 0 &&
      !folderBlocksGenerate &&
      !generatingInputFiles &&
      !launching
  )

  const ffRing = $derived(
    ffCheck?.level === 'error'
      ? 'ring-2 ring-red-500'
      : ffCheck?.level === 'warning'
        ? 'ring-2 ring-amber-500'
        : ''
  )

  $effect(() => {
    const water = waterModel
    const protein = proteinFf
    const lipid = lipidFf
    const timer = setTimeout(() => {
      void refreshForceFieldCheck(water, protein, lipid)
    }, 400)
    return () => clearTimeout(timer)
  })

  /**
   * Unknown names block Generate. An untested combination is only a warning.
   * Uses a minimal valid bilayer payload so missing PDB/lipid/box inputs do
   * not mask force-field compatibility warnings.
   * @param {string} water
   * @param {string} protein
   * @param {string} lipid
   */
  async function refreshForceFieldCheck(water, protein, lipid) {
    if (water !== waterModel || protein !== proteinFf || lipid !== lipidFf) return
    try {
      const result = await validateBuilder({
        path: '',
        upper_lipids: ['POPC'],
        lower_lipids: ['POPC'],
        lipid_ratios: '1//1',
        water_model: water,
        protein_ff: protein,
        lipid_ff: lipid,
        distxy_fix: 60
      })
      const message = String(result.message ?? result.error ?? '')
      const unknown = /Unknown (water model|protein force field|lipid force field)/i.test(message)
      if (!result.valid && unknown) {
        ffCheck = { level: 'error', message: message.split('\n')[0] }
      } else if (result.valid && result.warning) {
        ffCheck = { level: 'warning', message: message.split('\n')[0] }
      } else {
        ffCheck = null
      }
    } catch {
      /* Leave the last mark. Build system reports a dead backend. */
    }
  }

  function addLipid(/** @type {'upper' | 'lower'} */ leaflet) {
    closeLipidMenu()
    const entry = { lipid: 'POPC', ratio: 1.0 }
    if (leaflet === 'upper') upperLeaflet = [...upperLeaflet, entry]
    else lowerLeaflet = [...lowerLeaflet, entry]
  }

  function removeLipid(/** @type {'upper' | 'lower'} */ leaflet, /** @type {number} */ index) {
    closeLipidMenu()
    if (leaflet === 'upper') upperLeaflet = upperLeaflet.filter((_, i) => i !== index)
    else lowerLeaflet = lowerLeaflet.filter((_, i) => i !== index)
  }

  async function refreshProteinHydrogenStatus(filePath) {
    if (!filePath) {
      proteinHCount = 0
      return
    }
    try {
      const status = await getProteinHydrogenStatus(filePath)
      proteinHCount = status.count ?? 0
    } catch {
      proteinHCount = 0
    }
  }

  function openAdvancedRemoveProteinH() {
    advancedOpen = true
    requestAnimationFrame(() => {
      document.getElementById('remove-protein-h-option')?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest'
      })
    })
  }

  const showProteinHWarning = $derived(
    includeProtein && proteinHCount > 0 && !removeProteinH
  )

  /** @param {string} filePath */
  async function refreshStructureNotice(filePath) {
    try {
      structureNotice = structureNoticeFromReport(await structureCheck({ path: filePath }))
    } catch (error) {
      structureNotice = ''
      console.error('Structure check error:', error)
    }
  }

  async function onBrowse() {
    const result = await window.api.openPdbDialog(workingDir || undefined)
    if (!result.canceled) {
      workingFile = result.filePath
      outputFolderName = defaultBuildFolderName(result.filePath)
      ligands = []
      structureNotice = ''
      await Promise.all([
        refreshProteinHydrogenStatus(result.filePath),
        onDetectLigands(),
        refreshStructureNotice(result.filePath)
      ])
    }
  }
</script>

<div class="flex min-w-0 flex-1 divide-x divide-neutral-200 overflow-hidden select-none dark:divide-neutral-800">
  <!-- ── Left: Options (scrollable) ── -->
  <ResizableSidePanel
    storageKey="builder"
    className="space-y-4 overflow-x-clip overflow-y-auto p-4 text-xs"
  >
    <!-- Input -->
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <h2 class="sidebar-heading">Input</h2>
        <SectionHelp
          docsId="builder"
          text="Include a protein, or build a bilayer only. A bilayer without a protein needs a membrane XY size under System Options. Packmol-Memgen still builds the bilayer. Optional free molecules can be added below."
        />
      </div>
      <div class="flex items-center gap-2">
        <Checkbox name="include-protein" bind:checked={includeProtein} />
        <span class="sidebar-label">Include protein</span>
      </div>
      {#if includeProtein}
        <div class="space-y-1">
          <span class="sidebar-label">PDB file</span>
          {#if includeProtein && !workingFile}
            <p class="text-[11px] text-amber-700 dark:text-amber-300">Choose a PDB file.</p>
          {/if}
          {#if workingFile}
            <p
              class="w-full rounded-md border border-neutral-200 p-2 wrap-break-word sidebar-label dark:border-neutral-800"
              title={workingFile}
            >
              {workingFile}
            </p>
            <Button
              variant="outline"
              className="w-full {includeProtein && !workingFile ? 'ring-2 ring-amber-500' : ''}"
              onclick={onBrowse}>Select another PDB…</Button
            >
          {:else}
            <Button
              variant="outline"
              className="w-full ring-2 ring-amber-500"
              onclick={onBrowse}>Select a PDB file…</Button
            >
          {/if}
          {#if structureNotice}
            <p class="gw-notice gw-notice-warning text-[11px] leading-snug">{structureNotice}</p>
          {/if}
          {#if showProteinHWarning}
            <div class="gw-notice gw-notice-warning text-[11px] leading-snug">
              <p>
                Protein has {proteinHCount} hydrogen atom{proteinHCount === 1 ? '' : 's'}. Non-Amber H
                (e.g. from Schrödinger) can break tleap after packmol-memgen.
              </p>
              <button
                type="button"
                class="mt-1 font-medium text-neutral-900 underline underline-offset-2 hover:text-yellow-700 dark:text-neutral-100 dark:hover:text-yellow-400"
                onclick={openAdvancedRemoveProteinH}
              >
                Open Advanced settings → Remove protein hydrogens
              </button>
            </div>
          {/if}
        </div>
      {/if}
    </div>
    <Divider />

    {#if includeProtein}
    <!-- Peptide caps: auto-scanned on PDB select (not behind ligand Detect) -->
    {#if workingFile && (peptideCaps.length > 0 || peptideAmberWarning)}
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <h2 class="sidebar-heading">Peptide caps</h2>
        <SectionHelp
          docsId="ligandCharges"
          text="Polymer termini use GAFF2 with ABCG2. Parametrize them before generating, or tleap will fail."
        />
      </div>
      {#if peptideAmberWarning}
        <p class="gw-notice gw-notice-warning text-[11px] leading-snug">
          {peptideAmberWarning}
        </p>
      {/if}
      {#if peptideCaps.length > 0}
        <div class="sidebar-panel space-y-1.5 p-2">
          <div class="flex items-center justify-between gap-2">
            <span class="sidebar-hint">Caps in this PDB</span>
            <Button
              variant="secondary"
              className="text-xs px-1.5 py-0.5"
              onclick={onParametrizePeptideCaps}
              disabled={parametrizingCaps || !workingFile}
            >
              {parametrizingCaps ? 'Parametrizing...' : 'Parametrize caps'}
            </Button>
          </div>
          {#each peptideCaps as cap (cap.name)}
            <div class="flex items-center justify-between text-[11px] gap-2">
              <span>
                {cap.name}
                <span class="opacity-60">({cap.role})</span>
              </span>
              <span class="rounded px-1 py-0.5 {statusBadgeClass(cap.status)}">
                {cap.status === 'not_parametrized'
                  ? 'Pending'
                  : cap.status === 'running'
                    ? 'Running...'
                    : cap.status === 'completed'
                      ? 'Done'
                      : 'Failed'}
              </span>
            </div>
          {/each}
        </div>
      {/if}
    </div>
    <Divider />
    {/if}

    <!-- Ligand Parametrization (free ligands; Detect still required) -->
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="sidebar-heading">Ligand Parametrization</h2>
          <SectionHelp
            docsId="ligandCharges"
            text="GAFF, GAFF2, ABCG2, and AM1-BCC are Amber ligand parameters. Amber pairs GAFF with AM1-BCC and GAFF2 with ABCG2. A mismatched pair is marked on the two menus. Parametrize before generating, or tleap will fail."
          />
        </div>
        <div class="flex gap-1">
          <Button
            variant="outline"
            className="text-xs px-1.5 py-0.5"
            onclick={onDetectLigands}
            disabled={!workingFile || detectingLigands}
          >
            {detectingLigands ? 'Detecting...' : 'Detect'}
          </Button>
          <button
            class="dark:text-neutral-500 dark:hover:text-neutral-300"
            onclick={addManualLigand}>+ Manual</button
          >
        </div>
      </div>
      {#if ligands.length === 0}
        <p class="sidebar-hint">No free ligands in this PDB.</p>
      {/if}
      {#if parametrize && pendingParameters}
        <p class="text-[11px] text-amber-700 dark:text-amber-300">
          Parametrize before generating, or tleap will fail.
        </p>
      {/if}
      {#each ligands as lig, i (i)}
        <div class="sidebar-panel space-y-1.5 p-2">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-1.5">
              {#if lig.status === 'manual'}
                <input
                  type="text"
                  placeholder="LIG"
                  class="sidebar-control w-14 p-1"
                  bind:value={lig.name}
                />
              {:else}
                <span class="sidebar-subheading">{lig.name}</span>
              {/if}
              <span class="rounded px-1 py-0.5 {statusBadgeClass(lig.status)}">
                {lig.status === 'not_parametrized'
                  ? 'Pending'
                  : lig.status === 'running'
                    ? 'Running...'
                    : lig.status === 'completed'
                      ? 'Done'
                      : lig.status === 'failed'
                        ? 'Failed'
                        : 'Manual'}
              </span>
            </div>
            <button
              class="dark:text-neutral-500 dark:hover:text-neutral-300"
              onclick={() => removeLigand(i)}>&times;</button
            >
          </div>
          <div class="flex items-center gap-2">
            <span class="sidebar-label">Charge</span>
            <input
              type="number"
              class="sidebar-control w-12 p-1"
              bind:value={lig.charge}
            />
            <span class="sidebar-label">Mult.</span>
            <input
              type="number"
              class="sidebar-control w-12 p-1"
              bind:value={lig.multiplicity}
            />
          </div>
          <div class="flex items-center gap-1">
            <span class="sidebar-label w-16 shrink-0">Force field</span>
            <select
              class="sidebar-control flex-1 p-1 {ligandComboWarning(lig.atomType, lig.chargeMethod) ? 'ring-2 ring-amber-500' : ''}"
              bind:value={lig.atomType}
            >
              <option value="gaff2">GAFF2</option>
              <option value="gaff">GAFF</option>
            </select>
          </div>
          <div class="flex items-center gap-1">
            <span class="sidebar-label w-16 shrink-0">Charges</span>
            <select
              class="sidebar-control flex-1 p-1 {ligandComboWarning(lig.atomType, lig.chargeMethod) ? 'ring-2 ring-amber-500' : ''}"
              bind:value={lig.chargeMethod}
            >
              <option value="abcg2">ABCG2</option>
              <option value="bcc">AM1-BCC</option>
            </select>
          </div>
          {#if ligandComboWarning(lig.atomType, lig.chargeMethod)}
            <p class="text-[11px] leading-snug text-amber-700 dark:text-amber-300">
              {ligandComboWarning(lig.atomType, lig.chargeMethod)}
            </p>
          {/if}
          <div class="flex items-center gap-1">
            <span class="sidebar-label w-12 shrink-0">frcmod</span>
            <input
              type="text"
              class="sidebar-control flex-1 p-1"
              bind:value={lig.frcmod}
              readonly
              placeholder="Auto or browse..."
            />
            <button
              class="dark:text-neutral-500 dark:hover:text-neutral-300"
              onclick={() => onBrowseFrcmod(i)}>Browse</button
            >
          </div>
          <div class="flex items-center gap-1">
            <span class="sidebar-label w-12 shrink-0">lib</span>
            <input
              type="text"
              class="sidebar-control flex-1 p-1"
              bind:value={lig.lib}
              readonly
              placeholder="Auto or browse..."
            />
            <button
              class="dark:text-neutral-500 dark:hover:text-neutral-300"
              onclick={() => onBrowseLib(i)}>Browse</button
            >
          </div>
          <div class="flex items-center gap-2">
            <Checkbox name="lig-timeout-{i}" bind:checked={lig.useTimeout} />
            <span
              class="sidebar-label shrink-0"
              title="Stop antechamber after this many minutes. Leave unchecked to wait until it finishes."
            >
              Timeout
            </span>
            <input
              type="number"
              min="1"
              step="1"
              class="sidebar-control w-16 p-1"
              bind:value={lig.timeoutMinutes}
              disabled={!lig.useTimeout}
            />
            <span class="sidebar-label">min</span>
          </div>
          {#if lig.status !== 'running'}
            <Button
              variant="outline"
              className="w-full text-xs"
              onclick={() => onParametrizeLigand(i)}
              disabled={!workingFile || !resolvedOutputParent || lig.status === 'running'}
            >
              {lig.status === 'completed'
                ? `Re-parametrize ${lig.name || 'ligand'}`
                : `Parametrize ${lig.name || 'ligand'}`}
            </Button>
          {/if}
        </div>
      {/each}
      {#if ligands.length > 0 && !resolvedOutputParent}
        <p class="sidebar-hint">
          Set a working directory or browse an output path to write ligand_params under the Builder
          output folder.
        </p>
      {/if}
    </div>
    <Divider />
    {/if}

    <!-- Free molecules (packmol-memgen --solute) -->
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="sidebar-heading">Free molecules</h2>
          <SectionHelp
            docsId="freeMolecules"
            text="Extra copies are packed into the water, or into the membrane when that box is checked. Parametrize each molecule before tleap."
          />
        </div>
        <button class="dark:text-neutral-500 dark:hover:text-neutral-300" onclick={addSolute}
          >+ Add</button
        >
      </div>
      {#if solutes.length === 0}
        <p class="sidebar-hint">No free molecules.</p>
      {/if}
      {#each solutes as solute, i (i)}
        <div class="sidebar-panel space-y-1.5 p-2">
          <div class="flex items-center justify-between gap-1">
            <input
              type="text"
              placeholder="TEA"
              class="sidebar-control w-14 p-1"
              bind:value={solute.name}
              title="Residue name; must match the molecule PDB"
            />
            <span class="rounded px-1 py-0.5 {statusBadgeClass(solute.status)}">
              {solute.status === 'running'
                ? 'Running...'
                : solute.status === 'completed'
                  ? 'Done'
                  : solute.status === 'failed'
                    ? 'Failed'
                    : 'Pending'}
            </span>
            <button
              class="dark:text-neutral-500 dark:hover:text-neutral-300"
              onclick={() => removeSolute(i)}>&times;</button
            >
          </div>
          {#if solute.pdb}
            <p class="wrap-break-word sidebar-label" title={solute.pdb}>{solute.pdb}</p>
          {/if}
          <Button variant="outline" className="w-full text-xs" onclick={() => onBrowseSolute(i)}>
            {solute.pdb ? 'Select another PDB…' : 'Select molecule PDB…'}
          </Button>
          <div class="flex items-center gap-1">
            <span
              class="sidebar-label shrink-0"
              title="packmol-memgen --solute_con: molecule count, or 0.1M / %"
            >
              Amount
            </span>
            <input
              type="text"
              class="sidebar-control flex-1 p-1"
              bind:value={solute.concentration}
              placeholder="4 or 0.1M"
            />
          </div>
          <div class="flex items-center gap-2">
            <Checkbox name="solute-inmem-{i}" bind:checked={solute.inMembrane} />
            <span class="sidebar-label" title="packmol-memgen --solute_inmem">In membrane</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="sidebar-label">Charge</span>
            <input type="number" class="sidebar-control w-12 p-1" bind:value={solute.charge} />
            <span class="sidebar-label">Mult.</span>
            <input
              type="number"
              class="sidebar-control w-12 p-1"
              bind:value={solute.multiplicity}
            />
          </div>
          <div class="flex items-center gap-1">
            <span class="sidebar-label w-16 shrink-0">Force field</span>
            <select
              class="sidebar-control flex-1 p-1 {ligandComboWarning(solute.atomType, solute.chargeMethod) ? 'ring-2 ring-amber-500' : ''}"
              bind:value={solute.atomType}
            >
              <option value="gaff2">GAFF2</option>
              <option value="gaff">GAFF</option>
            </select>
          </div>
          <div class="flex items-center gap-1">
            <span class="sidebar-label w-16 shrink-0">Charges</span>
            <select
              class="sidebar-control flex-1 p-1 {ligandComboWarning(solute.atomType, solute.chargeMethod) ? 'ring-2 ring-amber-500' : ''}"
              bind:value={solute.chargeMethod}
            >
              <option value="abcg2">ABCG2</option>
              <option value="bcc">AM1-BCC</option>
            </select>
          </div>
          {#if ligandComboWarning(solute.atomType, solute.chargeMethod)}
            <p class="text-[11px] leading-snug text-amber-700 dark:text-amber-300">
              {ligandComboWarning(solute.atomType, solute.chargeMethod)}
            </p>
          {/if}
          <div class="flex items-center gap-2">
            <Checkbox name="solute-timeout-{i}" bind:checked={solute.useTimeout} />
            <span
              class="sidebar-label shrink-0"
              title="Stop antechamber after this many minutes. Leave unchecked to wait until it finishes."
            >
              Timeout
            </span>
            <input
              type="number"
              min="1"
              step="1"
              class="sidebar-control w-16 p-1"
              bind:value={solute.timeoutMinutes}
              disabled={!solute.useTimeout}
            />
            <span class="sidebar-label">min</span>
          </div>
          {#if solute.status !== 'running'}
            <Button
              variant="outline"
              className="w-full text-xs"
              onclick={() => onParametrizeSolute(i)}
              disabled={!solute.pdb || !solute.name || !resolvedOutputParent}
            >
              {solute.status === 'completed'
                ? `Re-parametrize ${solute.name || 'molecule'}`
                : `Parametrize ${solute.name || 'molecule'}`}
            </Button>
          {/if}
        </div>
      {/each}
      {#if includeProtein && solutes.length > 0}
        <div class="flex items-center gap-1">
          <span
            class="sidebar-label"
            title="packmol-memgen --solute_prot_dist: cylindrical keep-out around the protein"
          >
            Protein distance
          </span>
          <input
            type="text"
            inputmode="decimal"
            class="sidebar-control w-14 p-1"
            bind:value={soluteProtDist}
            placeholder="10"
          />
          <span class="sidebar-label">Å</span>
        </div>
      {/if}
    </div>
    <Divider />

    <!-- Membrane & Force Fields -->
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <h2 class="sidebar-heading">Force Fields</h2>
        <SectionHelp
          docsId="forceFields"
          text="A 4-site water model (OPC, TIP4P-D, TIP4P-Ew) needs a target MD engine. NAMD makes tleap use FlexibleWater, and equilibration can use waterModel tip4. GROMACS, OpenMM, and Amber keep the standard Amber water parameters. An unknown name is marked in red. A combination that has not been tested is a warning and still allows Generate."
        />
      </div>
      {#await ffPromise then ff}
        <div class="flex items-center gap-1">
          <span class="sidebar-label w-20 shrink-0">Water</span>
          <select
            class="sidebar-control flex-1 p-2 {ffRing}"
            bind:value={waterModel}
          >
            {#each ff.water_models as wm (wm)}
              <option value={wm}>{wm}</option>
            {/each}
          </select>
        </div>
        {#if ['opc', 'tip4pd', 'tip4pew'].includes(String(waterModel).toLowerCase())}
          <div class="flex items-center gap-1">
            <span class="sidebar-label w-20 shrink-0">MD engine</span>
            <select
              class="sidebar-control flex-1 p-2"
              bind:value={mdEngine}
            >
              <option value="namd">namd</option>
              <option value="gromacs">gromacs</option>
              <option value="openmm">openmm</option>
              <option value="amber">amber</option>
            </select>
          </div>
        {/if}
        {#if ffCheck}
          <p class="text-[11px] leading-snug {ffCheck.level === 'error' ? 'text-red-600 dark:text-red-400' : 'text-amber-700 dark:text-amber-300'}">
            {ffCheck.message}
          </p>
        {/if}
        <div class="flex items-center gap-1">
          <span class="sidebar-label w-20 shrink-0">Protein FF</span>
          <select
            class="sidebar-control flex-1 p-2 {ffRing}"
            bind:value={proteinFf}
          >
            {#each ff.protein_ffs as pff (pff)}
              <option value={pff}>{pff}</option>
            {/each}
          </select>
        </div>
        <div class="flex items-center gap-1">
          <span class="sidebar-label w-20 shrink-0">Lipid FF</span>
          <select
            class="sidebar-control flex-1 p-2 {ffRing}"
            bind:value={lipidFf}
          >
            {#each ff.lipid_ffs as lff (lff)}
              <option value={lff}>{lff}</option>
            {/each}
          </select>
        </div>
      {/await}
    </div>
    <Divider />

    <!-- Lipid Composition -->
    {#snippet lipidPicker(
      /** @type {string} */ menuId,
      /** @type {{ lipid: string, ratio: number }} */ entry,
      /** @type {{ name: string, fullName: string, label: string }[]} */ lipids
    )}
      {@const selected = lipidByName[entry.lipid]}
      <div class="relative min-w-0 flex-1">
        <button
          type="button"
          data-lipid-menu
          class="sidebar-control flex w-full min-w-0 items-center gap-1 p-1 text-left"
          title={[selected?.fullName, selected?.source].filter(Boolean).join(' · ') || entry.lipid}
          onclick={(event) => toggleLipidMenu(menuId, event)}
        >
          <span class="min-w-0 flex-1 truncate">{selected?.label || entry.lipid}</span>
          <svg class="h-3 w-3 shrink-0 opacity-70" viewBox="0 0 12 12" aria-hidden="true">
            <path fill="currentColor" d="M2.2 4.2 6 8l3.8-3.8-.9-.9L6 6.2 3.1 3.3z" />
          </svg>
        </button>
        {#if openLipidMenu === menuId && lipidMenuAnchor}
          <div
            data-lipid-menu
            class="fixed z-50 overflow-hidden rounded-md border border-neutral-300 bg-white shadow-md dark:border-neutral-700 dark:bg-neutral-950"
            style="top: {lipidMenuAnchor.top}px; left: {lipidMenuAnchor.left}px; width: {lipidMenuAnchor.width}px"
          >
            <div class="flex items-center gap-1 border-b border-neutral-200 px-1.5 dark:border-neutral-800">
              <svg
                class="h-3.5 w-3.5 shrink-0 text-neutral-500"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                aria-hidden="true"
              >
                <circle cx="8.5" cy="8.5" r="5.5" />
                <path d="M12.5 12.5 17 17" />
              </svg>
              <input
                type="text"
                class="w-full bg-transparent py-1 text-xs outline-none placeholder:text-neutral-500 dark:placeholder:text-neutral-600"
                placeholder="Search"
                bind:value={lipidMenuQuery}
                use:focusOnMount
                oninput={() => {
                  lipidMenuScroll = 0
                  if (lipidListEl) lipidListEl.scrollTop = 0
                }}
              />
            </div>
            <label
              class="flex cursor-help items-center gap-1.5 border-b border-neutral-200 px-2 py-1 text-[11px] text-neutral-600 dark:border-neutral-800 dark:text-neutral-400"
              title="Show only lipids whose parameters ship with the Amber lipid force field. PACKMOL-Memgen Lipid_ext lipids stay available when this is off."
            >
              <Checkbox
                size="sm"
                bind:checked={amberLipidsOnly}
                onchange={() => {
                  lipidMenuScroll = 0
                  if (lipidListEl) lipidListEl.scrollTop = 0
                }}
              />
              Amber lipids only
            </label>
            {#if !lipidListReady}
              <div class="flex h-52 items-center justify-center gap-2 text-xs text-neutral-500">
                <Spinner />
                Loading lipids…
              </div>
            {:else}
              {@const catalog = amberLipidsOnly ? lipids.filter((item) => item.amber) : lipids}
              {@const shown = catalog.filter((item) => lipidMatchesQuery(item, lipidMenuQuery))}
              {@const start = Math.max(0, Math.floor(lipidMenuScroll / LIPID_ROW) - LIPID_OVERSCAN)}
              {@const end = Math.min(
                shown.length,
                start + Math.ceil(LIPID_VIEW / LIPID_ROW) + LIPID_OVERSCAN * 2
              )}
              <div
                class="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-2 py-1 dark:border-neutral-800 dark:bg-neutral-900"
              >
                <span class="text-[10px] font-medium tracking-wide text-neutral-500 uppercase">Lipids</span>
                <span class="font-mono text-[10px] text-neutral-500 tabular-nums">
                  {lipidMenuQuery.trim() ? `${shown.length} of ${catalog.length}` : `1–${catalog.length}`}
                </span>
              </div>
              <div
                class="grid gap-x-2 border-b border-neutral-200 px-2 py-1 text-xs text-neutral-500 uppercase dark:border-neutral-800 [&>span]:text-[10px] [&>span]:tracking-wide"
                style="grid-template-columns: 2.4rem {lipidNameCh}ch 3.25rem 2.75rem minmax(0, 1fr)"
              >
                <span class="text-right">#</span>
                <span>Lipid</span>
                <span class="text-right">Charge</span>
                <span class="cursor-help text-center" title={LIPID_AMBER_COLUMN_HELP}>Amber</span>
                <span>Name</span>
              </div>
              <div
                bind:this={lipidListEl}
                class="max-h-52 overflow-y-auto overscroll-contain"
                onscroll={(event) => (lipidMenuScroll = event.currentTarget.scrollTop)}
              >
                {#if shown.length === 0}
                  <p class="px-2 py-1 text-neutral-500">No matching lipids.</p>
                {:else}
                  <div class="relative" style="height: {shown.length * LIPID_ROW}px">
                    {#each shown.slice(start, end) as item, offset (item.name)}
                      <button
                        type="button"
                        class="absolute right-0 left-0 grid h-7 items-center gap-x-2 px-2 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 {item.name ===
                        entry.lipid
                          ? 'bg-neutral-100 dark:bg-neutral-800'
                          : ''}"
                        style="top: {(start + offset) * LIPID_ROW}px; grid-template-columns: 2.4rem {lipidNameCh}ch 3.25rem 2.75rem minmax(0, 1fr)"
                        title={[item.charge, item.fullName, item.source].filter((part) => part !== null && part !== '').join(' · ') || item.name}
                        onclick={() => chooseLipid(entry, item.name)}
                      >
                        <span class="text-right text-neutral-400 tabular-nums">{item.number}</span>
                        <span class="truncate">{item.name}</span>
                        <span class="text-right tabular-nums">{item.charge ?? ''}</span>
                        <span
                          class="text-center text-emerald-600 dark:text-emerald-400"
                          aria-label={item.source}
                        >
                          {item.amber ? '✓' : ''}
                        </span>
                        <span class="truncate text-neutral-500">{item.fullName}</span>
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/snippet}
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <h2 class="sidebar-heading">Lipid Composition</h2>
        <SectionHelp
          docsId="lipidCatalog"
          text="GateWizard supports 4028 lipids. 258 have Amber lipid force field parameters (lipid21 / lipid17) and show ✓ in the Amber column. The other 3770 use PACKMOL-Memgen Lipid_ext parameters, which are not part of Amber; verify their validity in the literature before relying on them. Turn on Amber lipids only in the lipid list to hide those Lipid_ext lipids. SIRAH and coarse-grained lipids are not supported."
        />
      </div>
      {#if lipidCount < 1}
        <p class="text-[11px] text-amber-700 dark:text-amber-300">Add at least one lipid.</p>
      {/if}
      <div class="sidebar-panel space-y-1.5 p-2 {lipidCount < 1 ? 'ring-2 ring-amber-500' : ''}">
        <div class="flex items-center justify-between">
          <span class="sidebar-subheading">Upper Leaflet</span>
          <button
            class="dark:text-neutral-500 dark:hover:text-neutral-300"
            onclick={() => addLipid('upper')}>+ Add</button
          >
        </div>
        {#each upperLeaflet as entry, i (i)}
          <div class="flex min-w-0 items-center gap-1">
            {#await lipidsPromise}
              <button type="button" class="sidebar-control min-w-0 flex-1 truncate p-1 text-left" disabled>
                {entry.lipid}
              </button>
            {:then lipids}
              {@render lipidPicker(`upper-${i}`, entry, lipids)}
            {/await}
            <input
              type="text"
              inputmode="decimal"
              class="sidebar-control w-10 p-1 text-center"
              bind:value={entry.ratio}
            />
            {#if upperLeaflet.length > 1}
              <button
                class="dark:text-neutral-500 dark:hover:text-neutral-300"
                onclick={() => removeLipid('upper', i)}>&times;</button
              >
            {/if}
          </div>
        {/each}
      </div>
      <div class="sidebar-panel space-y-1.5 p-2">
        <div class="flex items-center justify-between">
          <span class="sidebar-subheading">Lower Leaflet</span>
          <button
            class="dark:text-neutral-500 dark:hover:text-neutral-300"
            onclick={() => addLipid('lower')}>+ Add</button
          >
        </div>
        {#each lowerLeaflet as entry, i (i)}
          <div class="flex min-w-0 items-center gap-1">
            {#await lipidsPromise}
              <button type="button" class="sidebar-control min-w-0 flex-1 truncate p-1 text-left" disabled>
                {entry.lipid}
              </button>
            {:then lipids}
              {@render lipidPicker(`lower-${i}`, entry, lipids)}
            {/await}
            <input
              type="text"
              inputmode="decimal"
              class="sidebar-control w-10 p-1 text-center"
              bind:value={entry.ratio}
            />
            {#if lowerLeaflet.length > 1}
              <button
                class="dark:text-neutral-500 dark:hover:text-neutral-300"
                onclick={() => removeLipid('lower', i)}>&times;</button
              >
            {/if}
          </div>
        {/each}
      </div>
    </div>
    <Divider />

    <!-- System Options -->
    <div class="space-y-2">
      <h2 class="sidebar-heading">System Options</h2>
      {#if includeProtein}
        <div
          class="flex items-center gap-2"
          title="On: the protein is already oriented in the membrane, so MEMEMBED is skipped. Off: MEMEMBED orients it before packing."
        >
          <Checkbox name="preoriented" bind:checked={preoriented} />
          <span class="sidebar-label">Pre-oriented in membrane</span>
        </div>
      {/if}
      <div
        class="flex items-center gap-2"
        title="On: packmol adds salt at this concentration, in addition to the ions that neutralize the system. Off: only those neutralizing ions are added."
      >
        <Checkbox name="add-salt" bind:checked={addSalt} />
        <span class="sidebar-label">Add bulk salt</span>
      </div>
      {#if addSalt}
        <div class="flex flex-wrap items-center gap-1 pl-6">
          <input
            type="text"
            inputmode="decimal"
            class="sidebar-control w-14 p-1 {addSalt && generateProblems.some((line) => line.startsWith('Salt')) ? 'ring-2 ring-amber-500' : ''}"
            title="Salt concentration in mol/L, passed to packmol-memgen as --saltcon. 0.15 is the physiological starting point."
            bind:value={saltConcentration}
          />
          <span class="sidebar-label">M</span>
          {#if addSalt && generateProblems.some((line) => line.startsWith('Salt'))}
            <p class="basis-full text-[11px] text-amber-700 dark:text-amber-300">
              Salt concentration cannot be negative.
            </p>
          {/if}
        </div>
      {/if}
      <div class="pl-0 space-y-1">
        <span class="sidebar-label text-xs opacity-80"
          >Neutralize with (tleap; also packmol salt ions when bulk salt is on)</span
        >
        <div class="flex flex-wrap items-center gap-1">
          <select class="sidebar-control p-1" bind:value={cation} title="Cation for neutralization (and bulk salt)">
            <option value="K+">K+</option>
            <option value="Na+">Na+</option>
            <option value="Li+">Li+</option>
            <option value="Rb+">Rb+</option>
            <option value="Cs+">Cs+</option>
          </select>
          <select class="sidebar-control p-1" bind:value={anion} title="Anion for neutralization (and bulk salt)">
            <option value="Cl-">Cl-</option>
            <option value="Br-">Br-</option>
            <option value="F-">F-</option>
            <option value="I-">I-</option>
          </select>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <label class="sidebar-label flex items-center gap-1">
          <input type="radio" name="box-sizing" value="water_layer" bind:group={boxSizingMode} />
          Water layer
        </label>
        <label class="sidebar-label flex items-center gap-1">
          <input type="radio" name="box-sizing" value="explicit" bind:group={boxSizingMode} />
          Explicit dims
        </label>
      </div>
      {#if boxSizingMode === 'water_layer'}
        {#if !includeProtein}
          <div class="flex items-center gap-1 pl-6">
            <span
              class="sidebar-label"
              title="packmol-memgen --distxy_fix: required when there is no protein PDB"
            >
              Membrane XY
            </span>
            <input
              type="number"
              min="1"
              step="1"
              class="sidebar-control w-16 p-1 {!includeProtein && boxSizingMode === 'water_layer' && !(parseFloat(String(distxyFix)) > 0) ? 'ring-2 ring-amber-500' : ''}"
              bind:value={distxyFix}
            />
            {#if !includeProtein && boxSizingMode === 'water_layer' && !(parseFloat(String(distxyFix)) > 0)}
              <p class="text-[11px] text-amber-700 dark:text-amber-300">Set a membrane XY size.</p>
            {/if}
            <span class="sidebar-label">Å</span>
          </div>
        {/if}
        <div class="flex items-center gap-1 pl-6">
          <span class="sidebar-label" title="packmol-memgen --dist_wat">
            Water thickness
          </span>
          <input
            type="number"
            min="0"
            step="1"
            class="sidebar-control w-16 p-1"
            bind:value={distWat}
          />
          <span class="sidebar-label">Å</span>
        </div>
        <div class="flex items-center gap-1 pl-6">
          <span
            class="sidebar-label"
            title="packmol-memgen --dist: minimum distance between solute extents and box boundaries"
          >
            Boundary distance
          </span>
          <input
            type="number"
            min="0"
            step="1"
            class="sidebar-control w-16 p-1"
            bind:value={dist}
          />
          <span class="sidebar-label">Å</span>
        </div>
      {:else}
        <div class="flex items-center gap-1 pl-6">
          <span class="sidebar-label">X</span>
          <input
            type="text"
            inputmode="decimal"
            class="sidebar-control w-12 p-1"
            bind:value={boxDimX}
          />
          <span class="sidebar-label">Y</span>
          <input
            type="text"
            inputmode="decimal"
            class="sidebar-control w-12 p-1"
            bind:value={boxDimY}
          />
          <span class="sidebar-label">Z</span>
          <input
            type="text"
            inputmode="decimal"
            class="sidebar-control w-12 p-1"
            bind:value={boxDimZ}
          />
          <span class="sidebar-label">Å</span>
        </div>
      {/if}
    </div>
    <Divider />

    <!-- Advanced settings -->
    <details
      bind:open={advancedOpen}
      class="sidebar-panel group [&>summary::-webkit-details-marker]:hidden"
    >
      <summary
        class="sidebar-heading cursor-pointer list-none px-3 py-2 hover:text-neutral-700 dark:hover:text-neutral-100"
      >
        <span class="flex items-center justify-between gap-2">
          Advanced settings
          <span class="sidebar-hint font-normal group-open:rotate-180">▾</span>
        </span>
      </summary>
      <div class="space-y-3 border-t border-neutral-200 px-3 py-3 dark:border-neutral-800">
        <div
          class="flex items-center gap-2"
          title="On: tleap builds the topology after packing. Ligands, caps, and free molecules must already be parametrized. Off: the job stops after packing."
        >
          <Checkbox name="parametrize" bind:checked={parametrize} />
          <span class="sidebar-label">Parametrize with tleap</span>
        </div>

        {#if includeProtein}
          <div class="flex items-center gap-2">
            <Checkbox name="not-protonate" bind:checked={notProtonate} />
            <span
              class="sidebar-label"
              title="Recommended when the protein was prepared with PropKa first. Passes --notprotonate to packmol-memgen so residue names like GLH/ASH/HIP are kept. Without this, reduce may re-protonate and rename atoms (e.g. HA→HCA), which breaks tleap."
            >
              Skip protonation (preserve PropKa)
            </span>
          </div>

          <div id="remove-protein-h-option" class="flex items-center gap-2">
            <Checkbox name="remove-protein-h" bind:checked={removeProteinH} />
            <span
              class="sidebar-label"
              title="Strip hydrogens from protein residues only before packmol-memgen. Ligands and other heteroatoms keep their hydrogens. Use when the PDB has non-Amber H (e.g. Schrödinger) that would break tleap."
            >
              Remove protein hydrogens
            </span>
          </div>
        {/if}

        <div class="space-y-2">
          <h3 class="sidebar-group-heading">
            PACKMOL options
          </h3>
          <div class="space-y-2 pl-1">
            <label class="sidebar-label flex items-center justify-between gap-2">
              <span title="GENCAN loops for PACKMOL; increase to improve packing">--nloop</span>
              <input
                type="number"
                min="1"
                step="1"
                class="sidebar-control w-20 p-1 text-right"
                bind:value={nloop}
              />
            </label>
            <label class="sidebar-label flex items-center justify-between gap-2">
              <span title="GENCAN loops for all-together packing">--nloop_all</span>
              <input
                type="number"
                min="1"
                step="1"
                class="sidebar-control w-20 p-1 text-right"
                bind:value={nloopAll}
              />
            </label>
            <label class="sidebar-label flex items-center justify-between gap-2">
              <span title="Clash tolerance (radius1 + radius2)">--tolerance</span>
              <input
                type="number"
                min="0"
                step="0.1"
                class="sidebar-control w-20 p-1 text-right"
                bind:value={tolerance}
              />
            </label>
          </div>
        </div>
      </div>
    </details>
    <Divider />

    <!-- Actions -->
    <div class="space-y-2">
      <OutputPathFields
        bind:parentDir={outputParentDir}
        bind:folderName={outputFolderName}
        workingDir={workingDir}
        folderPlaceholder={suggestedOutputFolderName}
        resolvedFolderName={resolveOutputFolderName()}
      />
      {#if folderBlocksGenerate}
        <p class="wrap-break-word text-[11px] text-amber-700 dark:text-amber-300">
          {resolveOutputFolderName()} already has a build. Re-run it, or use {nextFolderName}.
        </p>
        <div class="space-y-1">
          <Button size="sm" variant="outline" className="w-full" onclick={onReuseFolder}>
            Re-run
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="w-full min-w-0 whitespace-normal"
            title={nextFolderName}
            onclick={onUseNextFolder}
          >
            <span class="w-full min-w-0 break-all text-center">Use {nextFolderName}</span>
          </Button>
        </div>
      {/if}
      <div role="group" aria-label="Generate input files action">
        <Button
          className="w-full"
          variant="outline"
          onclick={onGenerateInput}
          disabled={!canGenerateInput}
        >
          {#if generatingInputFiles}
            <Spinner className="mr-1" />
            Generating...
          {:else}
            Generate Input Files
          {/if}
        </Button>
        {#if generateProblems.length > 0}
          <p class="mt-1 text-[11px] text-amber-700 dark:text-amber-300">{generateProblems[0]}</p>
        {/if}
      </div>
      <div role="group" aria-label="Build system action">
        <Button className="w-full" onclick={onStartPreparation} disabled={!canStartPreparation}>
          {#if launching || pendingJob?.starting}
            <Spinner className="mr-1" />
            Launching...
          {:else}
            Build system
            {#if pendingJobCount > 1}
              <span class="ml-1 opacity-70">({pendingJobCount} pending)</span>
            {/if}
          {/if}
        </Button>
        {#if pendingJobCount > 1}
          <p class="sidebar-hint">
            Starts the newest pending job. Use <strong>Start</strong> on a card to run an older
            generated folder.
          </p>
        {/if}
        {#if startBlockMessage}
          <p class="gw-notice gw-notice-error mt-1 whitespace-pre-wrap">{startBlockMessage}</p>
        {/if}
      </div>
      {#if resolvedOutputParent === '' && (workingFile || !includeProtein)}
        <p class="gw-notice gw-notice-warning">
          Set a <strong>Working Directory</strong> in the top bar, or browse an output path, to
          generate output folders.
        </p>
      {/if}
      <Button className="w-full" variant="ghost" onclick={onClear}>Clear</Button>
      <button
        class="w-full text-center dark:text-neutral-500 dark:hover:text-neutral-300"
        onclick={onLoadDefaults}>Reset Defaults</button
      >
    </div>
  </ResizableSidePanel>

  <!-- ── Right: Ligand Preview & Job Tracker ── -->
  <div
    class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    style={paneBackgroundStyle}
  >
    <!-- Ligand 2D images -->
    {#if ligands.some((l) => l.initialImageBase64 || l.finalImageBase64 || l.imageLoading)}
      <div class="mx-4 mt-4 shrink-0">
        <h2 class="mb-2 text-xs font-semibold dark:text-neutral-400">Ligand Structures</h2>
        <div class="flex flex-wrap gap-3">
          {#each ligands as lig, i (lig.name)}
            {@const shown =
              lig.imageView === 'final' ? lig.finalImageBase64 : lig.initialImageBase64}
            {#if shown || lig.imageLoading || lig.pdb_lines?.length}
              <div class="sidebar-panel space-y-1 p-2">
                <div class="flex items-center gap-1.5 text-xs">
                  <span class="sidebar-subheading">{lig.name}</span>
                  <div class="inline-flex overflow-hidden rounded border border-neutral-300 dark:border-neutral-600">
                    <button
                      type="button"
                      class="px-1.5 py-0.5 text-xs {lig.imageView === 'initial'
                        ? 'bg-neutral-800 text-white dark:bg-neutral-700'
                        : 'bg-white text-neutral-700 hover:bg-neutral-100 dark:bg-transparent dark:text-neutral-400 dark:hover:bg-neutral-800'}"
                      disabled={!(lig.pdb_lines?.length > 0) || lig.imageLoading}
                      onclick={() => setLigandImageView(i, 'initial')}
                    >
                      Initial
                    </button>
                    <button
                      type="button"
                      class="border-l border-neutral-300 px-1.5 py-0.5 text-xs dark:border-neutral-600 {lig.imageView === 'final'
                        ? 'bg-green-700 text-white dark:bg-green-800'
                        : 'bg-white text-neutral-700 hover:bg-neutral-100 disabled:text-neutral-400 dark:bg-transparent dark:text-neutral-400 dark:hover:bg-neutral-800'}"
                      disabled={!lig.mol2 || lig.imageLoading}
                      title={lig.mol2 ? 'Show parametrized mol2 2D' : 'Parametrize first'}
                      onclick={() => setLigandImageView(i, 'final')}
                    >
                      Final
                    </button>
                  </div>
                </div>
                {#if shown}
                  <img
                    src="data:image/png;base64,{shown}"
                    alt="2D structure of {lig.name} ({lig.imageView})"
                    class="rounded"
                    style="max-width: 300px; max-height: 240px;"
                  />
                {:else if lig.imageLoading}
                  <p class="sidebar-hint px-1 py-6 text-center">Loading 2D…</p>
                {:else}
                  <p class="sidebar-hint px-1 py-6 text-center">No 2D image available</p>
                {/if}
              </div>
            {/if}
          {/each}
        </div>
      </div>
    {/if}

    <h1 class="m-4 mb-2 text-xl font-semibold">Builder Jobs</h1>
    {#if jobs.length === 0}
      <p
        class="mx-4 mb-4 flex flex-1 items-center justify-center rounded-lg border border-dashed border-neutral-300 text-neutral-500 dark:border-neutral-800 dark:text-neutral-700"
      >
        No builder jobs yet. Configure options, generate input files, then start from the sidebar or a job card.
      </p>
    {:else}
      <div class="mx-4 mb-4 min-h-0 flex-1 space-y-3 overflow-y-auto">
      {#each jobs as job, ji (job.jobDir)}
        <div
          class="gw-notice rounded-lg p-3 {job.status === 'completed'
            ? 'gw-notice-success'
            : job.status === 'error' || job.status === 'cancelled'
              ? 'gw-notice-error'
              : job.status === 'running'
                ? 'gw-notice-warning'
                : job.status === 'not_started'
                  ? 'gw-notice-info'
                  : ''}"
        >
          <!-- Header -->
          <div class="mb-2 flex items-center justify-between">
            <div class="flex min-w-0 items-center gap-2">
              <!-- Status icon -->
              {#if job.status === 'running'}
                <span class="inline-block h-2 w-2 animate-pulse rounded-full bg-yellow-500"></span>
              {:else if job.status === 'completed'}
                <span class="inline-block h-2 w-2 rounded-full bg-green-500"></span>
              {:else if job.status === 'error' || job.status === 'cancelled'}
                <span class="inline-block h-2 w-2 rounded-full bg-red-500"></span>
              {:else if job.status === 'not_started'}
                <span class="inline-block h-2 w-2 rounded-full bg-blue-500"></span>
              {:else}
                <span class="inline-block h-2 w-2 rounded-full bg-neutral-500"></span>
              {/if}
              <span class="truncate font-semibold text-neutral-900 dark:text-neutral-200" title={job.jobDir}>{job.name}</span>
              {#if job.status === 'not_started'}
                <span class="shrink-0 text-[10px] uppercase tracking-wide text-blue-600 dark:text-blue-400"
                  >ready</span
                >
              {/if}
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <span class="tabular-nums dark:text-neutral-500">{job.elapsed}</span>
              {#if job.status === 'running'}
                <button
                  class="dark:text-neutral-500 dark:hover:text-red-400"
                  disabled={job.stopping}
                  onclick={() => cancelJob(ji)}
                  title="Cancel job"
                >
                  {job.stopping ? 'Stopping…' : 'Cancel'}
                </button>
              {:else if job.status === 'not_started'}
                <button
                  class="rounded border border-neutral-400 px-2 py-0.5 text-[11px] font-medium text-neutral-800 hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-600 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  disabled={job.starting || generatingInputFiles}
                  onclick={() => startPreparationForJob(job.jobDir)}
                  title="Build the system from this generated folder"
                >
                  {job.starting ? 'Starting…' : 'Start'}
                </button>
                <button
                  class="dark:text-neutral-600 dark:hover:text-neutral-300"
                  disabled={job.starting}
                  onclick={() => removeJob(ji)}
                  title="Remove">&times;</button
                >
              {:else}
                <button
                  class="dark:text-neutral-600 dark:hover:text-neutral-300"
                  onclick={() => removeJob(ji)}
                  title="Remove">&times;</button
                >
              {/if}
            </div>
          </div>

          {#if job.status === 'not_started'}
            <p class="mb-2 text-[11px] dark:text-neutral-500">
              Input files generated — click Start when ready (or use Build system for the newest
              pending job).
            </p>
          {/if}

          <!-- Step progress bar -->
          <div class="mb-2">
            <div class="flex gap-1">
              {#each job.steps as step, si (step)}
                {@const done =
                  job.stepsCompleted.includes(step) ||
                  (job.status === 'completed' && si < job.steps.length)}
                {@const active =
                  job.status === 'running' &&
                  !done &&
                  (si === 0 || job.stepsCompleted.includes(job.steps[si - 1]))}
                <div class="flex-1">
                  <div
                    class="h-1.5 rounded-full transition-colors"
                    class:bg-green-600={done}
                    class:bg-yellow-500={active}
                    class:animate-pulse={active}
                    class:bg-neutral-700={!done && !active}
                  ></div>
                  <span
                    class="mt-0.5 block text-center"
                    class:text-green-700={done}
                    class:dark:text-green-400={done}
                    class:text-yellow-700={active}
                    class:dark:text-yellow-400={active}
                    class:text-neutral-500={!done && !active}
                    class:dark:text-neutral-600={!done && !active}
                    style="font-size: 0.6rem;"
                  >
                    {step}
                  </span>
                </div>
              {/each}
            </div>
          </div>

          <!-- Error message -->
          {#if job.error}
            <div class="mb-2 rounded bg-red-100 p-2 text-red-800 dark:bg-red-900/30 dark:text-red-300">{job.error}</div>
          {/if}

          <!-- Log toggle -->
          <button
            class="dark:text-neutral-500 dark:hover:text-neutral-300"
            onclick={() => toggleJobLog(ji)}
          >
            {job.showLog ? '▾ Hide log' : '▸ Show log'}
          </button>

          {#if job.showLog}
            <div class="mt-1 flex items-center justify-end gap-1">
              <button
                class="dark:text-neutral-600 dark:hover:text-neutral-300"
                onclick={() => refreshJobLog(ji)}
                title="Refresh"
              >
                ↻
              </button>
            </div>
            <FollowLog lines={job.logLines} />
          {/if}
        </div>
      {/each}
      </div>
    {/if}
  </div>
</div>
