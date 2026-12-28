<script>
  import Button from './ui/Button.svelte'
  import Spinner from './ui/Spinner.svelte'
  import SceneDefaultsForm from './SceneDefaultsForm.svelte'
  import ClusterSettingsPanel from './ClusterSettingsPanel.svelte'
  import {
    appSettings,
    applyUiScale,
    clampTrajLoadAllGib,
    clampTrajStreamCacheMib,
    clampUiScale,
    TRAJ_LOAD_ALL_GIB_MAX,
    TRAJ_LOAD_ALL_GIB_MIN,
    TRAJ_STREAM_CACHE_MIB_MAX,
    TRAJ_STREAM_CACHE_MIB_MIN,
    updateAppSettings
  } from '../lib/appSettings.svelte.js'
  import {
    clearPersistedViewerSettings,
    persistViewerSettings
  } from '../lib/viewerSettings.svelte.js'
  import { setPreferredTheme, themeState } from '../lib/theme.svelte.js'
  import { getDependencyVersions, listEngineExecutables } from '../lib/backendApi'
  import { showAppError } from '../lib/appDialog.svelte.js'
  import pkg from '../../../../package.json'

  /**
   * @type {{
   *   open?: boolean,
   *   updatesPending?: boolean,
   *   initialSection?: 'notifications' | 'appearance' | 'shortcuts' | 'scene' | 'visualize' | 'versions' | 'clusters' | 'about',
   *   onUpdatesResult?: (result: any) => void,
   *   onClose?: () => void
   * }}
   */
  let {
    open = $bindable(false),
    updatesPending = false,
    initialSection = 'notifications',
    onUpdatesResult = () => {},
    onClose = () => {}
  } = $props()

  /** @type {'notifications' | 'appearance' | 'shortcuts' | 'scene' | 'visualize' | 'versions' | 'clusters' | 'about'} */
  let section = $state('notifications')

  const ABOUT_AUTHORS = [
    'Constanza González',
    'Francisco Adasme',
    'Mauricio González',
    'Janin Riedelsberger',
    'Mauricio Bedoya',
  ]

  const isMac = window.electron?.process?.platform === 'darwin'
  const mod = isMac ? '⌘' : 'Ctrl'
  const windowImageShortcut = isMac ? '⌘⇧S' : 'Ctrl+Shift+S'

  /** @type {Array<{ group: string, rows: Array<{ keys: string, text: string }> }>} */
  const shortcutGroups = [
    {
      group: 'App',
      rows: [
        { keys: `${mod}+=`, text: 'Zoom the interface in' },
        { keys: `${mod}+-`, text: 'Zoom the interface out' },
        { keys: `${mod}+0`, text: 'Reset zoom to the Settings UI scale' },
        { keys: windowImageShortcut, text: 'Save a PNG of the app window (no host shadow)' }
      ]
    },
    {
      group: 'Visualize',
      rows: [
        { keys: `${mod}+scroll`, text: 'Zoom the camera in smaller steps' },
        { keys: 'Space', text: 'Play or pause a trajectory' },
        { keys: '← / →', text: 'Step one trajectory frame' },
        { keys: 'Esc', text: 'Close a tool panel or cancel a measurement' },
        { keys: `${mod}+click`, text: 'Add to a structure or residue selection' },
        { keys: `${mod}+Z`, text: 'Undo the last gizmo move (transform overlay)' }
      ]
    },
    {
      group: 'Animation',
      rows: [
        { keys: 'Delete', text: 'Remove the keyframe under the playhead' },
        { keys: 'Backspace', text: 'Same as Delete on the timeline' }
      ]
    }
  ]

  async function onSaveWindowImage() {
    if (!window.api?.captureWindowImage) {
      showAppError('Window capture is not available in this build.', 'Save window image')
      return
    }
    close()
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    })
    try {
      await window.api.captureWindowImage()
    } catch (err) {
      showAppError(err instanceof Error ? err.message : String(err), 'Save window image')
    }
  }

  /** @param {string} url */
  async function openAboutLink(url) {
    if (window.api?.openExternalUrl) {
      try {
        await window.api.openExternalUrl(url)
        return
      } catch {
        /* fall through */
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  let versionsLoading = $state(false)
  /** @type {string | null} */
  let versionsError = $state(null)
  /** @type {Awaited<ReturnType<typeof getDependencyVersions>> | null} */
  let versionsData = $state(null)
  /** @type {{ wsl: { version: string|null, distro: string|null }|null, appLabel: string|null, runtimeLabel: string|null, runtimePath: string|null } | null} */
  let installFootprint = $state(null)
  /**
   * All discovered MD engine installs (same discovery as Equilibration picker).
   * @type {Array<{
   *   engine: string,
   *   id: string,
   *   label: string,
   *   executable: string,
   *   version?: string|null,
   *   variant?: string|null,
   *   source?: string,
   *   gmxrc?: string|null,
   *   available?: boolean
   * }>}
   */
  let mdEngineCandidates = $state([])

  let updatesChecking = $state(false)
  let updatesUpgrading = $state(false)
  /** @type {string | null} */
  let updatesMessage = $state(null)
  /** @type {string | null} */
  let updatesError = $state(null)
  /** @type {Awaited<ReturnType<NonNullable<typeof window.api>['checkForUpdates']>> | null} */
  let updatesResult = $state(null)

  $effect(() => {
    if (!open) return
    // Sync section only from props when the dialog is open / initialSection changes.
    // Do not read `section` here — that would reset the tab after every click.
    section = initialSection
    if (initialSection === 'versions') loadVersions()
  })

  async function loadVersions() {
    versionsLoading = true
    versionsError = null
    try {
      const footprintPromise = window.api?.getInstallFootprint
        ? window.api.getInstallFootprint().catch(() => null)
        : Promise.resolve(null)
      const [deps, namd, gromacs, openmm, amber, footprint] = await Promise.all([
        getDependencyVersions(),
        listEngineExecutables('namd').catch(() => ({ candidates: [] })),
        listEngineExecutables('gromacs').catch(() => ({ candidates: [] })),
        listEngineExecutables('openmm').catch(() => ({ candidates: [] })),
        listEngineExecutables('amber').catch(() => ({ candidates: [] })),
        footprintPromise
      ])
      versionsData = deps
      installFootprint = footprint
      /** @type {typeof mdEngineCandidates} */
      const rows = []
      for (const [engine, result] of [
        ['namd', namd],
        ['gromacs', gromacs],
        ['openmm', openmm],
        ['amber', amber]
      ]) {
        const list = Array.isArray(result?.candidates) ? result.candidates : []
        if (list.length === 0) {
          rows.push({
            engine,
            id: `${engine}-missing`,
            label: `${toolDisplayName(engine)} (not found)`,
            executable: '',
            version: null,
            source: '',
            gmxrc: null,
            available: false
          })
          continue
        }
        for (const c of list) {
          rows.push({
            engine,
            id: c.id,
            label: c.label,
            executable: c.executable,
            version: c.version ?? null,
            variant: c.variant ?? null,
            source: c.source ?? '',
            gmxrc: c.gmxrc ?? null,
            available: c.available !== false
          })
        }
      }
      mdEngineCandidates = rows
    } catch (err) {
      versionsData = null
      mdEngineCandidates = []
      versionsError = err instanceof Error ? err.message : 'Failed to load dependency versions'
    } finally {
      versionsLoading = false
    }
  }

  function close() {
    open = false
    onClose()
  }

  /** @param {boolean} checked */
  function onRememberViewerChange(checked) {
    updateAppSettings({ rememberViewerDefaults: checked })
    if (checked) {
      persistViewerSettings()
    } else {
      clearPersistedViewerSettings()
    }
  }

  /** @param {boolean} checked */
  function onJobNotificationsChange(checked) {
    updateAppSettings({ jobNotificationsEnabled: checked })
  }

  /** @param {boolean} checked */
  function onUpdateCheckLaunchChange(checked) {
    updateAppSettings({ updateCheckOnLaunch: checked })
  }

  /** @param {'dark' | 'light'} theme */
  function onThemePick(theme) {
    setPreferredTheme(theme)
  }

  /** @param {string | number} raw */
  function onUiScaleChange(raw) {
    const uiScale = clampUiScale(Number(raw) / 100)
    updateAppSettings({ uiScale })
    void applyUiScale(uiScale)
  }

  /** @param {string | number} raw */
  function onTrajLoadAllChange(raw) {
    updateAppSettings({ trajLoadAllGib: clampTrajLoadAllGib(Number(raw)) })
  }

  /** @param {string | number} raw */
  function onTrajStreamCacheChange(raw) {
    updateAppSettings({ trajStreamCacheMib: clampTrajStreamCacheMib(Number(raw)) })
  }

  function onScenePersist() {
    persistViewerSettings()
  }

  /** @param {Record<string, import('../lib/backendApi').DependencyInfo>} dependencies */
  function sortedDependencies(dependencies) {
    return Object.entries(dependencies).sort(([aName, aInfo], [bName, bInfo]) => {
      const groupOrder = { core: 0, md: 1, orientation: 2, gui: 3 }
      const aGroup = groupOrder[aInfo.install_group] ?? 9
      const bGroup = groupOrder[bInfo.install_group] ?? 9
      if (aGroup !== bGroup) return aGroup - bGroup
      return aName.localeCompare(bName)
    })
  }

  /** Packages shown here; OpenMM → MD Engines, MemPrO → External tools. */
  const PYTHON_PKG_EXCLUDE = new Set(['openmm', 'mempro'])

  /** @param {Record<string, import('../lib/backendApi').DependencyInfo>} dependencies */
  function pythonPackageRows(dependencies) {
    return sortedDependencies(dependencies).filter(([name]) => !PYTHON_PKG_EXCLUDE.has(name))
  }

  const EXTERNAL_TOOL_ORDER = ['mempro', 'packmol', 'packmol-memgen', 'ambertools']

  /** @param {string} name */
  function toolDisplayName(name) {
    switch (name) {
      case 'namd':
        return 'NAMD'
      case 'gromacs':
        return 'GROMACS'
      case 'openmm':
        return 'OpenMM'
      case 'amber':
        return 'Amber'
      case 'mempro':
        return 'MemPrO'
      case 'packmol':
        return 'Packmol'
      case 'packmol-memgen':
        return 'packmol-memgen'
      case 'ambertools':
        return 'AmberTools'
      default:
        return name
    }
  }

  /**
   * @param {Array<{ name: string, version?: string|null, path?: string|null, available?: boolean }>|undefined} executables
   * @param {string[]} order
   */
  function orderedToolRows(executables, order) {
    const byName = new Map((executables || []).map((exe) => [exe.name, exe]))
    return order.map((name) => {
      const exe = byName.get(name)
      return {
        name,
        version: exe?.version ?? null,
        path: exe?.path ?? null,
        available: exe?.available ?? false
      }
    })
  }

  /** @param {string | undefined} source */
  function engineSourceLabel(source) {
    switch (source) {
      case 'conda':
        return 'conda'
      case 'path':
        return 'PATH'
      case 'gmxrc':
        return 'GMXRC'
      case 'prefix':
        return 'prefix'
      case 'python':
        return 'Python'
      default:
        return source || '—'
    }
  }

  /** @param {string} group */
  function installGroupLabel(group) {
    switch (group) {
      case 'md':
        return 'MD extra'
      case 'orientation':
        return 'Orientation extra'
      case 'gui':
        return 'GUI'
      default:
        return 'Core'
    }
  }

  async function onCheckForUpdates() {
    if (!window.api?.checkForUpdates) {
      updatesError = 'Update API is not available in this build.'
      return
    }
    updatesChecking = true
    updatesError = null
    updatesMessage = null
    try {
      updatesResult = await window.api.checkForUpdates()
      onUpdatesResult(updatesResult)
      if (updatesResult.error) {
        updatesError = updatesResult.error
        return
      }
      if (!updatesResult.gui.updateAvailable && !updatesResult.gatewizard.updateAvailable) {
        updatesMessage = 'You are up to date.'
      } else {
        const parts = []
        if (updatesResult.gui.updateAvailable) {
          parts.push(`GUI ${updatesResult.remote.gui} available (installed ${updatesResult.local.gui})`)
        }
        if (updatesResult.gatewizard.updateAvailable) {
          parts.push(
            `gatewizard ${updatesResult.remote.gatewizard} available` +
              (updatesResult.local.gatewizard ? ` (installed ${updatesResult.local.gatewizard})` : '')
          )
        }
        updatesMessage = parts.join(' · ')
      }
    } catch (err) {
      updatesResult = null
      updatesError = err instanceof Error ? err.message : 'Failed to check for updates'
    } finally {
      updatesChecking = false
    }
  }

  async function onDownloadGuiUpdate() {
    const url = updatesResult?.gui.downloadUrl || updatesResult?.gui.releasePage || null
    if (!url) {
      updatesError = 'No download URL in the update manifest.'
      return
    }
    if (!window.api?.openExternalUrl) {
      updatesError = `Cannot open links in this build. Copy this URL:\n${url}`
      return
    }
    updatesError = null
    try {
      await window.api.openExternalUrl(url)
      updatesMessage = 'Opened the GUI download in your browser.'
    } catch (err) {
      updatesError =
        err instanceof Error ? err.message : `Could not open browser. Copy this URL:\n${url}`
    }
  }

  async function onUpgradeGatewizard() {
    if (!window.api?.upgradeGatewizard) return
    updatesUpgrading = true
    updatesError = null
    try {
      const installSpec = updatesResult?.gatewizard.installSpec ?? undefined
      const result = await window.api.upgradeGatewizard(installSpec)
      updatesMessage = result.gatewizardVersion
        ? `gatewizard upgraded to ${result.gatewizardVersion}. Backend restarted.`
        : 'gatewizard upgrade finished. Backend restarted.'
      updatesResult = null
      onUpdatesResult(null)
      await loadVersions()
      await onCheckForUpdates()
    } catch (err) {
      updatesError = err instanceof Error ? err.message : 'Failed to upgrade gatewizard'
    } finally {
      updatesUpgrading = false
    }
  }

  const navItems = [
    { id: 'notifications', label: 'Notifications' },
    { id: 'appearance', label: 'Appearance' },
    { id: 'shortcuts', label: 'Shortcuts' },
    { id: 'scene', label: 'Scene defaults' },
    { id: 'visualize', label: 'Visualize' },
    { id: 'clusters', label: 'Clusters' },
    { id: 'versions', label: 'Versions & updates' },
    { id: 'about', label: 'About' }
  ]
</script>

{#if open}
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="settings-title"
    tabindex="-1"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    onmousedown={(e) => {
      if (e.target === e.currentTarget) close()
    }}
  >
    <div
      class="mx-4 flex h-[min(720px,90vh)] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-neutral-300 bg-white text-xs dark:border-neutral-700 dark:bg-neutral-900"
    >
      <div class="border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
        <h2 id="settings-title" class="text-base font-semibold text-neutral-900 dark:text-neutral-100">
          Settings
        </h2>
        <p class="mt-1 text-neutral-500 dark:text-neutral-500">
          Notifications, appearance, scene defaults, Visualize memory, HPC clusters, software versions, and about.
        </p>
      </div>

      <div class="flex min-h-0 flex-1 overflow-hidden">
        <nav
          class="flex w-40 shrink-0 flex-col gap-0.5 border-r border-neutral-200 p-2 dark:border-neutral-800"
          aria-label="Settings sections"
        >
          {#each navItems as item (item.id)}
            <button
              type="button"
              class="relative rounded px-2.5 py-2 text-left text-[11px] transition-colors
                {section === item.id
                  ? 'bg-neutral-200 font-medium text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
                  : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800/80'}"
              onclick={() => {
                section = /** @type {typeof section} */ (item.id)
                if (item.id === 'versions' && !versionsData && !versionsLoading) loadVersions()
              }}
            >
              {item.label}
              {#if item.id === 'versions' && updatesPending}
                <span
                  class="absolute top-2 right-2 size-1.5 rounded-full bg-amber-500"
                  aria-hidden="true"
                ></span>
              {/if}
            </button>
          {/each}
        </nav>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {#if section === 'notifications'}
            <section class="space-y-3">
              <h3 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">Notifications</h3>
              <label class="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  class="mt-0.5"
                  checked={appSettings.jobNotificationsEnabled}
                  onchange={(e) => onJobNotificationsChange(e.currentTarget.checked)}
                />
                <span>
                  <span class="font-medium text-neutral-800 dark:text-neutral-200"
                    >Notify when jobs finish</span
                  >
                  <span class="mt-0.5 block text-neutral-500 dark:text-neutral-400">
                    Show an in-app banner when a job finishes if the window is minimized/unfocused,
                    or if you are on a different sidebar tab than the one that produced the result
                    (for example Analysis finishes while you are on Visualize). System notifications
                    are also attempted when the whole window is away (not reliable under WSL).
                  </span>
                </span>
              </label>
            </section>
          {:else if section === 'appearance'}
            <section class="space-y-5">
              <div class="space-y-3">
                <h3 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">Appearance</h3>
                <p class="text-neutral-500 dark:text-neutral-400">
                  Theme used when the app starts. The sidebar toggle only switches light/dark for the
                  current session and does not change this preference.
                </p>
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="rounded px-3 py-1.5 text-[11px] transition-colors {themeState.preferred === 'dark'
                      ? 'bg-blue-600 text-white'
                      : 'bg-neutral-200 text-neutral-700 hover:bg-neutral-300 dark:bg-neutral-800 dark:text-neutral-300'}"
                    onclick={() => onThemePick('dark')}
                  >
                    Dark
                  </button>
                  <button
                    type="button"
                    class="rounded px-3 py-1.5 text-[11px] transition-colors {themeState.preferred === 'light'
                      ? 'bg-blue-600 text-white'
                      : 'bg-neutral-200 text-neutral-700 hover:bg-neutral-300 dark:bg-neutral-800 dark:text-neutral-300'}"
                    onclick={() => onThemePick('light')}
                  >
                    Light
                  </button>
                </div>
              </div>
              <div class="space-y-2">
                <div class="flex items-baseline justify-between gap-3">
                  <h4 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">UI scale</h4>
                  <span class="tabular-nums text-neutral-600 dark:text-neutral-300"
                    >{Math.round(clampUiScale(appSettings.uiScale) * 100)}%</span
                  >
                </div>
                <p class="text-neutral-500 dark:text-neutral-400">
                  Startup size for the whole app. <kbd class="font-mono text-[10px]">Ctrl+=</kbd> /
                  <kbd class="font-mono text-[10px]">Ctrl+-</kbd> zoom the current session;
                  <kbd class="font-mono text-[10px]">Ctrl+0</kbd> resets to this value.
                </p>
                <input
                  type="range"
                  min="80"
                  max="150"
                  step="5"
                  class="w-full accent-blue-600"
                  value={Math.round(clampUiScale(appSettings.uiScale) * 100)}
                  oninput={(e) => onUiScaleChange(e.currentTarget.value)}
                />
                <div class="flex justify-between text-[10px] text-neutral-500 dark:text-neutral-400">
                  <span>80%</span>
                  <span>150%</span>
                </div>
              </div>
              <div class="space-y-2">
                <h4 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                  Save window image
                </h4>
                <p class="text-neutral-500 dark:text-neutral-400">
                  PNG of the app client only — no host window shadow. Shortcut
                  <kbd class="font-mono text-[10px]">{windowImageShortcut}</kbd>.
                </p>
                <Button size="sm" variant="outline" onclick={onSaveWindowImage}
                  >Save window image…</Button
                >
              </div>
            </section>
          {:else if section === 'shortcuts'}
            <section class="space-y-5">
              <div>
                <h3 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                  Shortcuts
                </h3>
                <p class="mt-1 text-neutral-500 dark:text-neutral-400">
                  Keys that are wired in the app today. They do nothing while you are typing in a
                  field.
                </p>
              </div>
              {#each shortcutGroups as group}
                <div class="space-y-2">
                  <h4 class="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    {group.group}
                  </h4>
                  <ul class="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {#each group.rows as row}
                      <li class="flex items-start justify-between gap-4 py-1.5">
                        <span class="text-neutral-700 dark:text-neutral-300">{row.text}</span>
                        <kbd
                          class="shrink-0 rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-800 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-200"
                          >{row.keys}</kbd
                        >
                      </li>
                    {/each}
                  </ul>
                </div>
              {/each}
            </section>
          {:else if section === 'scene'}
            <section class="space-y-4">
              <div>
                <h3 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                  Scene defaults
                </h3>
                <p class="mt-1 text-neutral-500 dark:text-neutral-400">
                  These are the startup scene defaults. The Visualize sun panel changes the current
                  session only.
                </p>
              </div>
              <label class="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  class="mt-0.5"
                  checked={appSettings.rememberViewerDefaults}
                  onchange={(e) => onRememberViewerChange(e.currentTarget.checked)}
                />
                <span>
                  <span class="font-medium text-neutral-800 dark:text-neutral-200"
                    >Remember scene defaults</span
                  >
                  <span class="mt-0.5 block text-neutral-500 dark:text-neutral-400">
                    When on, values below are saved and restored on the next launch. When off, each
                    launch starts from factory scene settings.
                  </span>
                </span>
              </label>
              <SceneDefaultsForm
                persistOnChange={appSettings.rememberViewerDefaults}
                onPersist={onScenePersist}
              />
            </section>
          {:else if section === 'visualize'}
            <section class="space-y-5">
              <label class="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  class="mt-0.5"
                  checked={appSettings.exactShapes}
                  onchange={(e) => updateAppSettings({ exactShapes: e.currentTarget.checked })}
                />
                <span>
                  <span class="font-medium text-neutral-800 dark:text-neutral-200"
                    >Fast atoms and sticks</span
                  >
                  <span class="mt-0.5 block text-neutral-500 dark:text-neutral-400">
                    Draws spheres and sticks perfectly round at any zoom, and much faster for large
                    systems. Turn it off if they look wrong on this computer's graphics card.
                  </span>
                </span>
              </label>
              <div>
                <h3 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                  Trajectory memory
                </h3>
                <p class="mt-1 text-neutral-500 dark:text-neutral-400">
                  How much of a movie to keep in RAM. Applies the next time you open a trajectory.
                  0 GiB always streams from the disk cache.
                </p>
              </div>
              <div class="space-y-2">
                <div class="flex items-baseline justify-between gap-3">
                  <h4 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                    Load all frames into RAM up to
                  </h4>
                  <span class="tabular-nums text-neutral-600 dark:text-neutral-300"
                    >{clampTrajLoadAllGib(appSettings.trajLoadAllGib) === 0
                      ? 'Always stream'
                      : `${clampTrajLoadAllGib(appSettings.trajLoadAllGib)} GiB`}</span
                  >
                </div>
                <input
                  type="range"
                  min={TRAJ_LOAD_ALL_GIB_MIN}
                  max={TRAJ_LOAD_ALL_GIB_MAX}
                  step="0.5"
                  class="w-full accent-blue-600"
                  value={clampTrajLoadAllGib(appSettings.trajLoadAllGib)}
                  oninput={(e) => onTrajLoadAllChange(e.currentTarget.value)}
                />
                <div class="flex justify-between text-[10px] text-neutral-500 dark:text-neutral-400">
                  <span>Stream</span>
                  <span>16 GiB</span>
                </div>
              </div>
              <div class="space-y-2">
                <div class="flex items-baseline justify-between gap-3">
                  <h4 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                    Streaming cache
                  </h4>
                  <span class="tabular-nums text-neutral-600 dark:text-neutral-300"
                    >{clampTrajStreamCacheMib(appSettings.trajStreamCacheMib)} MiB</span
                  >
                </div>
                <p class="text-neutral-500 dark:text-neutral-400">
                  How many recent frames to keep when the movie is larger than the load-all limit.
                </p>
                <input
                  type="range"
                  min={TRAJ_STREAM_CACHE_MIB_MIN}
                  max={TRAJ_STREAM_CACHE_MIB_MAX}
                  step="64"
                  class="w-full accent-blue-600"
                  value={clampTrajStreamCacheMib(appSettings.trajStreamCacheMib)}
                  oninput={(e) => onTrajStreamCacheChange(e.currentTarget.value)}
                />
                <div class="flex justify-between text-[10px] text-neutral-500 dark:text-neutral-400">
                  <span>64 MiB</span>
                  <span>2 GiB</span>
                </div>
              </div>
            </section>
          {:else if section === 'clusters'}
            <ClusterSettingsPanel />
          {:else if section === 'versions'}
            <section class="space-y-4">
              <div>
                <h3 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                  Versions & updates
                </h3>
                <p class="mt-1 text-neutral-500 dark:text-neutral-400">
                  Record these versions for reproducibility, compatibility checks, or citations.
                </p>
              </div>

              <label class="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  class="mt-0.5"
                  checked={appSettings.updateCheckOnLaunch}
                  onchange={(e) => onUpdateCheckLaunchChange(e.currentTarget.checked)}
                />
                <span>
                  <span class="font-medium text-neutral-800 dark:text-neutral-200"
                    >Check for updates on launch</span
                  >
                  <span class="mt-0.5 block text-neutral-500 dark:text-neutral-400">
                    Quietly compare installed GUI and API versions with the public manifest when the
                    app starts.
                  </span>
                </span>
              </label>

              {#if versionsLoading}
                <div class="flex items-center justify-center gap-2 py-8 text-neutral-500 dark:text-neutral-400">
                  <Spinner />
                  Loading dependency versions...
                </div>
              {:else if versionsError}
                <p class="gw-notice gw-notice-error p-3">
                  {versionsError}
                </p>
              {:else if versionsData}
                <div class="space-y-4">
                  <div class="grid grid-cols-2 gap-2 md:grid-cols-3">
                    <div class="rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
                      <p class="text-neutral-500">GUI</p>
                      <p class="font-semibold text-neutral-800 dark:text-neutral-200">{pkg.version}</p>
                    </div>
                    {#if versionsData.platform?.python_version}
                      <div class="rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
                        <p class="text-neutral-500">Python</p>
                        <p class="font-semibold text-neutral-800 dark:text-neutral-200">
                          {versionsData.platform.python_version}
                        </p>
                      </div>
                    {/if}
                    {#if versionsData.platform?.platform}
                      <div
                        class="rounded-md border border-neutral-200 p-2 md:col-span-1 dark:border-neutral-800"
                      >
                        <p class="text-neutral-500">Platform</p>
                        <p
                          class="truncate font-semibold text-neutral-800 dark:text-neutral-200"
                          title={versionsData.platform.platform}
                        >
                          {versionsData.platform.platform}
                        </p>
                      </div>
                    {/if}
                    {#if installFootprint?.wsl}
                      <div class="rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
                        <p class="text-neutral-500">WSL</p>
                        <p class="font-semibold text-neutral-800 dark:text-neutral-200">
                          {installFootprint.wsl.version ?? '—'}
                        </p>
                        {#if installFootprint.wsl.distro}
                          <p
                            class="truncate text-neutral-500"
                            title={installFootprint.wsl.distro}
                          >
                            {installFootprint.wsl.distro}
                          </p>
                        {/if}
                      </div>
                    {/if}
                    {#if installFootprint?.appLabel}
                      <div class="rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
                        <p class="text-neutral-500">App</p>
                        <p class="font-semibold text-neutral-800 dark:text-neutral-200">
                          {installFootprint.appLabel}
                        </p>
                      </div>
                    {/if}
                    {#if installFootprint?.runtimeKnown || installFootprint?.runtimeLabel}
                      <div
                        class="rounded-md border border-neutral-200 p-2 dark:border-neutral-800"
                        title={installFootprint.runtimePath || ''}
                      >
                        <p class="text-neutral-500">Python environment</p>
                        <p class="font-semibold text-neutral-800 dark:text-neutral-200">
                          {installFootprint.runtimeLabel ?? 'not installed'}
                        </p>
                      </div>
                    {/if}
                  </div>

                  <div>
                    <h4 class="mb-2 font-semibold text-neutral-700 dark:text-neutral-300">
                      External Python Packages
                    </h4>
                    <div
                      class="overflow-hidden rounded-md border border-neutral-200 dark:border-neutral-800"
                    >
                      <table class="w-full">
                        <thead
                          class="bg-neutral-100 text-neutral-500 dark:bg-neutral-950 dark:text-neutral-500"
                        >
                          <tr>
                            <th class="px-3 py-2 text-left font-medium">Package</th>
                            <th class="px-3 py-2 text-left font-medium">Version</th>
                            <th class="px-3 py-2 text-left font-medium">Install set</th>
                            <th class="px-3 py-2 text-left font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody class="divide-y divide-neutral-200 dark:divide-neutral-800">
                          {#each pythonPackageRows(versionsData.dependencies) as [name, info] (name)}
                            <tr>
                              <td class="px-3 py-2 font-medium text-neutral-800 dark:text-neutral-200"
                                >{name}</td
                              >
                              <td class="px-3 py-2 font-mono text-neutral-600 dark:text-neutral-300">
                                {info.version ?? '—'}
                              </td>
                              <td class="px-3 py-2 text-neutral-400">
                                {installGroupLabel(info.install_group ?? 'core')}
                              </td>
                              <td class="px-3 py-2">
                                {#if info.available}
                                  <span class="text-green-400">installed</span>
                                {:else}
                                  <span class="text-neutral-500">not installed</span>
                                {/if}
                              </td>
                            </tr>
                          {/each}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div>
                    <h4 class="mb-2 font-semibold text-neutral-700 dark:text-neutral-300">
                      External tools
                    </h4>
                    <p class="mb-2 text-neutral-500 dark:text-neutral-400">
                      Orientation and system-building CLIs (MemPrO, Packmol, AmberTools).
                    </p>
                    <div
                      class="overflow-hidden rounded-md border border-neutral-200 dark:border-neutral-800"
                    >
                      <table class="w-full">
                        <thead
                          class="bg-neutral-100 text-neutral-500 dark:bg-neutral-950 dark:text-neutral-500"
                        >
                          <tr>
                            <th class="px-3 py-2 text-left font-medium">Tool</th>
                            <th class="px-3 py-2 text-left font-medium">Version</th>
                            <th class="px-3 py-2 text-left font-medium">Path</th>
                          </tr>
                        </thead>
                        <tbody class="divide-y divide-neutral-200 dark:divide-neutral-800">
                          {#each orderedToolRows(versionsData.executables, EXTERNAL_TOOL_ORDER) as tool (tool.name)}
                            <tr>
                              <td
                                class="px-3 py-2 font-medium text-neutral-800 dark:text-neutral-200"
                              >
                                {toolDisplayName(tool.name)}
                              </td>
                              <td class="px-3 py-2 font-mono text-neutral-600 dark:text-neutral-300">
                                {tool.version ?? '—'}
                              </td>
                              <td
                                class="max-w-48 truncate px-3 py-2 text-neutral-500"
                                title={tool.path ?? ''}
                              >
                                {tool.path ?? '—'}
                              </td>
                            </tr>
                          {/each}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div>
                    <h4 class="mb-2 font-semibold text-neutral-700 dark:text-neutral-300">
                      MD Engines
                    </h4>
                    <p class="mb-2 text-neutral-500 dark:text-neutral-400">
                      All NAMD / GROMACS / OpenMM installs found on this machine (same scan as
                      Equilibration).
                    </p>
                    <div
                      class="overflow-hidden rounded-md border border-neutral-200 dark:border-neutral-800"
                    >
                      <table class="w-full">
                        <thead
                          class="bg-neutral-100 text-neutral-500 dark:bg-neutral-950 dark:text-neutral-500"
                        >
                          <tr>
                            <th class="px-3 py-2 text-left font-medium">Engine</th>
                            <th class="px-3 py-2 text-left font-medium">Version</th>
                            <th class="px-3 py-2 text-left font-medium">Variant</th>
                            <th class="px-3 py-2 text-left font-medium">Source</th>
                            <th class="px-3 py-2 text-left font-medium">Path</th>
                          </tr>
                        </thead>
                        <tbody class="divide-y divide-neutral-200 dark:divide-neutral-800">
                          {#each mdEngineCandidates as row (row.id)}
                            <tr>
                              <td
                                class="px-3 py-2 font-medium text-neutral-800 dark:text-neutral-200"
                              >
                                {toolDisplayName(row.engine)}
                              </td>
                              <td class="px-3 py-2 font-mono text-neutral-600 dark:text-neutral-300">
                                {row.version ?? '—'}
                              </td>
                              <td class="px-3 py-2 font-mono text-neutral-600 dark:text-neutral-300">
                                {row.variant ?? '—'}
                              </td>
                              <td class="px-3 py-2 text-neutral-400">
                                {engineSourceLabel(row.source)}
                              </td>
                              <td
                                class="max-w-56 truncate px-3 py-2 text-neutral-500"
                                title={row.gmxrc
                                  ? `${row.executable || ''} (GMXRC: ${row.gmxrc})`
                                  : row.executable || row.label}
                              >
                                {row.executable || '—'}
                              </td>
                            </tr>
                          {/each}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              {/if}

              <div class="space-y-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
                {#if updatesMessage}
                  <p class="gw-notice gw-notice-success">
                    {updatesMessage}
                  </p>
                {/if}
                {#if updatesError}
                  <p class="gw-notice gw-notice-error">
                    {updatesError}
                  </p>
                {/if}
                <div class="flex flex-wrap gap-2">
                  <Button
                    className="min-w-[8rem] flex-1"
                    disabled={updatesChecking || updatesUpgrading}
                    onclick={onCheckForUpdates}
                  >
                    {#if updatesChecking}
                      <Spinner className="mr-1.5" />
                      Checking...
                    {:else}
                      Check for updates
                    {/if}
                  </Button>
                  {#if updatesResult?.gui.updateAvailable}
                    <Button className="min-w-[8rem] flex-1" variant="outline" onclick={onDownloadGuiUpdate}>
                      Download GUI
                    </Button>
                  {/if}
                  {#if updatesResult?.gatewizard.updateAvailable}
                    <Button
                      className="min-w-[8rem] flex-1"
                      variant="outline"
                      disabled={updatesUpgrading}
                      onclick={onUpgradeGatewizard}
                    >
                      {#if updatesUpgrading}
                        <Spinner className="mr-1.5" />
                        Updating API...
                      {:else}
                        Update API
                      {/if}
                    </Button>
                  {/if}
                </div>
                {#if updatesResult?.gui.updateAvailable && (updatesResult.gui.downloadUrl || updatesResult.gui.releasePage)}
                  <p class="break-all font-mono text-[10px] text-neutral-600 dark:text-neutral-400">
                    {updatesResult.gui.downloadUrl || updatesResult.gui.releasePage}
                  </p>
                {/if}
                <p class="text-center text-[10px] text-neutral-600">
                  Compares installed versions with the public update manifest on GitHub.
                </p>
              </div>
            </section>
          {:else if section === 'about'}
            <section class="space-y-4">
              <div>
                <h3 class="text-sm font-semibold text-neutral-800 dark:text-neutral-200">About</h3>
                <p class="mt-1 text-neutral-500 dark:text-neutral-400">
                  Desktop application for membrane-protein preparation, system building, equilibration setup, analysis, and
                  visualization. Built on the GateWizard Python API.
                </p>
              </div>

              <div>
                <h4 class="font-medium text-neutral-800 dark:text-neutral-200">
                  Authors and contributors
                </h4>
                <ul class="mt-1.5 list-inside list-disc space-y-0.5 text-neutral-600 dark:text-neutral-400">
                  {#each ABOUT_AUTHORS as name (name)}
                    <li>{name}</li>
                  {/each}
                </ul>
              </div>

              <div>
                <h4 class="font-medium text-neutral-800 dark:text-neutral-200">License</h4>
                <p class="mt-1 text-neutral-500 dark:text-neutral-400">MIT</p>
              </div>

              <div>
                <h4 class="font-medium text-neutral-800 dark:text-neutral-200">Links</h4>
                <ul class="mt-1.5 space-y-1">
                  <li>
                    <button
                      type="button"
                      class="text-blue-600 hover:underline dark:text-blue-400"
                      onclick={() => openAboutLink('https://github.com/franciscoadasme/gatewizard-gui')}
                    >
                      GUI repository
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      class="text-blue-600 hover:underline dark:text-blue-400"
                      onclick={() => openAboutLink('https://github.com/maurobedoya/gatewizard')}
                    >
                      API repository
                    </button>
                  </li>
                </ul>
              </div>

              <p class="text-neutral-500 dark:text-neutral-500">
                GUI v{pkg.version}{#if versionsData?.dependencies?.gatewizard?.version}
                  · API v{versionsData.dependencies.gatewizard.version}{/if}
              </p>
            </section>
          {/if}
        </div>
      </div>

      <div class="flex justify-end border-t border-neutral-200 px-5 py-3 dark:border-neutral-800">
        <Button onclick={close}>Close</Button>
      </div>
    </div>
  </div>
{/if}
