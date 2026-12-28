/**
 * Saves / restores global scene lighting when Goodsell views request flat lighting.
 * In-memory only — does not write localStorage (defaults are owned by Settings).
 */
import { DEFAULT_VIEWER_SETTINGS, viewerSettings } from './viewerSettings.svelte.js'
import { isGoodsellMaterial } from './colorSchemes.js'

/** Whether flat Goodsell lighting is currently applied to the scene. */
export const goodsellLightingState = $state({ active: false })

/** @type {null | {
 *   ambientIntensity: number,
 *   ambientColor: string,
 *   hemisphereIntensity: number,
 *   hemisphereSky: string,
 *   hemisphereGround: string,
 *   lightMode: 'camera' | 'world',
 *   directionalLights: Array<{ enabled: boolean, position: [number, number, number], intensity: number, color: string }>
 * }} */
let savedLightingSnapshot = null

function snapshotLighting() {
  return {
    ambientIntensity: viewerSettings.ambientIntensity,
    ambientColor: viewerSettings.ambientColor || '#ffffff',
    hemisphereIntensity: viewerSettings.hemisphereIntensity,
    hemisphereSky: viewerSettings.hemisphereSky,
    hemisphereGround: viewerSettings.hemisphereGround,
    lightMode: viewerSettings.lightMode === 'world' ? 'world' : 'camera',
    directionalLights: viewerSettings.directionalLights.map((l) => ({
      enabled: l.enabled,
      position: /** @type {[number, number, number]} */ ([...l.position]),
      intensity: l.intensity,
      color: l.color || '#ffffff'
    }))
  }
}

function applyFlatLighting() {
  viewerSettings.ambientIntensity = 0.88
  viewerSettings.ambientColor = '#ffffff'
  viewerSettings.hemisphereIntensity = 0.42
  viewerSettings.hemisphereSky = '#ffffff'
  viewerSettings.hemisphereGround = '#d8dce8'
  viewerSettings.directionalLights = viewerSettings.directionalLights.map((l) => ({
    enabled: l.enabled,
    position: /** @type {[number, number, number]} */ ([...l.position]),
    intensity: l.enabled ? Math.min(l.intensity, 0.12) : l.intensity,
    color: l.color || '#ffffff'
  }))
}

function restoreLighting() {
  if (!savedLightingSnapshot) return
  viewerSettings.ambientIntensity = savedLightingSnapshot.ambientIntensity
  viewerSettings.ambientColor = savedLightingSnapshot.ambientColor
  viewerSettings.hemisphereIntensity = savedLightingSnapshot.hemisphereIntensity
  viewerSettings.hemisphereSky = savedLightingSnapshot.hemisphereSky
  viewerSettings.hemisphereGround = savedLightingSnapshot.hemisphereGround
  viewerSettings.lightMode = savedLightingSnapshot.lightMode
  viewerSettings.directionalLights = savedLightingSnapshot.directionalLights.map((l) => ({
    enabled: l.enabled,
    position: /** @type {[number, number, number]} */ ([...l.position]),
    intensity: l.intensity,
    color: l.color || '#ffffff'
  }))
  savedLightingSnapshot = null
}

/**
 * A preset, saved view or keyframe set the lighting itself. Keep that lighting
 * and record whether it belongs to Goodsell views.
 * @param {boolean} active
 */
export function adoptExplicitSceneLighting(active) {
  if (active) {
    if (!savedLightingSnapshot) {
      savedLightingSnapshot = {
        ambientIntensity: DEFAULT_VIEWER_SETTINGS.ambientIntensity,
        ambientColor: DEFAULT_VIEWER_SETTINGS.ambientColor,
        hemisphereIntensity: DEFAULT_VIEWER_SETTINGS.hemisphereIntensity,
        hemisphereSky: DEFAULT_VIEWER_SETTINGS.hemisphereSky,
        hemisphereGround: DEFAULT_VIEWER_SETTINGS.hemisphereGround,
        lightMode: DEFAULT_VIEWER_SETTINGS.lightMode,
        directionalLights: DEFAULT_VIEWER_SETTINGS.directionalLights.map((l) => ({
          enabled: l.enabled,
          position: /** @type {[number, number, number]} */ ([...l.position]),
          intensity: l.intensity,
          color: l.color
        }))
      }
    }
  } else {
    savedLightingSnapshot = null
  }
  if (goodsellLightingState.active !== active) goodsellLightingState.active = active
}

/**
 * @param {any[]} views
 * @param {Record<string, unknown> | null | undefined} scene
 */
export function adoptSceneLightingForViews(views, scene) {
  if (!scene || !Object.keys(scene).length) return
  adoptExplicitSceneLighting(
    views.some(
      (v) =>
        v &&
        v.visible !== false &&
        isGoodsellMaterial(v.material) &&
        v.material.useGoodsellLighting !== false
    )
  )
}

/** @param {boolean} active */
export function syncGoodsellSceneLighting(active) {
  if (active) {
    if (!goodsellLightingState.active) {
      savedLightingSnapshot = snapshotLighting()
      applyFlatLighting()
      goodsellLightingState.active = true
    }
  } else if (goodsellLightingState.active) {
    restoreLighting()
    goodsellLightingState.active = false
  }
}
