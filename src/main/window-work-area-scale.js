/**
 * Pure DIP ↔ X11 helpers for WSL window placement.
 * Kept free of Electron so unit tests can import them under plain Node.
 */

export const MIN_WINDOW_WIDTH = 640
export const MIN_WINDOW_HEIGHT = 480

/**
 * @typedef {{ x: number, y: number, width: number, height: number, workX: number, workY: number, workWidth: number, workHeight: number, primary: boolean }} WinMonitor
 * @typedef {{ monitors: WinMonitor[], anchorX: number, anchorY: number, originX: number, originY: number }} WinLayout
 * @typedef {{ sx: number, sy: number }} DipToX11Scale
 */

/**
 * @param {WinLayout} layout
 * @param {number} ax DIP x
 * @param {number} ay DIP y
 * @returns {WinMonitor}
 */
export function monitorFromPoint(layout, ax, ay) {
  const hit = layout.monitors.find(
    (m) => ax >= m.x && ax < m.x + m.width && ay >= m.y && ay < m.y + m.height
  )
  return hit || layout.monitors.find((m) => m.primary) || layout.monitors[0]
}

/**
 * @param {WinLayout} layout
 * @returns {{ width: number, height: number }}
 */
export function dipUnionSize(layout) {
  const maxX = Math.max(...layout.monitors.map((m) => m.x + m.width))
  const maxY = Math.max(...layout.monitors.map((m) => m.y + m.height))
  return {
    width: maxX - layout.originX,
    height: maxY - layout.originY
  }
}

/**
 * @param {{ bounds: { x: number, y: number, width: number, height: number } }[]} displays
 * @returns {{ width: number, height: number }}
 */
export function x11UnionSize(displays) {
  if (!displays?.length) return { width: 0, height: 0 }
  const minX = Math.min(...displays.map((d) => d.bounds.x))
  const minY = Math.min(...displays.map((d) => d.bounds.y))
  const maxX = Math.max(...displays.map((d) => d.bounds.x + d.bounds.width))
  const maxY = Math.max(...displays.map((d) => d.bounds.y + d.bounds.height))
  return { width: maxX - minX, height: maxY - minY }
}

/**
 * @param {WinLayout} layout
 * @param {number} x11W
 * @param {number} x11H
 * @returns {DipToX11Scale}
 */
export function computeDipToX11Scale(layout, x11W, x11H) {
  const dip = dipUnionSize(layout)
  let sx = dip.width > 0 && x11W > 0 ? x11W / dip.width : 1
  let sy = dip.height > 0 && x11H > 0 ? x11H / dip.height : 1
  if (!Number.isFinite(sx) || sx < 0.5 || sx > 4) sx = 1
  if (!Number.isFinite(sy) || sy < 0.5 || sy > 4) sy = 1
  return { sx, sy }
}

/**
 * @param {WinLayout} layout
 * @param {number} x DIP
 * @param {number} y DIP
 * @param {number} sx
 * @param {number} sy
 * @returns {{ x: number, y: number }}
 */
export function dipPointToX11(layout, x, y, sx, sy) {
  return {
    x: (x - layout.originX) * sx,
    y: (y - layout.originY) * sy
  }
}

/**
 * @param {WinLayout} layout
 * @param {number} x X11
 * @param {number} y X11
 * @param {number} sx
 * @param {number} sy
 * @returns {{ x: number, y: number }}
 */
export function x11PointToDip(layout, x, y, sx, sy) {
  const safeSx = sx || 1
  const safeSy = sy || 1
  return {
    x: x / safeSx + layout.originX,
    y: y / safeSy + layout.originY
  }
}

/**
 * @param {WinMonitor} mon
 * @param {WinLayout} layout
 * @param {number} sx
 * @param {number} sy
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
export function workAreaToX11(mon, layout, sx, sy) {
  const origin = dipPointToX11(layout, mon.workX, mon.workY, sx, sy)
  return {
    x: origin.x,
    y: origin.y,
    width: mon.workWidth * sx,
    height: mon.workHeight * sy
  }
}

/**
 * @param {WinLayout} layout
 * @param {WinMonitor} mon
 * @param {number} width X11 pixels
 * @param {number} height X11 pixels
 * @param {number} sx
 * @param {number} sy
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
export function centerSizeInMonitorWorkArea(layout, mon, width, height, sx, sy) {
  const work = workAreaToX11(mon, layout, sx, sy)
  return {
    x: Math.round(work.x + (work.width - width) / 2),
    y: Math.round(work.y + (work.height - height) / 2),
    width,
    height
  }
}

/**
 * @param {WinLayout} layout
 * @param {{ x: number, y: number, width: number, height: number }} winBoundsX11
 * @param {number} sx
 * @param {number} sy
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
export function maximizeBoundsFromWindowsLayout(layout, winBoundsX11, sx, sy) {
  const centerDip = x11PointToDip(
    layout,
    winBoundsX11.x + winBoundsX11.width / 2,
    winBoundsX11.y + winBoundsX11.height / 2,
    sx,
    sy
  )
  const mon = monitorFromPoint(layout, centerDip.x, centerDip.y)
  const insetLeft = mon.workX - mon.x
  const insetTop = mon.workY - mon.y
  const insetRight = mon.x + mon.width - (mon.workX + mon.workWidth)
  const insetBottom = mon.y + mon.height - (mon.workY + mon.workHeight)
  const workAreaLooksFull =
    insetLeft < 4 && insetTop < 4 && insetRight < 4 && insetBottom < 4

  let workY = mon.workY
  let workH = mon.workHeight
  if (workAreaLooksFull) {
    const reserveDip = 48
    workH = Math.max(MIN_WINDOW_HEIGHT / sy, mon.height - reserveDip)
  }

  const origin = dipPointToX11(layout, mon.workX, workY, sx, sy)
  return {
    x: Math.round(origin.x),
    y: Math.round(origin.y),
    width: Math.max(MIN_WINDOW_WIDTH, Math.round(mon.workWidth * sx)),
    height: Math.max(MIN_WINDOW_HEIGHT, Math.round(workH * sy))
  }
}
