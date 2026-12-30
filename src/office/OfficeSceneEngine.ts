// ═══════════════════════════════════════════════════════════════════════
// MOTOR 3D NATIVO — ESCRITÓRIO DOS AGENTES DE LICITAÇÕES (THREE.JS)
//
// - Cena 100% nativa (sem iframe, sem HTML externo).
// - Preserva as 6 salas de vidro (Captação, Preparo, Execução, Suporte,
//   Reunião/Chefia, Controle), 17 personagens articulados, mobiliário,
//   telão dinâmico por conta, placas de nome e balões de fala em rodízio.
// - Câmera livre com rotação, zoom, pan, foco em salas/agentes, teclado,
//   mouse e toque/pinça via OrbitControls.
// - Dispose completo ao desmontar ou trocar de conta (zero vazamento).
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  AGENT_STATUS_COLORS,
  AgentRuntimeStatus,
  OFFICE_ROOMS,
  OfficeCompanyConfig,
  OfficeRoomId,
  OfficeSnapshot,
} from "./types";
import { MEETING_SPOTS, OfficeSimulation, SimAgent } from "./officeSimulation";

export function isWebGLAvailable(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false });
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement("canvas");
    const gl =
      probe.getContext("webgl2") ||
      probe.getContext("webgl");
    if (!gl) return true;
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const rendererStr = String(
      (dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || ""
    );
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|Software|Mesa|Microsoft Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function makeCanvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface CharacterRig {
  root: THREE.Group;
  body: THREE.Group;
  headGroup: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  statusRing: THREE.Mesh;
  statusRingMat: THREE.MeshBasicMaterial;
  screenMat: THREE.MeshStandardMaterial | null;
}

interface AgentDomOverlay {
  wrap: HTMLDivElement;
  bubble: HTMLDivElement;
  tag: HTMLButtonElement;
  dot: HTMLSpanElement;
}

export interface OfficeSceneCallbacks {
  onSelectAgent?: (idx: number) => void;
  onLog?: (text: string) => void;
  onToast?: (msg: string) => void;
  onMeetingChanged?: (active: boolean) => void;
  onToggleUiShortcut?: () => void;
  onToggleFullscreenShortcut?: () => void;
  onRoomChange?: (room: OfficeRoomId) => void;
  onContextLost?: (lost: boolean) => void;
  onSelectedAgentStatusTick?: (idx: number, statusText: string, simTime: number) => void;
}

export interface OfficeSceneEngineOptions {
  container: HTMLElement;
  labelsContainer: HTMLElement;
  config: OfficeCompanyConfig;
  statuses: AgentRuntimeStatus[];
  callbacks: OfficeSceneCallbacks;
}

export class OfficeSceneEngine {
  readonly sim: OfficeSimulation;

  private container: HTMLElement;
  private labelsContainer: HTMLElement;
  private callbacks: OfficeSceneCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private isSoftwareGl: boolean;

  private rigs: CharacterRig[] = [];
  private clickableGroups: THREE.Object3D[] = [];
  private overlays: AgentDomOverlay[] = [];
  private selectRing: THREE.Mesh;
  private selectRingMat: THREE.MeshBasicMaterial;

  private screenCanvas: HTMLCanvasElement;
  private screenCtx: CanvasRenderingContext2D;
  private screenTex: THREE.CanvasTexture;
  private clockHandH: THREE.Mesh;
  private clockHandM: THREE.Mesh;

  private selectedIdx = 0;
  private currentRoom: OfficeRoomId = "all";
  private paused = false;
  private autoRotate = false;
  private showNames = true;
  private showBubbles = true;
  private labelsHiddenByUi = false;

  private camTween: {
    t: number;
    dur: number;
    p0: THREE.Vector3;
    p1: THREE.Vector3;
    t0: THREE.Vector3;
    t1: THREE.Vector3;
  } | null = null;

  private keysHeld: Record<string, boolean> = {};
  private pointerDownPos: { x: number; y: number } | null = null;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  // Scratch vectors (zero alocação dentro do loop de render)
  private _projV = new THREE.Vector3();
  private _fwd = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _delta = new THREE.Vector3();
  private _off = new THREE.Vector3();

  private rafId: number | null = null;
  private softTimerId: number | null = null;
  private lastFrameMs = performance.now();
  private disposed = false;
  private contextLost = false;
  private lastPanelEmitMs = 0;
  private resizeObserver: ResizeObserver | null = null;

  private width = 1;
  private height = 1;

  constructor(options: OfficeSceneEngineOptions) {
    this.container = options.container;
    this.labelsContainer = options.labelsContainer;
    this.callbacks = options.callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.width = Math.max(1, this.container.clientWidth || window.innerWidth);
    this.height = Math.max(1, this.container.clientHeight || window.innerHeight);

    this.sim = new OfficeSimulation(options.config, options.statuses, {
      onLog: (t) => this.callbacks.onLog?.(t),
      onToast: (m) => this.callbacks.onToast?.(m),
      onMeetingChanged: (a) => this.callbacks.onMeetingChanged?.(a),
    });
    this.sim.setNarrowViewport(this.width <= 760);

    // ── Renderer ────────────────────────────────────────────────────────
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: "high-performance",
      alpha: false,
    });
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.container.appendChild(this.renderer.domElement);

    // ── Scene + Environment + Lighting ──────────────────────────────────
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1220);
    this.scene.fog = new THREE.Fog(0x0b1220, 44, 92);

    if (!this.isSoftwareGl) {
      try {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        const roomEnv = new RoomEnvironment();
        this.envRT = pmrem.fromScene(roomEnv, 0.04);
        this.scene.environment = this.envRT.texture;
        roomEnv.dispose();
        pmrem.dispose();
      } catch {
        this.envRT = null;
      }
    }

    this.scene.add(new THREE.HemisphereLight(0xf6f9ff, 0x3b4860, 1.12));

    const sun = new THREE.DirectionalLight(0xfff4df, 1.28);
    sun.position.set(18, 28, 16);
    if (!this.isSoftwareGl) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.left = -24;
      sun.shadow.camera.right = 24;
      sun.shadow.camera.top = 18;
      sun.shadow.camera.bottom = -18;
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 70;
      sun.shadow.bias = -0.0005;
    }
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0xb9d7ff, 0.42);
    fill.position.set(-18, 14, -12);
    this.scene.add(fill);

    // ── Camera & OrbitControls ──────────────────────────────────────────
    this.camera = new THREE.PerspectiveCamera(42, this.width / this.height, 0.3, 140);
    const startView = OFFICE_ROOMS.all;
    this.camera.position.set(...startView.pos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minPolarAngle = 0.2;
    this.controls.minDistance = 5.5;
    this.controls.maxDistance = 48;
    this.controls.screenSpacePanning = false;
    this.controls.panSpeed = 0.9;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.95;
    this.controls.target.set(...startView.target);
    this.controls.addEventListener("start", this.handleControlsStart);
    this.controls.update();

    // ── Build Big Screen Canvas ─────────────────────────────────────────
    this.screenCanvas = document.createElement("canvas");
    this.screenCanvas.width = 1024;
    this.screenCanvas.height = 512;
    this.screenCtx = this.screenCanvas.getContext("2d")!;
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.drawBigScreen();

    // ── Build Architecture, Furniture, Clocks, Characters, Overlays ────
    const clockHands = this.buildArchitectureAndFurniture();
    this.clockHandH = clockHands.handH;
    this.clockHandM = clockHands.handM;

    // Selection ring
    this.selectRingMat = new THREE.MeshBasicMaterial({
      color: 0xf5b942,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
    });
    this.selectRing = new THREE.Mesh(new THREE.RingGeometry(0.48, 0.62, 32), this.selectRingMat);
    this.selectRing.rotation.x = -Math.PI / 2;
    this.selectRing.position.y = 0.04;
    this.scene.add(this.selectRing);

    this.buildCharactersAndOverlays();
    this.syncCharacterStatusVisuals();
    this.updateSelectionHighlight();

    // ── Event Listeners & ResizeObserver ────────────────────────────────
    this.bindEvents();
    this.exposeWindowHandles();

    // ── Start Loop ──────────────────────────────────────────────────────
    this.lastFrameMs = performance.now();
    this.scheduleNextFrame();
  }

  // ── Arquitetura, salas de vidro e mobiliário ───────────────────────────

  private buildArchitectureAndFurniture(): { handH: THREE.Mesh; handM: THREE.Mesh } {
    const floorTex = makeCanvasTexture(512, 512, (ctx, w, h) => {
      ctx.fillStyle = "#dfd4c3";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 32) {
        ctx.fillStyle = y % 64 === 0 ? "#d7cab7" : "#e3d9ca";
        ctx.fillRect(0, y, w, 30);
        ctx.fillStyle = "rgba(120,96,68,0.14)";
        ctx.fillRect(0, y + 30, w, 2);
      }
      ctx.strokeStyle = "rgba(120,96,68,0.1)";
      for (let x = 0; x < w; x += 128) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(9, 6);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(37, 23),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.72, metalness: 0.05 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(37.6, 0.5, 23.6),
      new THREE.MeshStandardMaterial({ color: 0x162235, roughness: 0.85 })
    );
    slab.position.y = -0.26;
    slab.receiveShadow = true;
    this.scene.add(slab);

    const garden = new THREE.Mesh(
      new THREE.PlaneGeometry(110, 110),
      new THREE.MeshStandardMaterial({ color: 0x121d2d, roughness: 0.95 })
    );
    garden.rotation.x = -Math.PI / 2;
    garden.position.y = -0.52;
    this.scene.add(garden);

    // 6 tapetes setoriais (6 salas)
    const addRug = (x: number, z: number, w: number, d: number, color: number) => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(w, 0.025, d),
        new THREE.MeshStandardMaterial({ color, roughness: 0.88 })
      );
      m.position.set(x, 0.013, z);
      m.receiveShadow = true;
      this.scene.add(m);
    };
    addRug(-12.2, -6.5, 11.4, 8.6, 0x2f80ed); // Captação
    addRug(0, -6.5, 11.6, 8.6, 0xf2994a); // Preparo
    addRug(12.2, -6.5, 11.4, 8.6, 0xd64545); // Execução
    addRug(-12.2, 6.5, 11.4, 8.6, 0x7c5cff); // Suporte
    addRug(0, 6.5, 11.6, 8.6, 0x0e9f7a); // Reunião / Chefia
    addRug(12.2, 6.5, 11.4, 8.6, 0x33415c); // Controle

    // Corredor central + faixas amarelas
    const corridor = new THREE.Mesh(
      new THREE.PlaneGeometry(36.6, 3.7),
      new THREE.MeshStandardMaterial({ color: 0xc9d3df, roughness: 0.62 })
    );
    corridor.rotation.x = -Math.PI / 2;
    corridor.position.set(0, 0.014, 0);
    corridor.receiveShadow = true;
    this.scene.add(corridor);

    const dashMat = new THREE.MeshBasicMaterial({ color: 0xf5b942, transparent: true, opacity: 0.55 });
    for (let x = -16.5; x <= 16.5; x += 2.2) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.08), dashMat);
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(x, 0.018, 0);
      this.scene.add(dash);
    }

    // Paredes externas + 9 janelas iluminadas no norte
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xeaf0f7, roughness: 0.85 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x1e2c43, roughness: 0.45, metalness: 0.35 });
    const addWall = (x: number, y: number, z: number, w: number, h: number, d: number, mat = wallMat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
    };
    addWall(0, 1.7, -11.45, 37.2, 3.4, 0.35);
    addWall(0, 0.5, 11.45, 37.2, 1.0, 0.35);
    addWall(-18.45, 1.7, 0, 0.35, 3.4, 23.2);
    addWall(18.45, 0.5, 0, 0.35, 1.0, 23.2);

    const winGlass = new THREE.MeshStandardMaterial({
      color: 0x7fd4ff,
      emissive: 0x265c8c,
      emissiveIntensity: 0.65,
      roughness: 0.15,
      metalness: 0.3,
    });
    for (let wx = -15; wx <= 15; wx += 3.75) {
      addWall(wx, 2.0, -11.24, 3.1, 1.75, 0.08, winGlass);
      addWall(wx, 2.88, -11.2, 3.22, 0.08, 0.14, trimMat);
      addWall(wx, 1.12, -11.2, 3.22, 0.08, 0.14, trimMat);
    }

    // Jardim externo (22 árvores)
    const addTree = (x: number, z: number, s = 1) => {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14 * s, 0.2 * s, 1.3 * s, 8),
        new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.9 })
      );
      trunk.position.y = 0.65 * s;
      g.add(trunk);
      const crown = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.95 * s, 1),
        new THREE.MeshStandardMaterial({ color: 0x1e6b4f, roughness: 0.85 })
      );
      crown.position.y = 1.85 * s;
      g.add(crown);
      g.position.set(x, -0.5, z);
      this.scene.add(g);
    };
    for (let tx = -24; tx <= 24; tx += 6) {
      addTree(tx, -15.5, 1.1 + (Math.abs(tx) % 3) * 0.15);
      addTree(tx, 15.8, 1.0);
    }
    for (let tz = -10; tz <= 10; tz += 5) {
      addTree(-22.5, tz, 1.15);
      addTree(22.5, tz, 1.05);
    }

    // Luminárias de teto
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff3d1,
      emissiveIntensity: 0.85,
    });
    for (const lx of [-12, 0, 12]) {
      for (const lz of [-6.5, 0, 6.5]) {
        const l = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.26), lampMat);
        l.position.set(lx, 4.15, lz);
        this.scene.add(l);
      }
    }

    // Divisórias de vidro das 6 salas (portas em x = -12, 0, 12)
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xaedcff,
      transparent: true,
      opacity: 0.26,
      roughness: 0.08,
      metalness: 0.12,
      transmission: 0.25,
    });
    const addGlassWall = (
      x1: number,
      z1: number,
      x2: number,
      z2: number,
      gaps: Array<[number, number]> = []
    ) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const ang = Math.atan2(dx, dz);
      let segs: Array<[number, number]> = [[0, len]];
      for (const [g0, g1] of gaps) {
        const next: Array<[number, number]> = [];
        for (const [a, b] of segs) {
          if (g1 <= a || g0 >= b) next.push([a, b]);
          else {
            if (g0 > a) next.push([a, g0]);
            if (g1 < b) next.push([g1, b]);
          }
        }
        segs = next;
      }
      for (const [a, b] of segs) {
        const sl = b - a;
        if (sl < 0.2) continue;
        const mid = (a + b) / 2;
        const cx = x1 + (dx * mid) / len;
        const cz = z1 + (dz * mid) / len;
        const pane = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.35, sl), glassMat);
        pane.position.set(cx, 1.25, cz);
        pane.rotation.y = ang;
        this.scene.add(pane);
        const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, sl + 0.04), trimMat);
        topBar.position.set(cx, 2.46, cz);
        topBar.rotation.y = ang;
        this.scene.add(topBar);
        const botBar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, sl + 0.04), trimMat);
        botBar.position.set(cx, 0.06, cz);
        botBar.rotation.y = ang;
        this.scene.add(botBar);
      }
    };
    addGlassWall(-18, -2, 18, -2, [
      [4.8, 7.2],
      [16.8, 19.2],
      [28.8, 31.2],
    ]);
    addGlassWall(-18, 2, 18, 2, [
      [4.8, 7.2],
      [16.8, 19.2],
      [28.8, 31.2],
    ]);
    addGlassWall(-6.1, -11, -6.1, -2);
    addGlassWall(6.1, -11, 6.1, -2);
    addGlassWall(-6.1, 2, -6.1, 11);
    addGlassWall(6.1, 2, 6.1, 11);

    // Placas aéreas de cada setor
    const addRoomSign = (text: string, sub: string, color: string, x: number, y: number, z: number) => {
      const tex = makeCanvasTexture(512, 128, (ctx, w, h) => {
        ctx.fillStyle = "#0e1729";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 18, h);
        ctx.strokeStyle = "rgba(255,255,255,0.18)";
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, w - 4, h - 4);
        ctx.fillStyle = "#f4f7fb";
        ctx.font = "800 38px system-ui, sans-serif";
        ctx.fillText(text, 34, 58);
        ctx.fillStyle = "#a5b8d4";
        ctx.font = "600 22px system-ui, sans-serif";
        ctx.fillText(sub, 34, 98);
      });
      const sign = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, 0.85, 0.08),
        [
          trimMat,
          trimMat,
          trimMat,
          trimMat,
          new THREE.MeshBasicMaterial({ map: tex }),
          new THREE.MeshBasicMaterial({ map: tex }),
        ]
      );
      sign.position.set(x, y, z);
      this.scene.add(sign);
    };
    addRoomSign("CAPTAÇÃO", "Radar · Triagem · Editais · PNCP", "#2f80ed", -12.2, 2.95, -2.02);
    addRoomSign("PREPARO", "Cotação · Piso · Documentos", "#f2994a", 0, 2.95, -2.02);
    addRoomSign("EXECUÇÃO", "Propostas · Lances · Pós-Vitória", "#d64545", 12.2, 2.95, -2.02);
    addRoomSign("SUPORTE", "Prazos · Mercado · Horasis · Memória", "#7c5cff", -12.2, 2.95, 2.02);
    addRoomSign("REUNIÃO / CHEFIA", "Chefe · Telão da Conta · Decisões", "#0e9f7a", 0, 2.95, 2.02);
    addRoomSign("CONTROLE", "Auditor · Risco e Conformidade", "#94a3b8", 12.2, 2.95, 2.02);

    // Telão da sala de reunião
    const screenFrame = new THREE.Mesh(
      new THREE.BoxGeometry(4.5, 2.35, 0.14),
      new THREE.MeshStandardMaterial({ color: 0x0d1422, roughness: 0.3, metalness: 0.5 })
    );
    screenFrame.position.set(-5.85, 2.05, 5.0);
    screenFrame.rotation.y = Math.PI / 2;
    this.scene.add(screenFrame);

    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(4.24, 2.12),
      new THREE.MeshBasicMaterial({ map: this.screenTex })
    );
    screenMesh.position.set(-5.76, 2.05, 5.0);
    screenMesh.rotation.y = Math.PI / 2;
    this.scene.add(screenMesh);

    // 3 Quadros brancos
    const addWhiteboard = (x: number, z: number, rotY: number, title: string, lines: string[], accent: string) => {
      const tex = makeCanvasTexture(512, 320, (ctx, w, h) => {
        ctx.fillStyle = "#f9fbfd";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = accent;
        ctx.fillRect(0, 0, w, 52);
        ctx.fillStyle = "#ffffff";
        ctx.font = "800 26px system-ui, sans-serif";
        ctx.fillText(title, 20, 35);
        ctx.fillStyle = "#1d2a3f";
        ctx.font = "600 22px system-ui, sans-serif";
        lines.forEach((l, i) => ctx.fillText("• " + l, 22, 98 + i * 44));
      });
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 1.5, 0.08),
        [
          trimMat,
          trimMat,
          trimMat,
          trimMat,
          new THREE.MeshBasicMaterial({ map: tex }),
          trimMat,
        ]
      );
      board.position.set(x, 1.85, z);
      board.rotation.y = rotY;
      this.scene.add(board);
    };
    addWhiteboard(
      -18.18,
      -6.0,
      Math.PI / 2,
      "FLUXO DA CAPTAÇÃO",
      ["1. Esgotar páginas planejadas", "2. Triagem com motivo escrito", "3. Edital + anexos completos", "4. Dossiê + link PNCP aberto"],
      "#2f80ed"
    );
    addWhiteboard(
      18.18,
      -6.0,
      -Math.PI / 2,
      "SESSÃO AO VIVO",
      ["1. Conferir piso interno", "2. Testar mecanismo antes", "3. Posição-alvo definida", "4. Envio só com ordem explícita"],
      "#d64545"
    );
    addWhiteboard(
      18.18,
      6.0,
      -Math.PI / 2,
      "AUDITORIA & VETO",
      ["1. Sem Verificado indevido", "2. Sem mistura entre contas", "3. Veto sempre fundamentado", "4. Motivo + o que destrava"],
      "#33415c"
    );

    // Cadeiras + Mesa de Reunião
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xb78452, roughness: 0.55 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x1d2635, roughness: 0.4, metalness: 0.55 });

    const meetTable = new THREE.Mesh(new RoundedBoxGeometry(4.4, 0.12, 1.8, 3, 0.04), woodMat);
    meetTable.position.set(0, 0.76, 5.0);
    meetTable.castShadow = true;
    meetTable.receiveShadow = true;
    this.scene.add(meetTable);
    for (const [lx, lz] of [
      [-1.85, 4.35],
      [1.85, 4.35],
      [-1.85, 5.65],
      [1.85, 5.65],
    ]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.74, 10), legMat);
      leg.position.set(lx, 0.37, lz);
      this.scene.add(leg);
    }

    // Notebook e canecas na mesa de reunião
    const laptopBase = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.3), legMat);
    laptopBase.position.set(0, 0.835, 5.0);
    this.scene.add(laptopBase);
    const laptopLid = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.28, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x26344c, emissive: 0x19426b, emissiveIntensity: 0.6 })
    );
    laptopLid.position.set(0, 0.96, 4.86);
    laptopLid.rotation.x = -0.22;
    this.scene.add(laptopLid);

    MEETING_SPOTS.forEach((s) => this.addChair(s.x, s.z, s.facing, 0x25354c));

    // Plantas, estantes, sofá, impressora, bebedouro
    const addPlant = (x: number, z: number) => {
      const g = new THREE.Group();
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.26, 0.19, 0.42, 12),
        new THREE.MeshStandardMaterial({ color: 0xc97349, roughness: 0.75 })
      );
      pot.position.y = 0.21;
      pot.castShadow = true;
      g.add(pot);
      const bush = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.42, 1),
        new THREE.MeshStandardMaterial({ color: 0x228b5b, roughness: 0.82 })
      );
      bush.position.y = 0.74;
      bush.castShadow = true;
      g.add(bush);
      g.position.set(x, 0, z);
      this.scene.add(g);
    };
    [
      [-17.2, -10.2],
      [17.2, -10.2],
      [-17.2, 10.2],
      [17.2, 10.2],
      [-6.8, -2.9],
      [6.8, 2.9],
      [-6.8, 10.3],
      [6.8, -10.3],
      [-17.3, 0],
      [17.3, 0],
    ].forEach(([x, z]) => addPlant(x, z));

    const addShelf = (x: number, z: number, rotY = 0) => {
      const g = new THREE.Group();
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.9, 0.36), woodMat);
      frame.position.y = 0.95;
      frame.castShadow = true;
      g.add(frame);
      const bookColors = [0x2f80ed, 0x0e9f7a, 0xf2994a, 0xd64545, 0x7c5cff];
      for (let row = 0; row < 3; row++) {
        for (let b = 0; b < 5; b++) {
          const bk = new THREE.Mesh(
            new THREE.BoxGeometry(0.22, 0.32, 0.26),
            new THREE.MeshStandardMaterial({ color: bookColors[(row + b) % bookColors.length], roughness: 0.7 })
          );
          bk.position.set(-0.56 + b * 0.28, 0.45 + row * 0.52, 0.08);
          g.add(bk);
        }
      }
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      this.scene.add(g);
    };
    addShelf(-6.9, -10.55, 0);
    addShelf(6.9, -10.55, 0);
    addShelf(-17.55, 10.4, 0);
    addShelf(17.55, 3.1, Math.PI / 2);

    // Sofá na Execução
    const sofaMat = new THREE.MeshStandardMaterial({ color: 0x304566, roughness: 0.85 });
    const sofaSeat = new THREE.Mesh(new RoundedBoxGeometry(1.0, 0.42, 2.5, 2, 0.08), sofaMat);
    sofaSeat.position.set(15.9, 0.21, -4.6);
    sofaSeat.castShadow = true;
    this.scene.add(sofaSeat);
    const sofaBack = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.58, 2.5, 2, 0.06), sofaMat);
    sofaBack.position.set(16.28, 0.58, -4.6);
    this.scene.add(sofaBack);

    // Impressora
    const printerStand = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.72, 0.7), woodMat);
    printerStand.position.set(-16.9, 0.36, -1.15);
    printerStand.castShadow = true;
    this.scene.add(printerStand);
    const printerBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.76, 0.32, 0.52),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4 })
    );
    printerBody.position.set(-16.9, 0.88, -1.15);
    this.scene.add(printerBody);

    // Bebedouro
    const cooler = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.92, 0.44),
      new THREE.MeshStandardMaterial({ color: 0xeef3f9, roughness: 0.35 })
    );
    cooler.position.set(16.9, 0.46, 1.2);
    cooler.castShadow = true;
    this.scene.add(cooler);
    const jug = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.42, 14),
      new THREE.MeshPhysicalMaterial({ color: 0x6fd0ff, transparent: true, opacity: 0.7, roughness: 0.1 })
    );
    jug.position.set(16.9, 1.13, 1.2);
    this.scene.add(jug);

    // Relógio de parede na parede norte
    const clockFace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.06, 24),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
    );
    clockFace.rotation.x = Math.PI / 2;
    clockFace.position.set(0, 3.0, -11.2);
    this.scene.add(clockFace);

    const handMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    const handH = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.02), handMat);
    handH.position.set(0, 3.0, -11.15);
    this.scene.add(handH);
    const handM = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.32, 0.02), handMat);
    handM.position.set(0, 3.0, -11.14);
    this.scene.add(handM);

    return { handH, handM };
  }

  private addChair(x: number, z: number, facing: number, color = 0x1e2c43): void {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x2a3548, metalness: 0.6, roughness: 0.35 });
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.08, 0.56, 2, 0.02), mat);
    seat.position.y = 0.46;
    seat.castShadow = true;
    g.add(seat);
    const back = new THREE.Mesh(new RoundedBoxGeometry(0.54, 0.54, 0.08, 2, 0.02), mat);
    back.position.set(0, 0.74, -0.25);
    back.castShadow = true;
    g.add(back);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.42, 8), metal);
    stem.position.y = 0.24;
    g.add(stem);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 10), metal);
    base.position.y = 0.03;
    g.add(base);
    g.position.set(x, 0, z);
    g.rotation.y = facing;
    this.scene.add(g);
  }

  private addDesk(
    x: number,
    z: number,
    facing: number,
    isBoss: boolean,
    accentHex: number
  ): THREE.MeshStandardMaterial {
    const g = new THREE.Group();
    const w = isBoss ? 2.15 : 1.9;
    const d = isBoss ? 0.96 : 0.86;
    const topMat = new THREE.MeshStandardMaterial({
      color: isBoss ? 0x6f4b2b : 0xd5b087,
      roughness: 0.52,
    });
    const metal = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.5 });

    const top = new THREE.Mesh(new RoundedBoxGeometry(w, 0.08, d, 2, 0.02), topMat);
    top.position.y = 0.76;
    top.castShadow = true;
    top.receiveShadow = true;
    g.add(top);

    for (const [lx, lz] of [
      [-w / 2 + 0.1, -d / 2 + 0.1],
      [w / 2 - 0.1, -d / 2 + 0.1],
      [-w / 2 + 0.1, d / 2 - 0.1],
      [w / 2 - 0.1, d / 2 - 0.1],
    ]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.74, 0.06), metal);
      leg.position.set(lx, 0.37, lz);
      g.add(leg);
    }

    // Monitor + tela que reage ao status do agente
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.24, 0.07), metal);
    stand.position.set(0, 0.9, 0.14);
    g.add(stand);
    const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.44, 0.05), metal);
    monitor.position.set(0, 1.12, 0.14);
    monitor.castShadow = true;
    g.add(monitor);
    const screenMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 0.45,
      roughness: 0.25,
    });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.38), screenMat);
    screen.position.set(0, 1.12, 0.11);
    screen.rotation.y = Math.PI;
    g.add(screen);

    // Teclado, mouse, folha e caneca
    const kb = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.02, 0.16), metal);
    kb.position.set(0, 0.81, -0.15);
    g.add(kb);
    const mouse = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.02, 0.11), metal);
    mouse.position.set(0.32, 0.81, -0.15);
    g.add(mouse);
    const paper = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.015, 0.34),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.9 })
    );
    paper.position.set(-0.56, 0.81, -0.05);
    paper.rotation.y = 0.12;
    g.add(paper);
    const mug = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.04, 0.1, 10),
      new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.35 })
    );
    mug.position.set(0.62, 0.85, 0.02);
    g.add(mug);

    g.position.set(x, 0, z);
    g.rotation.y = facing;
    this.scene.add(g);
    return screenMat;
  }

  // ── 17 personagens articulados + plaquinhas/balões 2D ──────────────────

  private buildCharactersAndOverlays(): void {
    this.rigs = [];
    this.clickableGroups = [];
    this.overlays = [];
    this.labelsContainer.innerHTML = "";

    this.sim.agents.forEach((agent) => {
      const fx = Math.sin(agent.facing);
      const fz = Math.cos(agent.facing);
      const deskOff = agent.idx === 0 ? 1.05 : 0.92;
      const screenMat = this.addDesk(
        agent.seat.x + fx * deskOff,
        agent.seat.z + fz * deskOff,
        agent.facing,
        agent.idx === 0,
        agent.def.shirt
      );
      this.addChair(agent.seat.x, agent.seat.z, agent.facing, agent.idx === 0 ? 0x10213d : 0x26344a);

      const rig = this.createCharacterRig(agent, screenMat);
      this.rigs.push(rig);
      this.clickableGroups.push(rig.root);
      this.scene.add(rig.root);

      // Placa + balão de fala HTML projetado
      const wrap = document.createElement("div");
      wrap.className = "office-agent-overlay";
      wrap.style.position = "absolute";
      wrap.style.left = "0";
      wrap.style.top = "0";
      wrap.style.transform = "translate(-50%, -100%)";
      wrap.style.pointerEvents = "none";
      wrap.style.display = "flex";
      wrap.style.flexDirection = "column";
      wrap.style.alignItems = "center";
      wrap.style.gap = "5px";
      wrap.style.zIndex = "5";

      const bubble = document.createElement("div");
      bubble.style.display = "none";
      bubble.style.maxWidth = "220px";
      bubble.style.background = "#ffffff";
      bubble.style.color = "#0f172a";
      bubble.style.borderRadius = "11px";
      bubble.style.padding = "6px 10px";
      bubble.style.fontSize = "11.5px";
      bubble.style.lineHeight = "1.32";
      bubble.style.fontWeight = "600";
      bubble.style.boxShadow = "0 8px 20px rgba(0,0,0,0.42)";
      bubble.style.border = "2px solid #0e9f7a";
      bubble.style.textAlign = "center";
      bubble.style.pointerEvents = "none";

      const tag = document.createElement("button");
      tag.type = "button";
      tag.style.pointerEvents = "auto";
      tag.style.cursor = "pointer";
      tag.style.display = "inline-flex";
      tag.style.alignItems = "center";
      tag.style.gap = "6px";
      tag.style.background = "rgba(11, 18, 32, 0.92)";
      tag.style.color = "#f1f5f9";
      tag.style.border = "1px solid rgba(255,255,255,0.22)";
      tag.style.borderRadius = "999px";
      tag.style.padding = "3px 9px";
      tag.style.fontSize = "11px";
      tag.style.fontWeight = "700";
      tag.style.whiteSpace = "nowrap";
      tag.style.boxShadow = "0 4px 12px rgba(0,0,0,0.35)";
      tag.title = `${agent.role} (${agent.sector})`;
      tag.setAttribute("aria-label", `Selecionar ${agent.role}`);

      const dot = document.createElement("span");
      dot.style.width = "7px";
      dot.style.height = "7px";
      dot.style.borderRadius = "999px";
      dot.style.display = "inline-block";
      dot.style.flexShrink = "0";
      dot.style.background = AGENT_STATUS_COLORS[agent.runtimeStatus.status].css;

      const labelText = document.createElement("span");
      labelText.textContent = agent.shortLabel;

      tag.appendChild(dot);
      tag.appendChild(labelText);
      tag.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.selectAgent(agent.idx, false);
      });
      tag.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        this.selectAgent(agent.idx, true);
      });

      wrap.appendChild(bubble);
      wrap.appendChild(tag);
      this.labelsContainer.appendChild(wrap);
      this.overlays.push({ wrap, bubble, tag, dot });
    });
  }

  private createCharacterRig(agent: SimAgent, screenMat: THREE.MeshStandardMaterial): CharacterRig {
    const root = new THREE.Group();
    root.userData.agentIdx = agent.idx;
    root.position.set(agent.pos.x, 0, agent.pos.z);
    root.rotation.y = agent.heading;

    const skinMat = new THREE.MeshStandardMaterial({ color: agent.def.skin, roughness: 0.72 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: agent.def.shirt, roughness: 0.65 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1d293b, roughness: 0.78 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55 });
    const hairMat = new THREE.MeshStandardMaterial({ color: agent.def.hair, roughness: 0.8 });

    // Anel discreto de status no chão
    const statusRingMat = new THREE.MeshBasicMaterial({
      color: AGENT_STATUS_COLORS[agent.runtimeStatus.status].hex,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });
    const statusRing = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.39, 24), statusRingMat);
    statusRing.rotation.x = -Math.PI / 2;
    statusRing.position.y = 0.03;
    root.add(statusRing);

    const body = new THREE.Group();
    body.position.y = 0.88;
    root.add(body);

    // Quadril + cinto
    const hips = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.16, 0.22, 2, 0.04), pantsMat);
    hips.position.y = -0.05;
    body.add(hips);

    // Tronco
    const torso = new THREE.Mesh(new RoundedBoxGeometry(0.4, 0.48, 0.24, 2, 0.06), shirtMat);
    torso.position.y = 0.24;
    torso.castShadow = true;
    body.add(torso);

    // Gravata ou crachá
    if (agent.idx === 0 || agent.idx === 15) {
      const tie = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.28, 0.03),
        new THREE.MeshStandardMaterial({ color: agent.idx === 0 ? 0xf5b942 : 0xef4444, roughness: 0.4 })
      );
      tie.position.set(0, 0.23, 0.13);
      body.add(tie);
    } else {
      const badge = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.1, 0.02),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 })
      );
      badge.position.set(0.11, 0.26, 0.13);
      body.add(badge);
    }

    // Cabeça
    const headGroup = new THREE.Group();
    headGroup.position.y = 0.56;
    body.add(headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 10), skinMat);
    neck.position.y = -0.03;
    headGroup.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 14), skinMat);
    head.position.y = 0.15;
    head.castShadow = true;
    headGroup.add(head);

    // Olhos
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    for (const sx of [-0.065, 0.065]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), eyeMat);
      eye.position.set(sx, 0.16, 0.17);
      headGroup.add(eye);
    }

    // Cabelo conforme estilo
    const style = agent.def.hairStyle;
    if (style !== "bald") {
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.205, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
        hairMat
      );
      cap.position.y = 0.16;
      headGroup.add(cap);

      if (style === "long") {
        const backHair = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.34, 0.14, 2, 0.05), hairMat);
        backHair.position.set(0, 0.06, -0.11);
        headGroup.add(backHair);
      } else if (style === "bun") {
        const bun = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), hairMat);
        bun.position.set(0, 0.31, -0.15);
        headGroup.add(bun);
      } else if (style === "curly") {
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2;
          const puff = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), hairMat);
          puff.position.set(Math.cos(ang) * 0.13, 0.28, Math.sin(ang) * 0.13);
          headGroup.add(puff);
        }
      } else if (style === "mohawk") {
        const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.28), hairMat);
        ridge.position.set(0, 0.34, -0.02);
        headGroup.add(ridge);
      }
    }

    // Óculos em parte da equipe
    if (agent.idx % 4 === 2) {
      const frameMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
      for (const sx of [-0.065, 0.065]) {
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 6, 14), frameMat);
        rim.position.set(sx, 0.16, 0.185);
        headGroup.add(rim);
      }
    }

    // Headset em Disputas e Prazos
    if (agent.idx === 9 || agent.idx === 11) {
      const hsMat = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.4, roughness: 0.4 });
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.014, 6, 18, Math.PI), hsMat);
      band.position.y = 0.16;
      headGroup.add(band);
      const mic = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.14), hsMat);
      mic.position.set(0.18, 0.09, 0.12);
      headGroup.add(mic);
    }

    // Braços articulados
    const makeArm = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.26, 0.42, 0);
      const sleeve = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.36, 0.11, 2, 0.04), shirtMat);
      sleeve.position.y = -0.16;
      sleeve.castShadow = true;
      pivot.add(sleeve);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), skinMat);
      hand.position.y = -0.36;
      pivot.add(hand);
      body.add(pivot);
      return pivot;
    };
    const armL = makeArm(-1);
    const armR = makeArm(1);

    // Pernas articuladas
    const makeLeg = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.1, -0.08, 0);
      const leg = new THREE.Mesh(new RoundedBoxGeometry(0.13, 0.66, 0.14, 2, 0.04), pantsMat);
      leg.position.y = -0.33;
      leg.castShadow = true;
      pivot.add(leg);
      const shoe = new THREE.Mesh(new RoundedBoxGeometry(0.14, 0.09, 0.23, 2, 0.03), shoeMat);
      shoe.position.set(0, -0.68, 0.04);
      pivot.add(shoe);
      body.add(pivot);
      return pivot;
    };
    const legL = makeLeg(-1);
    const legR = makeLeg(1);

    // Marca userData recursivamente para raycast fácil
    root.traverse((obj) => {
      obj.userData.agentIdx = agent.idx;
    });

    return {
      root,
      body,
      headGroup,
      armL,
      armR,
      legL,
      legR,
      statusRing,
      statusRingMat,
      screenMat,
    };
  }

  // ── Telão dinâmico da conta ────────────────────────────────────────────

  drawBigScreen(): void {
    const ctx = this.screenCtx;
    const w = this.screenCanvas.width;
    const h = this.screenCanvas.height;
    const cfg = this.sim.config;

    ctx.fillStyle = "#091324";
    ctx.fillRect(0, 0, w, h);

    // Barra superior com cor primária da empresa
    ctx.fillStyle = cfg.accent || "#0e9f7a";
    ctx.fillRect(0, 0, w, 16);

    // Cabeçalho com razão social conforme CNPJ
    ctx.fillStyle = "#f8fafc";
    ctx.font = "800 40px system-ui, -apple-system, sans-serif";
    const title = cfg.legalName.length > 36 ? cfg.legalName.slice(0, 35) + "…" : cfg.legalName;
    ctx.fillText(title, 44, 78);

    // Subtítulo CNPJ + modo Etapa 1 / Cérebro
    ctx.fillStyle = cfg.accent2 || "#f5b942";
    ctx.font = "700 22px system-ui, -apple-system, sans-serif";
    const modeLabel = cfg.brainAuthorization.enabled
      ? "CÉREBRO AUTORIZADO (SIMULAÇÃO ETAPA 1)"
      : "ETAPA 1 — DEMONSTRAÇÃO VISUAL";
    const subText = cfg.cnpj ? `CNPJ ${cfg.cnpj}  ·  ${modeLabel}` : modeLabel;
    ctx.fillText(subText, 44, 118);

    // Linha divisória
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(44, 138, w - 88, 2);

    // 4 linhas configuráveis do telão
    const lines = cfg.screenLines.slice(0, 4);
    lines.forEach((line, idx) => {
      const y = 198 + idx * 62;
      ctx.fillStyle = cfg.accent || "#0e9f7a";
      ctx.beginPath();
      ctx.arc(58, y - 9, 8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#e2e8f0";
      ctx.font = "600 26px system-ui, -apple-system, sans-serif";
      const trimmed = line.length > 58 ? line.slice(0, 57) + "…" : line;
      ctx.fillText(trimmed, 82, y);
    });

    // Rodapé com horário / aprovação
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(44, h - 68, w - 88, 44);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 20px system-ui, -apple-system, sans-serif";
    const footer = `Rotina: ${cfg.schedule}  ·  Aprovação: ${cfg.approverName}`;
    ctx.fillText(footer.slice(0, 74), 60, h - 40);

    this.screenTex.needsUpdate = true;
  }

  private syncCharacterStatusVisuals(): void {
    const accentColor = this.sim.config.accent || "#0e9f7a";
    this.sim.agents.forEach((agent, i) => {
      const rig = this.rigs[i];
      const ov = this.overlays[i];
      if (!rig || !ov) return;
      const st = agent.runtimeStatus.status;
      const palette = AGENT_STATUS_COLORS[st];

      rig.statusRingMat.color.setHex(palette.hex);
      rig.statusRingMat.opacity = st === "blocked" || st === "error" ? 0.95 : st === "offline" ? 0.35 : 0.72;

      if (rig.screenMat) {
        if (st === "offline") {
          rig.screenMat.color.setHex(0x1e293b);
          rig.screenMat.emissive.setHex(0x0f172a);
          rig.screenMat.emissiveIntensity = 0.15;
        } else if (st === "blocked" || st === "error") {
          rig.screenMat.color.setHex(0xef4444);
          rig.screenMat.emissive.setHex(0xdc2626);
          rig.screenMat.emissiveIntensity = 0.65;
        } else if (st === "waiting") {
          rig.screenMat.color.setHex(0xf5b942);
          rig.screenMat.emissive.setHex(0xd97706);
          rig.screenMat.emissiveIntensity = 0.45;
        } else if (st === "done") {
          rig.screenMat.color.setHex(0x38bdf8);
          rig.screenMat.emissive.setHex(0x0284c7);
          rig.screenMat.emissiveIntensity = 0.45;
        } else {
          rig.screenMat.color.setHex(agent.def.shirt);
          rig.screenMat.emissive.setHex(agent.def.shirt);
          rig.screenMat.emissiveIntensity = st === "idle" ? 0.18 : 0.48;
        }
      }

      ov.dot.style.background = palette.css;
      ov.bubble.style.borderColor =
        st === "blocked" || st === "error" ? "#ef4444" : accentColor;
    });
  }

  private updateSelectionHighlight(): void {
    this.overlays.forEach((ov, i) => {
      const selected = i === this.selectedIdx;
      ov.tag.style.borderColor = selected ? "#f5b942" : "rgba(255,255,255,0.22)";
      ov.tag.style.background = selected ? "rgba(20, 41, 77, 0.96)" : "rgba(11, 18, 32, 0.92)";
      ov.tag.style.boxShadow = selected
        ? "0 0 0 2px rgba(245, 185, 66, 0.35), 0 6px 14px rgba(0,0,0,0.45)"
        : "0 4px 12px rgba(0,0,0,0.35)";
    });
  }

  // ── API pública chamada pelo React ─────────────────────────────────────

  syncConfigAndStatuses(config: OfficeCompanyConfig, statuses: AgentRuntimeStatus[]): void {
    this.sim.syncConfigAndStatuses(config, statuses);
    this.drawBigScreen();
    this.syncCharacterStatusVisuals();
  }

  selectAgent(idx: number, focusCamera = false): void {
    if (idx < 0 || idx >= this.sim.agents.length) return;
    this.selectedIdx = idx;
    this.updateSelectionHighlight();
    this.callbacks.onSelectAgent?.(idx);
    if (focusCamera) {
      const a = this.sim.agents[idx];
      this.startCameraTween(
        new THREE.Vector3(a.pos.x + 4.4, 5.4, a.pos.z + 5.8),
        new THREE.Vector3(a.pos.x, 1.0, a.pos.z),
        0.75
      );
    }
  }

  flyToRoom(roomId: OfficeRoomId): void {
    const view = OFFICE_ROOMS[roomId];
    if (!view) return;
    this.currentRoom = roomId;
    this.callbacks.onRoomChange?.(roomId);
    this.startCameraTween(
      new THREE.Vector3(...view.pos),
      new THREE.Vector3(...view.target),
      0.85
    );
  }

  callMeeting(): boolean {
    const ok = this.sim.callMeeting();
    if (ok) {
      this.flyToRoom("reuniao");
    }
    return ok;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled;
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = 0.7;
  }

  setShowNames(show: boolean): void {
    this.showNames = show;
  }

  setShowBubbles(show: boolean): void {
    this.showBubbles = show;
  }

  setUiHidden(hidden: boolean): void {
    this.labelsHiddenByUi = hidden;
  }

  getSnapshot(): OfficeSnapshot {
    return this.sim.snapshot();
  }

  getSelectedAgentStatusText(): string {
    const a = this.sim.agents[this.selectedIdx];
    return a ? this.sim.statusDisplayFor(a) : "";
  }

  private startCameraTween(targetPos: THREE.Vector3, targetLook: THREE.Vector3, dur = 0.8): void {
    this.camTween = {
      t: 0,
      dur,
      p0: this.camera.position.clone(),
      p1: targetPos,
      t0: this.controls.target.clone(),
      t1: targetLook,
    };
  }

  // ── Eventos, Raycast, Teclado e Resize ─────────────────────────────────

  private handleControlsStart = (): void => {
    this.camTween = null;
  };

  private handlePointerDown = (ev: PointerEvent): void => {
    this.pointerDownPos = { x: ev.clientX, y: ev.clientY };
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    if (!this.pointerDownPos) return;
    const moved = Math.hypot(ev.clientX - this.pointerDownPos.x, ev.clientY - this.pointerDownPos.y);
    this.pointerDownPos = null;
    if (moved > 7) return;
    const hitIdx = this.pickAgentAt(ev.clientX, ev.clientY);
    if (hitIdx !== null) {
      this.selectAgent(hitIdx, false);
    }
  };

  private handleDoubleClick = (ev: MouseEvent): void => {
    const hitIdx = this.pickAgentAt(ev.clientX, ev.clientY);
    if (hitIdx !== null) {
      this.selectAgent(hitIdx, true);
    }
  };

  private pickAgentAt(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.clickableGroups, true);
    if (!hits.length) return null;
    const idx = hits[0].object.userData.agentIdx;
    return typeof idx === "number" ? idx : null;
  }

  private handleKeyDown = (ev: KeyboardEvent): void => {
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.tagName === "SELECT" ||
        (active as HTMLElement).isContentEditable)
    ) {
      return;
    }
    const key = ev.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "q", "e", "+", "=", "-"].includes(key)) {
      this.keysHeld[key] = true;
      this.camTween = null;
    } else if (key === "0" || key === "home") {
      this.flyToRoom("all");
    } else if (key === "h") {
      this.callbacks.onToggleUiShortcut?.();
    } else if (key === "f") {
      this.callbacks.onToggleFullscreenShortcut?.();
    }
  };

  private handleKeyUp = (ev: KeyboardEvent): void => {
    delete this.keysHeld[ev.key.toLowerCase()];
  };

  private handleWindowBlur = (): void => {
    this.keysHeld = {};
  };

  private handleContextLost = (ev: Event): void => {
    ev.preventDefault();
    this.contextLost = true;
    this.callbacks.onContextLost?.(true);
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.callbacks.onContextLost?.(false);
    this.lastFrameMs = performance.now();
  };

  private handleResize = (): void => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.sim.setNarrowViewport(w <= 760);
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", this.handlePointerDown);
    dom.addEventListener("pointerup", this.handlePointerUp);
    dom.addEventListener("dblclick", this.handleDoubleClick);
    dom.addEventListener("webglcontextlost", this.handleContextLost);
    dom.addEventListener("webglcontextrestored", this.handleContextRestored);

    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.handleWindowBlur);
    window.addEventListener("resize", this.handleResize);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
  }

  private exposeWindowHandles(): void {
    if (typeof window === "undefined") return;
    (window as any).HORASIS_OFFICE = {
      getSnapshot: () => this.sim.snapshot(),
      flyTo: (room: OfficeRoomId) => this.flyToRoom(room),
      selectAgent: (idx: number, focus = false) => this.selectAgent(idx, focus),
      callMeeting: () => this.callMeeting(),
      currentRoom: () => this.currentRoom,
    };
    (window as any).HORASIS_OFFICE_DEBUG = {
      snapshot: () => this.sim.snapshot(),
      step: (sec: number) => this.sim.stepSeconds(sec),
      callMeeting: () => this.sim.callMeeting(),
      setSeed: (s: number) => this.sim.setSeed(s),
    };
  }

  // ── Loop de animação e projeção 2D ─────────────────────────────────────

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.softTimerId = window.setTimeout(() => {
        this.softTimerId = null;
        this.tick();
      }, 34);
    } else {
      this.rafId = window.requestAnimationFrame(() => {
        this.rafId = null;
        this.tick();
      });
    }
  }

  private applyKeyboardCamera(dt: number): void {
    const k = this.keysHeld;
    const panSpeed = 12 * dt;
    this.camera.getWorldDirection(this._fwd);
    this._fwd.y = 0;
    if (this._fwd.lengthSq() > 0.0001) this._fwd.normalize();
    this._right.crossVectors(this._fwd, THREE.Object3D.DEFAULT_UP).normalize();

    this._delta.set(0, 0, 0);
    if (k["w"] || k["arrowup"]) this._delta.addScaledVector(this._fwd, panSpeed);
    if (k["s"] || k["arrowdown"]) this._delta.addScaledVector(this._fwd, -panSpeed);
    if (k["d"] || k["arrowright"]) this._delta.addScaledVector(this._right, panSpeed);
    if (k["a"] || k["arrowleft"]) this._delta.addScaledVector(this._right, -panSpeed);

    if (this._delta.lengthSq() > 0) {
      this.camera.position.add(this._delta);
      this.controls.target.add(this._delta);
      this.controls.target.x = Math.max(-18, Math.min(18, this.controls.target.x));
      this.controls.target.z = Math.max(-11, Math.min(11, this.controls.target.z));
    }

    if (k["q"] || k["e"]) {
      const ang = (k["q"] ? 1 : -1) * 1.15 * dt;
      this._off.copy(this.camera.position).sub(this.controls.target);
      this._off.applyAxisAngle(THREE.Object3D.DEFAULT_UP, ang);
      this.camera.position.copy(this.controls.target).add(this._off);
    }

    if (k["+"] || k["="] || k["-"]) {
      const dir = k["-"] ? 1 : -1;
      this._off.copy(this.camera.position).sub(this.controls.target);
      const len = this._off.length();
      const next = Math.max(5.5, Math.min(48, len + dir * 12 * dt));
      this._off.setLength(next);
      this.camera.position.copy(this.controls.target).add(this._off);
    }
  }

  private tick(): void {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameMs) / 1000));
    this.lastFrameMs = now;

    if (!this.contextLost) {
      if (!this.paused) {
        this.sim.step(dt);
      }

      // Atualiza relógio de parede
      const d = new Date();
      const minAng = -((d.getMinutes() + d.getSeconds() / 60) / 60) * Math.PI * 2;
      const hrAng = -(((d.getHours() % 12) + d.getMinutes() / 60) / 12) * Math.PI * 2;
      this.clockHandM.rotation.z = minAng;
      this.clockHandH.rotation.z = hrAng;

      // Tween suave de câmera
      if (this.camTween) {
        this.camTween.t += dt / this.camTween.dur;
        const u = Math.min(1, this.camTween.t);
        const ease = 1 - Math.pow(1 - u, 3);
        this.camera.position.lerpVectors(this.camTween.p0, this.camTween.p1, ease);
        this.controls.target.lerpVectors(this.camTween.t0, this.camTween.t1, ease);
        if (u >= 1) this.camTween = null;
      }

      this.applyKeyboardCamera(dt);
      this.controls.update();

      // Atualiza poses dos 17 personagens
      this.updateCharacterPoses();

      // Selecionado: anel acompanha agente
      const selAgent = this.sim.agents[this.selectedIdx];
      if (selAgent) {
        this.selectRing.position.set(selAgent.pos.x, 0.04, selAgent.pos.z);
        const pulse = 1 + Math.sin(now * 0.005) * 0.06;
        this.selectRing.scale.set(pulse, pulse, 1);
      }

      this.renderer.render(this.scene, this.camera);
      this.projectOverlays();

      // Emite status do agente selecionado para a UI a cada ~450ms (UI aplica anti-flicker de 4s)
      if (now - this.lastPanelEmitMs > 450 && selAgent) {
        this.lastPanelEmitMs = now;
        this.callbacks.onSelectedAgentStatusTick?.(
          this.selectedIdx,
          this.sim.statusDisplayFor(selAgent),
          this.sim.simTime
        );
      }
    }

    this.scheduleNextFrame();
  }

  private updateCharacterPoses(): void {
    const t = this.sim.simTime;
    const activeMovement = this.sim.movementEnabled();

    this.sim.agents.forEach((agent, i) => {
      const rig = this.rigs[i];
      if (!rig) return;

      rig.root.position.set(agent.pos.x, 0, agent.pos.z);
      rig.root.rotation.y = agent.heading;

      const sit = agent.sit;
      const walkSwing = agent.mode === "walk" ? Math.sin(agent.walkPhase) * agent.speedFactor : 0;
      const bounce = agent.mode === "walk" ? Math.abs(Math.sin(agent.walkPhase)) * 0.045 * agent.speedFactor : 0;
      const st = agent.runtimeStatus.status;
      const isTyping =
        sit > 0.8 &&
        agent.mode === "sit" &&
        activeMovement &&
        (st === "working" || st === "waiting");

      // Altura do corpo sentado vs em pé
      rig.body.position.y = 0.88 - sit * 0.27 + bounce;

      // Pernas (sentado dobra para frente; andando balança)
      if (sit > 0.5) {
        rig.legL.rotation.x = -Math.PI * 0.44 * sit;
        rig.legR.rotation.x = -Math.PI * 0.44 * sit;
      } else {
        rig.legL.rotation.x = walkSwing * 0.62;
        rig.legR.rotation.x = -walkSwing * 0.62;
      }

      // Braços (digitando na mesa, gesticulando ao falar ou andando)
      if (isTyping) {
        const typ = Math.sin(t * 9.5 + i * 1.7) * 0.14;
        rig.armL.rotation.x = -0.95 + typ;
        rig.armR.rotation.x = -0.95 - typ;
      } else if (sit > 0.5) {
        const gest = agent.gesture > 0.05 ? Math.sin(t * 6.5 + i) * 0.25 * agent.gesture : 0;
        rig.armL.rotation.x = -0.45 + gest;
        rig.armR.rotation.x = -0.45 - gest;
      } else if (agent.mode === "stand") {
        const gest = agent.gesture > 0.05 ? Math.sin(t * 7 + i) * 0.35 * agent.gesture : 0;
        rig.armL.rotation.x = -0.25 + gest;
        rig.armR.rotation.x = -0.25 - gest;
      } else {
        rig.armL.rotation.x = -walkSwing * 0.55;
        rig.armR.rotation.x = walkSwing * 0.55;
      }

      // Movimento sutil de cabeça
      if (st === "offline") {
        rig.headGroup.rotation.y = 0;
        rig.headGroup.rotation.x = 0.14; // cabeça levemente abaixada quando sem sinal
      } else {
        rig.headGroup.rotation.x = 0;
        rig.headGroup.rotation.y =
          agent.gesture > 0.05
            ? Math.sin(t * 4.5 + i) * 0.18
            : Math.sin(t * 0.7 + i * 2.1) * 0.08;
      }
    });
  }

  private projectOverlays(): void {
    const w = this.width;
    const h = this.height;
    const placedBubbles: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

    this.sim.agents.forEach((agent, i) => {
      const ov = this.overlays[i];
      if (!ov) return;

      if (this.labelsHiddenByUi && !this.showBubbles && !this.showNames) {
        ov.wrap.style.display = "none";
        return;
      }

      this._projV.set(agent.pos.x, 1.92 - agent.sit * 0.24, agent.pos.z);
      this._projV.project(this.camera);

      if (this._projV.z > 1 || this._projV.z < -1) {
        ov.wrap.style.display = "none";
        return;
      }

      const sx = (this._projV.x * 0.5 + 0.5) * w;
      const sy = (-this._projV.y * 0.5 + 0.5) * h;

      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) {
        ov.wrap.style.display = "none";
        return;
      }

      const speaking =
        this.showBubbles &&
        this.sim.simTime < agent.speakUntil &&
        agent.bubbleText.length > 0 &&
        agent.runtimeStatus.status !== "offline";

      let canShowBubble = false;
      if (speaking) {
        const bw = 228;
        const bh = 58;
        const box = { x1: sx - bw / 2, y1: sy - bh - 26, x2: sx + bw / 2, y2: sy - 18 };
        const overlaps = placedBubbles.some(
          (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
        );
        if (!overlaps) {
          placedBubbles.push(box);
          canShowBubble = true;
        }
      }

      const showTag = this.showNames;
      if (!showTag && !canShowBubble) {
        ov.wrap.style.display = "none";
        return;
      }

      ov.wrap.style.display = "flex";
      ov.wrap.style.left = `${sx.toFixed(1)}px`;
      ov.wrap.style.top = `${sy.toFixed(1)}px`;
      ov.wrap.style.zIndex = canShowBubble ? "12" : i === this.selectedIdx ? "9" : "5";

      ov.tag.style.display = showTag ? "inline-flex" : "none";
      if (canShowBubble) {
        if (ov.bubble.textContent !== agent.bubbleText) {
          ov.bubble.textContent = agent.bubbleText;
        }
        ov.bubble.style.display = "block";
      } else {
        ov.bubble.style.display = "none";
      }
    });
  }

  // ── Dispose completo (zero vazamento ao sair ou trocar de conta) ───────

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.softTimerId !== null) {
      window.clearTimeout(this.softTimerId);
      this.softTimerId = null;
    }

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    const dom = this.renderer.domElement;
    dom.removeEventListener("pointerdown", this.handlePointerDown);
    dom.removeEventListener("pointerup", this.handlePointerUp);
    dom.removeEventListener("dblclick", this.handleDoubleClick);
    dom.removeEventListener("webglcontextlost", this.handleContextLost);
    dom.removeEventListener("webglcontextrestored", this.handleContextRestored);

    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.handleWindowBlur);
    window.removeEventListener("resize", this.handleResize);

    this.controls.removeEventListener("start", this.handleControlsStart);
    this.controls.dispose();

    // Limpa geometrias, materiais e texturas
    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => {
          if (!m) return;
          for (const key of Object.keys(m)) {
            const val = (m as any)[key];
            if (val && typeof val === "object" && "isTexture" in val) {
              (val as THREE.Texture).dispose();
            }
          }
          m.dispose();
        });
      }
    });

    this.screenTex.dispose();
    this.envRT?.dispose();
    this.envRT = null;

    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
    this.labelsContainer.innerHTML = "";

    if (typeof window !== "undefined") {
      delete (window as any).HORASIS_OFFICE;
      delete (window as any).HORASIS_OFFICE_DEBUG;
    }
  }
}
