import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  centerSizeInMonitorWorkArea,
  computeDipToX11Scale,
  dipPointToX11,
  dipUnionSize,
  maximizeBoundsFromWindowsLayout,
  monitorFromPoint,
  workAreaToX11,
  x11PointToDip,
  x11UnionSize
} from './window-work-area-scale.js'

/** Dual 1920×1080 at 100% — secondary left of primary. */
function layout100Dual() {
  return {
    originX: -1920,
    originY: 0,
    anchorX: 960,
    anchorY: 516,
    monitors: [
      {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        workX: 0,
        workY: 0,
        workWidth: 1920,
        workHeight: 1032,
        primary: true
      },
      {
        x: -1920,
        y: 0,
        width: 1920,
        height: 1080,
        workX: -1920,
        workY: 0,
        workWidth: 1920,
        workHeight: 1080,
        primary: false
      }
    ]
  }
}

/** Dual 1920×1080 at 125% DIP — secondary left of primary. */
function layout125Dual() {
  return {
    originX: -1536,
    originY: 0,
    anchorX: 622,
    anchorY: 368,
    monitors: [
      {
        x: 0,
        y: 0,
        width: 1536,
        height: 864,
        workX: 0,
        workY: 0,
        workWidth: 1536,
        workHeight: 816,
        primary: true
      },
      {
        x: -1536,
        y: 0,
        width: 1536,
        height: 864,
        workX: -1536,
        workY: 0,
        workWidth: 1536,
        workHeight: 864,
        primary: false
      }
    ]
  }
}

/** Single 1920×1080 at 125% DIP. */
function layout125Single() {
  return {
    originX: 0,
    originY: 0,
    anchorX: 768,
    anchorY: 432,
    monitors: [
      {
        x: 0,
        y: 0,
        width: 1536,
        height: 864,
        workX: 0,
        workY: 0,
        workWidth: 1536,
        workHeight: 816,
        primary: true
      }
    ]
  }
}

test('100% dual: DIP and X11 unions match → scale 1', () => {
  const layout = layout100Dual()
  const dip = dipUnionSize(layout)
  assert.equal(dip.width, 3840)
  assert.equal(dip.height, 1080)
  const { sx, sy } = computeDipToX11Scale(layout, 3840, 1080)
  assert.equal(sx, 1)
  assert.equal(sy, 1)
})

test('100% dual: place and maximize match unscaled formulas', () => {
  const layout = layout100Dual()
  const { sx, sy } = computeDipToX11Scale(layout, 3840, 1080)
  const mon = monitorFromPoint(layout, layout.anchorX, layout.anchorY)
  assert.equal(mon.primary, true)

  const placed = centerSizeInMonitorWorkArea(layout, mon, 480, 480, sx, sy)
  // Primary is on the right of the virtual screen (X11 x starts at 1920).
  assert.equal(placed.x, 2640)
  assert.equal(placed.y, 276)
  assert.equal(placed.width, 480)
  assert.equal(placed.height, 480)

  const maxed = maximizeBoundsFromWindowsLayout(
    layout,
    { x: placed.x, y: placed.y, width: 900, height: 670 },
    sx,
    sy
  )
  assert.equal(maxed.x, 1920)
  assert.equal(maxed.y, 0)
  assert.equal(maxed.width, 1920)
  assert.equal(maxed.height, 1032)
})

test('125% single: maximize fills physical work area', () => {
  const layout = layout125Single()
  const { sx, sy } = computeDipToX11Scale(layout, 1920, 1080)
  assert.equal(sx, 1.25)
  assert.equal(sy, 1.25)

  const maxed = maximizeBoundsFromWindowsLayout(
    layout,
    { x: 100, y: 100, width: 900, height: 670 },
    sx,
    sy
  )
  assert.equal(maxed.x, 0)
  assert.equal(maxed.y, 0)
  assert.equal(maxed.width, 1920)
  assert.equal(maxed.height, 1020)
})

test('125% dual: splash centers on primary half, not the bezel', () => {
  const layout = layout125Dual()
  const { sx, sy } = computeDipToX11Scale(layout, 3840, 1080)
  assert.equal(sx, 1.25)
  assert.equal(sy, 1.25)

  const mon = monitorFromPoint(layout, layout.anchorX, layout.anchorY)
  assert.equal(mon.primary, true)

  const placed = centerSizeInMonitorWorkArea(layout, mon, 480, 480, sx, sy)
  // Old bug: X11 x ≈ 2064 (near bezel). Fixed: center of primary work in X11.
  // Primary work X11: x=1920, width=1920 → center window at 1920 + (1920-480)/2 = 2640
  assert.equal(placed.x, 2640)
  assert.ok(placed.x > 1920, 'splash must sit on the primary half')
  assert.ok(placed.x + placed.width <= 3840)

  const work = workAreaToX11(mon, layout, sx, sy)
  assert.equal(work.x, 1920)
  assert.equal(work.width, 1920)
  assert.equal(work.height, 1020)
})

test('125% dual: secondary launch stays on the left monitor', () => {
  const layout = layout125Dual()
  layout.anchorX = -768
  layout.anchorY = 432
  const { sx, sy } = computeDipToX11Scale(layout, 3840, 1080)
  const mon = monitorFromPoint(layout, layout.anchorX, layout.anchorY)
  assert.equal(mon.primary, false)

  const placed = centerSizeInMonitorWorkArea(layout, mon, 480, 480, sx, sy)
  assert.equal(placed.x, 720)
  assert.ok(placed.x + placed.width <= 1920)

  const maxed = maximizeBoundsFromWindowsLayout(
    layout,
    { x: placed.x, y: placed.y, width: 900, height: 670 },
    sx,
    sy
  )
  assert.equal(maxed.x, 0)
  assert.equal(maxed.width, 1920)
  // Full-bleed work area reserves 48 DIP (~60 X11 px) for a possible taskbar.
  assert.equal(maxed.height, 1020)
})

test('DIP ↔ X11 round-trip', () => {
  const layout = layout125Dual()
  const sx = 1.25
  const sy = 1.25
  const x11 = dipPointToX11(layout, 0, 0, sx, sy)
  assert.equal(x11.x, 1920)
  assert.equal(x11.y, 0)
  const dip = x11PointToDip(layout, x11.x, x11.y, sx, sy)
  assert.equal(dip.x, 0)
  assert.equal(dip.y, 0)
})

test('x11UnionSize covers one wide WSLg display', () => {
  const union = x11UnionSize([{ bounds: { x: 0, y: 0, width: 3840, height: 1080 } }])
  assert.equal(union.width, 3840)
  assert.equal(union.height, 1080)
})

test('computeDipToX11Scale clamps nonsense', () => {
  const layout = layout125Single()
  assert.deepEqual(computeDipToX11Scale(layout, 0, 0), { sx: 1, sy: 1 })
  assert.deepEqual(computeDipToX11Scale(layout, 20000, 1080), { sx: 1, sy: 1.25 })
})
