'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Camera, Download, Eye, RotateCcw, Table as TableIcon, X } from 'lucide-react'
import type { GlobalSettings, RunResult, Scenario } from '@/lib/projection'
import { formatCurrency } from './interactive-fan-chart'

export type ThreeViewerMode = 'surface' | 'ribbons' | 'forest'

interface ThreeViewerProps {
  open: boolean
  initialMode?: ThreeViewerMode
  runResult: RunResult
  scenarios: Scenario[]
  activeScenarioId: string
  adjusted: boolean
  settings: GlobalSettings
  currency: string
  onClose: () => void
}

const SCENARIO_HEX = [0x0ea5e9, 0x10b981, 0xf59e0b, 0xa855f7, 0xf43f5e]

function parseHashViewerState(): Partial<{ mode: ThreeViewerMode; logZ: boolean }> {
  if (typeof window === 'undefined') return {}
  const m = window.location.hash.match(/#v3=([^&]+)/)
  if (!m) return {}
  try {
    const raw = decodeURIComponent(m[1])
    const [modePart, logPart] = raw.split('|')
    const mode: ThreeViewerMode =
      modePart === 'ribbons' || modePart === 'forest' || modePart === 'surface' ? modePart : 'surface'
    return { mode, logZ: logPart === '1' }
  } catch {
    return {}
  }
}

export function ThreeViewer({
  open,
  initialMode = 'surface',
  runResult,
  scenarios,
  activeScenarioId,
  adjusted,
  settings,
  currency,
  onClose,
}: ThreeViewerProps) {
  const hashInit = useMemo(() => parseHashViewerState(), [])
  const [mode, setMode] = useState<ThreeViewerMode>(hashInit.mode ?? initialMode)
  const [logScale, setLogScale] = useState<boolean>(hashInit.logZ ?? false)
  const [viewAdjusted, setViewAdjusted] = useState<boolean>(adjusted)
  const [showTable, setShowTable] = useState(false)
  const [webglError, setWebglError] = useState<string | null>(null)
  const [contextLost, setContextLost] = useState(false)
  const [hudInfo, setHudInfo] = useState<string>('Drag to orbit · Scroll to zoom · WASD/Arrows move camera · Hover surface to inspect')
  const [qualityDegraded, setQualityDegraded] = useState(false)

  const mountRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)

  const activeScenario = scenarios.find(s => s.id === activeScenarioId) ?? scenarios[0]
  const activeResult = runResult.scenarios.find(s => s.scenarioId === activeScenario.id) ?? runResult.scenarios[0]

  // Sync open initialMode when re-opened
  useEffect(() => {
    if (open && initialMode) setMode(initialMode)
  }, [open, initialMode])

  // Sync URL hash state cleanly
  useEffect(() => {
    if (!open || typeof window === 'undefined') return
    const nextHash = `#v3=${mode}|${logScale ? '1' : '0'}`
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`)
    }
  }, [open, mode, logScale])

  // Keyboard Escape & WASD / Arrow shortcuts
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      const cam = cameraRef.current
      const ctrl = controlsRef.current
      if (!cam || !ctrl) return

      const step = 1.1
      if (e.key === 'w' || e.key === 'W' || e.key === 'ArrowUp') {
        cam.position.z -= step
        ctrl.target.z -= step * 0.5
      } else if (e.key === 's' || e.key === 'S' || e.key === 'ArrowDown') {
        cam.position.z += step
        ctrl.target.z += step * 0.5
      } else if (e.key === 'a' || e.key === 'A' || e.key === 'ArrowLeft') {
        cam.position.x -= step
        ctrl.target.x -= step * 0.5
      } else if (e.key === 'd' || e.key === 'D' || e.key === 'ArrowRight') {
        cam.position.x += step
        ctrl.target.x += step * 0.5
      } else if (e.key === 'r' || e.key === 'R') {
        cam.position.set(16, 13, 18)
        ctrl.target.set(0, 2, 0)
      }
      ctrl.update()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const applyCameraPreset = (preset: 'overview' | 'side' | 'terminal' | 'top') => {
    const cam = cameraRef.current
    const ctrl = controlsRef.current
    if (!cam || !ctrl) return
    if (preset === 'overview') {
      cam.position.set(16, 13, 18)
      ctrl.target.set(0, 2, 0)
    } else if (preset === 'side') {
      cam.position.set(0, 5, 24)
      ctrl.target.set(0, 3, 0)
    } else if (preset === 'terminal') {
      cam.position.set(22, 6, 0)
      ctrl.target.set(6, 3, 0)
    } else if (preset === 'top') {
      cam.position.set(0.01, 26, 0.01)
      ctrl.target.set(0, 0, 0)
    }
    ctrl.update()
  }

  const handleSnapshot = () => {
    const renderer = rendererRef.current
    if (!renderer) return
    try {
      const url = renderer.domElement.toDataURL('image/png')
      const a = document.createElement('a')
      a.href = url
      a.download = `pathwise_3d_${mode}.png`
      a.click()
    } catch {}
  }

  // Build & manage Three.js Scene
  useEffect(() => {
    if (!open || !mountRef.current || !activeResult) return

    const container = mountRef.current
    const testCanvas = document.createElement('canvas')
    const gl = testCanvas.getContext('webgl2')
    if (!gl) {
      setWebglError('WebGL2 is unavailable on this device or browser. Switch to the accessible 2D Data Table below.')
      return
    }
    setWebglError(null)
    setContextLost(false)

    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
    const rendererName = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)) : ''
    const isSoftware = /swiftshader|llvmpipe|software/i.test(rendererName)
    const isLite = settings.performanceMode === 'lite' || isSoftware

    const width = Math.max(320, container.clientWidth)
    const height = Math.max(320, container.clientHeight)

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x06090f)
    scene.fog = new THREE.Fog(0x06090f, 34, 72)

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 200)
    camera.position.set(16, 13, 18)
    cameraRef.current = camera

    const renderer = new THREE.WebGLRenderer({
      antialias: !isLite,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    })
    renderer.setSize(width, height)
    renderer.setPixelRatio(isLite ? 1 : Math.min(window.devicePixelRatio || 1, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.outputColorSpace = THREE.SRGBColorSpace
    rendererRef.current = renderer

    container.replaceChildren()
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.06
    controls.minPolarAngle = 0.05
    controls.maxPolarAngle = Math.PI * 0.49
    controls.minDistance = 6
    controls.maxDistance = 48
    controls.target.set(0, 2, 0)
    controls.update()
    controlsRef.current = controls

    // Lighting
    const ambient = new THREE.AmbientLight(0xdbeafe, 0.7)
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35)
    keyLight.position.set(14, 22, 12)
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.6)
    rimLight.position.set(-14, 10, -14)
    scene.add(ambient, keyLight, rimLight)

    // Reference Floor Grid
    const grid = new THREE.GridHelper(24, 24, 0x1e293b, 0x0f172a)
    scene.add(grid)

    const disposables: { dispose: () => void }[] = []
    const interactiveObjects: THREE.Object3D[] = []

    // Scaling transform helper
    const transformZ = (val: number, peak: number) => {
      const safe = Math.max(0, val)
      if (logScale) {
        return (Math.log1p(safe) / Math.max(1e-6, Math.log1p(peak))) * 10
      }
      return (safe / Math.max(1, peak)) * 10
    }

    // Determine global scale peak
    let peakWealth = 1
    if (mode === 'ribbons') {
      for (const sc of runResult.scenarios) {
        const bands = viewAdjusted ? sc.real : sc.nominal
        for (const v of bands.p90) if (v > peakWealth) peakWealth = v
      }
    } else if (mode === 'forest') {
      const sp = activeResult.samplePaths
      const vals = viewAdjusted ? sp.real : sp.nominal
      for (let i = 0; i < vals.length; i++) if (vals[i] > peakWealth) peakWealth = vals[i]
    } else {
      const gridData = viewAdjusted ? activeResult.realGrid : activeResult.nominalGrid
      const h = activeResult.horizon
      for (let yr = 0; yr <= h; yr++) {
        const v95 = gridData[yr * 101 + 95]
        if (v95 > peakWealth) peakWealth = v95
      }
    }
    if (settings.targetToday && settings.targetToday > peakWealth) {
      peakWealth = settings.targetToday * 1.05
    }

    // Target plane indicator
    if (settings.targetToday && settings.targetToday > 0) {
      const targetY = transformZ(settings.targetToday, peakWealth)
      const tGeo = new THREE.PlaneGeometry(18, 12)
      const tMat = new THREE.MeshBasicMaterial({
        color: 0xf43f5e,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
      const tMesh = new THREE.Mesh(tGeo, tMat)
      tMesh.rotation.x = -Math.PI / 2
      tMesh.position.y = targetY
      scene.add(tMesh)
      disposables.push(tGeo, tMat)
    }

    // Accumulation -> Withdrawal vertical marker plane if applicable
    if (activeScenario.accumulationYears > 0 && activeScenario.withdrawalYears > 0) {
      const h = Math.max(1, activeResult.horizon)
      const xPhase = -8 + (activeScenario.accumulationYears / h) * 16
      const pGeo = new THREE.PlaneGeometry(12, 10)
      const pMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
      const pMesh = new THREE.Mesh(pGeo, pMat)
      pMesh.rotation.y = Math.PI / 2
      pMesh.position.set(xPhase, 5, 0)
      scene.add(pMesh)
      disposables.push(pGeo, pMat)
    }

    if (mode === 'surface') {
      const horizon = Math.max(1, activeResult.horizon)
      const gridData = viewAdjusted ? activeResult.realGrid : activeResult.nominalGrid
      const pCols = 51 // P0, P2, ..., P100
      const yrRows = horizon + 1
      const vCount = yrRows * pCols
      const positions = new Float32Array(vCount * 3)
      const colors = new Float32Array(vCount * 3)
      const colorTmp = new THREE.Color()

      for (let yr = 0; yr <= horizon; yr++) {
        const x = -8 + (yr / horizon) * 16
        for (let pj = 0; pj < pCols; pj++) {
          const p = Math.min(98, pj * 2) // Cap extreme tail at P98 for readable surface scale
          const z = -5.5 + (pj / (pCols - 1)) * 11
          const val = gridData[yr * 101 + p]
          const y = transformZ(val, peakWealth)
          const idx = (yr * pCols + pj) * 3
          positions[idx] = x
          positions[idx + 1] = y
          positions[idx + 2] = z

          const normH = Math.min(1, y / 10)
          colorTmp.setHSL(0.56 - normH * 0.42, 0.82, 0.35 + normH * 0.32)
          colors[idx] = colorTmp.r
          colors[idx + 1] = colorTmp.g
          colors[idx + 2] = colorTmp.b
        }
      }

      const indices: number[] = []
      for (let yr = 0; yr < horizon; yr++) {
        for (let pj = 0; pj < pCols - 1; pj++) {
          const a = yr * pCols + pj
          const b = (yr + 1) * pCols + pj
          const c = (yr + 1) * pCols + (pj + 1)
          const d = yr * pCols + (pj + 1)
          indices.push(a, b, d, b, c, d)
        }
      }

      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      geo.setIndex(indices)
      geo.computeVertexNormals()

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.42,
        metalness: 0.14,
        side: THREE.DoubleSide,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.userData = { type: 'surface', horizon, pCols, gridData }
      scene.add(mesh)
      interactiveObjects.push(mesh)
      disposables.push(geo, mat)

      if (!isLite) {
        const wireMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          wireframe: true,
          transparent: true,
          opacity: 0.08,
        })
        const wire = new THREE.Mesh(geo, wireMat)
        wire.position.y = 0.01
        scene.add(wire)
        disposables.push(wireMat)
      }
    } else if (mode === 'ribbons') {
      const scCount = runResult.scenarios.length
      runResult.scenarios.forEach((sc, idx) => {
        const scMeta = scenarios.find(s => s.id === sc.scenarioId)
        const name = scMeta?.name ?? `Scenario ${idx + 1}`
        const bands = viewAdjusted ? sc.real : sc.nominal
        const h = Math.max(1, sc.horizon)
        const zCenter = (idx - (scCount - 1) / 2) * 2.6

        // Build ribbon strip between P10 and P90 with P50 ridge
        const cols = h + 1
        const positions = new Float32Array(cols * 3 * 3)
        for (let yr = 0; yr <= h; yr++) {
          const x = -8 + (yr / h) * 16
          const base = yr * 9
          // Bottom edge (P10)
          positions[base] = x
          positions[base + 1] = transformZ(bands.p10[yr] ?? 0, peakWealth)
          positions[base + 2] = zCenter - 0.75
          // Center ridge (P50)
          positions[base + 3] = x
          positions[base + 4] = transformZ(bands.p50[yr] ?? 0, peakWealth)
          positions[base + 5] = zCenter
          // Top edge (P90)
          positions[base + 6] = x
          positions[base + 7] = transformZ(bands.p90[yr] ?? 0, peakWealth)
          positions[base + 8] = zCenter + 0.75
        }
        const indices: number[] = []
        for (let yr = 0; yr < h; yr++) {
          const r0 = yr * 3
          const r1 = (yr + 1) * 3
          indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1)
          indices.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2)
        }
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
        geo.setIndex(indices)
        geo.computeVertexNormals()
        const mat = new THREE.MeshStandardMaterial({
          color: SCENARIO_HEX[idx % SCENARIO_HEX.length],
          roughness: 0.38,
          metalness: 0.18,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
        })
        const mesh = new THREE.Mesh(geo, mat)
        mesh.userData = { type: 'ribbon', name, horizon: h, bands }
        scene.add(mesh)
        interactiveObjects.push(mesh)
        disposables.push(geo, mat)
      })
    } else if (mode === 'forest') {
      const sp = activeResult.samplePaths
      const h = Math.max(1, sp.horizon)
      const drawCount = Math.min(sp.count, isLite ? 80 : 250)
      const vals = viewAdjusted ? sp.real : sp.nominal
      const bands = viewAdjusted ? activeResult.real : activeResult.nominal
      const terminalMedian = bands.p50[h] ?? 0

      for (let sIdx = 0; sIdx < drawCount; sIdx++) {
        const z = -5.5 + (sIdx / Math.max(1, drawCount - 1)) * 11
        const pts: THREE.Vector3[] = []
        const base = sIdx * (h + 1)
        for (let yr = 0; yr <= h; yr++) {
          const x = -8 + (yr / h) * 16
          const y = transformZ(vals[base + yr] ?? 0, peakWealth)
          pts.push(new THREE.Vector3(x, y, z))
        }
        const fin = vals[base + h] ?? 0
        const color = fin <= 0 ? 0xf43f5e : fin >= terminalMedian ? 0x10b981 : 0x38bdf8
        const geo = new THREE.BufferGeometry().setFromPoints(pts)
        const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: fin <= 0 ? 0.85 : 0.45 })
        const line = new THREE.Line(geo, mat)
        line.userData = { type: 'path', pathIndex: sp.pathIndices[sIdx], finalVal: fin }
        scene.add(line)
        interactiveObjects.push(line)
        disposables.push(geo, mat)
      }
    }

    // Raycaster hover inspection (throttled to ~20Hz)
    const raycaster = new THREE.Raycaster()
    raycaster.params.Line.threshold = 0.25
    const mouse = new THREE.Vector2()
    let lastRay = 0

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now()
      if (now - lastRay < 50) return
      lastRay = now
      const rect = renderer.domElement.getBoundingClientRect()
      mouse.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
      mouse.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
      raycaster.setFromCamera(mouse, camera)
      const hits = raycaster.intersectObjects(interactiveObjects, false)
      if (!hits.length) return
      const hit = hits[0]
      const u = hit.object.userData
      if (u.type === 'surface') {
        const yr = Math.min(u.horizon, Math.max(0, Math.round(((hit.point.x + 8) / 16) * u.horizon)))
        const p = Math.min(98, Math.max(0, Math.round(((hit.point.z + 5.5) / 11) * 100)))
        const val = u.gridData[yr * 101 + p] ?? 0
        setHudInfo(`Year ${yr} · Percentile P${p} · Wealth: ${formatCurrency(val, currency)}`)
      } else if (u.type === 'ribbon') {
        const yr = Math.min(u.horizon, Math.max(0, Math.round(((hit.point.x + 8) / 16) * u.horizon)))
        const val = u.bands.p50[yr] ?? 0
        setHudInfo(`${u.name} · Year ${yr} · Median (P50): ${formatCurrency(val, currency)}`)
      } else if (u.type === 'path') {
        setHudInfo(`Sample Path #${u.pathIndex} · Terminal Wealth: ${formatCurrency(u.finalVal, currency)}`)
      }
    }

    renderer.domElement.addEventListener('pointermove', onPointerMove)

    const onContextLost = (e: Event) => {
      e.preventDefault()
      setContextLost(true)
    }
    const onContextRestored = () => {
      setContextLost(false)
    }
    renderer.domElement.addEventListener('webglcontextlost', onContextLost)
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored)

    const onResize = () => {
      if (!mountRef.current) return
      const w = Math.max(320, mountRef.current.clientWidth)
      const h = Math.max(320, mountRef.current.clientHeight)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    window.addEventListener('resize', onResize)

    // Render loop with adaptive FPS monitor
    let animId = 0
    let frames = 0
    let windowStart = performance.now()
    let hasDegraded = false

    const animate = () => {
      animId = requestAnimationFrame(animate)
      controls.update()
      renderer.render(scene, camera)

      frames++
      const now = performance.now()
      if (now - windowStart >= 2000) {
        const fps = (frames * 1000) / (now - windowStart)
        if (fps < 40 && !hasDegraded) {
          hasDegraded = true
          renderer.setPixelRatio(1)
          setQualityDegraded(true)
        }
        frames = 0
        windowStart = now
      }
    }
    animate()

    return () => {
      cancelAnimationFrame(animId)
      window.removeEventListener('resize', onResize)
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost)
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored)
      controls.dispose()
      for (const d of disposables) d.dispose()
      renderer.dispose()
      container.replaceChildren()
      rendererRef.current = null
      cameraRef.current = null
      controlsRef.current = null
    }
  }, [open, mode, logScale, viewAdjusted, activeResult, activeScenario, runResult, scenarios, settings.performanceMode, settings.targetToday, currency])

  if (!open) return null

  const activeBands = viewAdjusted ? activeResult.real : activeResult.nominal

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-md flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Interactive 3D Portfolio Explorer"
    >
      {/* 3D Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/10 bg-slate-950">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-bold text-white">3D Quantitative Explorer</h2>
          </div>

          <div className="segmented-group">
            <button
              type="button"
              onClick={() => setMode('surface')}
              className={`segmented-btn ${mode === 'surface' ? 'active' : ''}`}
            >
              Quantile Surface
            </button>
            <button
              type="button"
              onClick={() => setMode('ribbons')}
              className={`segmented-btn ${mode === 'ribbons' ? 'active' : ''}`}
            >
              Scenario Ribbons
            </button>
            <button
              type="button"
              onClick={() => setMode('forest')}
              className={`segmented-btn ${mode === 'forest' ? 'active' : ''}`}
            >
              Path Forest
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setViewAdjusted(v => !v)}
            className="btn-secondary text-xs h-8 px-2.5"
          >
            {viewAdjusted ? 'Real ($ Today)' : 'Nominal ($)'}
          </button>
          <button
            type="button"
            onClick={() => setLogScale(v => !v)}
            aria-pressed={logScale}
            className={`btn-secondary text-xs h-8 px-2.5 ${logScale ? 'border-sky-500/50 text-sky-300' : ''}`}
          >
            {logScale ? 'Log Z-Scale: ON' : 'Log Z-Scale: OFF'}
          </button>
          <button type="button" onClick={() => setShowTable(v => !v)} className="btn-secondary text-xs h-8 px-2.5">
            <TableIcon className="w-3.5 h-3.5" />
            <span>{showTable ? '3D Canvas' : 'Summary Table'}</span>
          </button>
          <button type="button" onClick={handleSnapshot} className="btn-secondary text-xs h-8 px-2.5">
            <Camera className="w-3.5 h-3.5" />
            <span>PNG Snapshot</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-slate-900 border border-white/10 text-slate-300 hover:text-white"
            aria-label="Close 3D Explorer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main 3D Canvas or Accessible Summary Table */}
      <div className="flex-1 relative min-h-0 flex flex-col">
        {webglError || showTable ? (
          <div className="flex-1 overflow-auto p-6 space-y-4">
            {webglError && (
              <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200">
                {webglError}
              </div>
            )}
            <div className="pathwise-card p-4 overflow-auto">
              <h3 className="text-sm font-bold text-white mb-3">
                3D Data Summary — {activeScenario.name} ({viewAdjusted ? 'Real' : 'Nominal'})
              </h3>
              <table className="w-full text-xs font-mono border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-2 text-left">Year</th>
                    <th className="py-2 text-right">P10</th>
                    <th className="py-2 text-right">P50</th>
                    <th className="py-2 text-right">P90</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {activeBands.p50.map((_, yr) => (
                    <tr key={yr}>
                      <td className="py-1.5">Year {yr}</td>
                      <td className="py-1.5 text-right">{formatCurrency(activeBands.p10[yr] ?? 0, currency)}</td>
                      <td className="py-1.5 text-right text-sky-300 font-bold">{formatCurrency(activeBands.p50[yr] ?? 0, currency)}</td>
                      <td className="py-1.5 text-right text-emerald-300">{formatCurrency(activeBands.p90[yr] ?? 0, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <>
            <div ref={mountRef} className="flex-1 w-full h-full min-h-[320px]" />
            {contextLost && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/90 text-xs text-amber-300">
                WebGL context paused by browser — waiting for GPU restore…
              </div>
            )}
          </>
        )}

        {/* HUD Bar + Camera Presets */}
        <div className="px-4 py-2.5 border-t border-white/10 bg-slate-950/95 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="font-mono text-sky-300" aria-live="polite">
            {hudInfo}
            {qualityDegraded && <span className="ml-2 text-amber-400">(Adaptive 1× pixel ratio active)</span>}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-400 text-[11px] mr-1">Camera:</span>
            <button type="button" onClick={() => applyCameraPreset('overview')} className="btn-secondary text-[11px] h-7 px-2.5">
              Overview
            </button>
            <button type="button" onClick={() => applyCameraPreset('side')} className="btn-secondary text-[11px] h-7 px-2.5">
              Side Profile
            </button>
            <button type="button" onClick={() => applyCameraPreset('terminal')} className="btn-secondary text-[11px] h-7 px-2.5">
              Terminal Slice
            </button>
            <button type="button" onClick={() => applyCameraPreset('top')} className="btn-secondary text-[11px] h-7 px-2.5">
              Top-Down
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
