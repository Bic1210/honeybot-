import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import {
  createHoneycombInlayGeometries,
  createKeycapGeometry,
  createPlinthGeometries,
  createSwitchStemGeometry,
} from './geometry';
import {
  createMaterialLibrary,
  isTranslucentMaterial,
  type SculptureMaterialLibrary,
} from './materials';
import {
  buildCellSpecs,
  SCULPTURE_CONFIG,
  type KeycapCellSpec,
  type SculptureConfig,
} from './sculptureConfig';
import { TactileAudio } from './tactileAudio';

interface CubeNode {
  index: number;
  spec: KeycapCellSpec;
  gridX: number;
  gridZ: number;
  group: THREE.Group;
  keycapMesh: THREE.Mesh;
  stemMesh: THREE.Mesh;
  honeycombGroup: THREE.Group;
  honeycombWallMat: THREE.MeshPhysicalMaterial;
  honeycombCoreMat: THREE.MeshPhysicalMaterial;
  proxyMesh: THREE.Mesh;

  // Dynamic spring & wave state
  currentY: number;
  velocityY: number;
  revealed: boolean;
  revealProgress: number; // 0..1 smooth emergence of honeycomb relief
  rippleImpulse: number;
  rippleTimer: number;
  celebrationPhase: number;
}

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class SculptureEngine {
  private container: HTMLElement;
  private config: SculptureConfig;
  private isSoftwareGl: boolean;
  private prefersReducedMotion: boolean;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private materials: SculptureMaterialLibrary;
  private audio: TactileAudio;

  private cubes: CubeNode[] = [];
  private proxyMeshes: THREE.Mesh[] = [];
  private disposables: THREE.BufferGeometry[] = [];
  private extraMaterials: THREE.Material[] = [];

  // Reusable GC-free math scratch objects
  private readonly raycaster = new THREE.Raycaster();
  private readonly hoverRaycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2(0, 0);
  private readonly hoverPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.78);
  private readonly rayHit = new THREE.Vector3();
  private readonly targetPointerWorld = new THREE.Vector3();
  private readonly smoothPointerWorld = new THREE.Vector3();
  private readonly trailPointerWorld = new THREE.Vector3();
  private readonly lookAtTarget = new THREE.Vector3();

  // Interaction state
  private pointerInside = false;
  private pointerInfluence = 0;
  private targetPointerInfluence = 0;
  private pointerParallaxX = 0;
  private pointerParallaxY = 0;
  private smoothParallaxX = 0;
  private smoothParallaxY = 0;
  private hoveredIndex = -1;
  private pressedIndex = -1;
  private lastPointerMoveCheck = 0;
  private celebrationWaveTime = -10;

  // Animation loop management
  private frameId = 0;
  private disposed = false;
  private contextLost = false;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  private onContextLossChange?: (lost: boolean) => void;

  // Bound event listeners for clean teardown
  private readonly boundResize: () => void;
  private readonly boundPointerMove: (e: PointerEvent) => void;
  private readonly boundPointerDown: (e: PointerEvent) => void;
  private readonly boundPointerUp: (e: PointerEvent) => void;
  private readonly boundPointerLeave: () => void;
  private readonly boundContextLost: (e: Event) => void;
  private readonly boundContextRestored: () => void;

  constructor(
    container: HTMLElement,
    config: SculptureConfig = SCULPTURE_CONFIG,
    onContextLossChange?: (lost: boolean) => void,
  ) {
    this.container = container;
    this.config = config;
    this.onContextLossChange = onContextLossChange;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.audio = new TactileAudio();

    // 1. Renderer setup following modern r160+ PBR & Software-WebGL guard standards
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.renderer.setSize(width, height);
    container.appendChild(this.renderer.domElement);

    // 2. Scene & Studio Environment Map (RoomEnvironment on every device)
    this.scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.64;
    roomEnv.dispose();
    pmrem.dispose();

    // 3. Materials & Dreamy White-to-Lavender Diffused Background
    const maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.materials = createMaterialLibrary(
      this.config,
      this.isSoftwareGl,
      maxAnisotropy,
    );
    this.scene.background = this.materials.backgroundTexture;

    // 4. Orthographic Isometric Camera
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    this.lookAtTarget.set(0, this.config.camera.lookAtY, 0);
    this.updateCameraProjection(width, height);
    this.updateCameraTransform(0, 0);

    // Dedicated raycast layer 1 for invisible cube click proxies
    this.raycaster.layers.set(1);

    // 5. Build Lighting Rig & Sculpture Geometry
    this.setupLighting();
    this.buildArchitecturalPlinth();
    this.buildKeycapGrid();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // 6. Bind interaction & lifecycle events
    this.boundResize = this.handleResize.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundPointerLeave = this.handlePointerLeave.bind(this);
    this.boundContextLost = this.handleContextLost.bind(this);
    this.boundContextRestored = this.handleContextRestored.bind(this);

    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.boundResize);
    dom.addEventListener('pointermove', this.boundPointerMove);
    dom.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
    dom.addEventListener('pointerleave', this.boundPointerLeave);
    dom.addEventListener('webglcontextlost', this.boundContextLost, false);
    dom.addEventListener('webglcontextrestored', this.boundContextRestored, false);

    // 7. Start paced render loop
    this.lastTimeMs = performance.now();
    this.tick();
  }

  private setupLighting(): void {
    // Cool-lavender soft wrap-around ambient hemisphere fill
    const hemi = new THREE.HemisphereLight('#fcfaff', '#dbd0f0', 0.98);
    hemi.position.set(0, 14, 0);
    this.scene.add(hemi);

    // Warm-white directional key light casting delicate diffused shadows
    const keyLight = new THREE.DirectionalLight('#fffaf4', 1.38);
    keyLight.position.set(6.8, 12.2, 5.2);
    keyLight.castShadow = !this.isSoftwareGl;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    const d = 5.6;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 28;
    keyLight.shadow.radius = 5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.022;
    this.scene.add(keyLight);

    // Soft cool-lilac rim/backlight to kiss beveled keycap edges & translucent acrylic
    const rimLight = new THREE.DirectionalLight('#dcd0ff', 0.62);
    rimLight.position.set(-6.5, 6.4, -6.2);
    this.scene.add(rimLight);

    // Gentle front-left fill to keep ceramic & glass shadows airy and lavender-tinted
    const fillLight = new THREE.DirectionalLight('#f4eeff', 0.36);
    fillLight.position.set(-5.2, 4.0, 7.0);
    this.scene.add(fillLight);

    // Studio softbox area lights on GPU for silky elongated highlights across rounded shoulders
    if (!this.isSoftwareGl) {
      RectAreaLightUniformsLib.init();

      const topSoftbox = new THREE.RectAreaLight('#ffffff', 1.55, 7.5, 7.5);
      topSoftbox.position.set(2.8, 7.8, 2.4);
      topSoftbox.lookAt(0, 0.5, 0);
      this.scene.add(topSoftbox);

      const sideSoftbox = new THREE.RectAreaLight('#ece4ff', 1.15, 6.5, 4.2);
      sideSoftbox.position.set(-5.5, 4.8, 4.2);
      sideSoftbox.lookAt(0, 0.6, 0);
      this.scene.add(sideSoftbox);
    }
  }

  private buildArchitecturalPlinth(): void {
    const { outerBody, innerDeck, socketRing } = createPlinthGeometries(this.config);
    this.disposables.push(outerBody, innerDeck, socketRing);

    const plinthGroup = new THREE.Group();

    // 1. Matte alabaster Braun-inspired base plinth
    const bodyMesh = new THREE.Mesh(outerBody, this.materials.plinthMaterial);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    plinthGroup.add(bodyMesh);

    // 2. Slightly recessed inner deck
    const deckMesh = new THREE.Mesh(innerDeck, this.materials.plinthDeckMaterial);
    deckMesh.receiveShadow = true;
    plinthGroup.add(deckMesh);

    // 3. Instanced recessed square switch sockets (25)
    const count = this.config.gridSize * this.config.gridSize;
    const socketInstances = new THREE.InstancedMesh(
      socketRing,
      this.materials.socketWellMaterial,
      count,
    );
    socketInstances.receiveShadow = true;

    const step = this.config.cubeWidth + this.config.cubeGap;
    const halfOffset = ((this.config.gridSize - 1) * step) * 0.5;
    const dummy = new THREE.Object3D();

    let idx = 0;
    for (let r = 0; r < this.config.gridSize; r++) {
      for (let c = 0; c < this.config.gridSize; c++) {
        dummy.position.set(c * step - halfOffset, 0, r * step - halfOffset);
        dummy.updateMatrix();
        socketInstances.setMatrixAt(idx++, dummy.matrix);
      }
    }
    socketInstances.instanceMatrix.needsUpdate = true;
    socketInstances.computeBoundingSphere();
    plinthGroup.add(socketInstances);

    // 4. Delicate radial contact shadow disc directly beneath plinth (bottom y = -0.30)
    const stepSpan = this.config.gridSize * step + 2.8;
    const contactPlaneGeom = new THREE.PlaneGeometry(stepSpan, stepSpan);
    this.disposables.push(contactPlaneGeom);
    const contactMat = new THREE.MeshBasicMaterial({
      map: this.materials.contactShadowTexture,
      transparent: true,
      depthWrite: false,
      opacity: 0.92,
    });
    this.extraMaterials.push(contactMat);
    const contactPlane = new THREE.Mesh(contactPlaneGeom, contactMat);
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = -0.302;
    plinthGroup.add(contactPlane);

    // 5. Real soft shadow catcher ground plane (catches directional shadows softly)
    const shadowCatcherGeom = new THREE.PlaneGeometry(18, 18);
    this.disposables.push(shadowCatcherGeom);
    const shadowCatcherMat = new THREE.ShadowMaterial({
      color: new THREE.Color('#6f589e'),
      opacity: 0.13,
      transparent: true,
    });
    this.extraMaterials.push(shadowCatcherMat);
    const shadowCatcher = new THREE.Mesh(shadowCatcherGeom, shadowCatcherMat);
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = -0.306;
    shadowCatcher.receiveShadow = true;
    plinthGroup.add(shadowCatcher);

    this.scene.add(plinthGroup);
  }

  private buildKeycapGrid(): void {
    const specs = buildCellSpecs(this.config);
    const step = this.config.cubeWidth + this.config.cubeGap;
    const halfOffset = ((this.config.gridSize - 1) * step) * 0.5;

    // Cache honeycomb geometries per tier (tiers 0..3) so we only build 4 pairs
    const honeycombGeomByTier = new Map<
      number,
      { wallGeometry: THREE.BufferGeometry; coreGeometry: THREE.BufferGeometry }
    >();
    const getHoneycombGeoms = (tier: number) => {
      let entry = honeycombGeomByTier.get(tier);
      if (!entry) {
        entry = createHoneycombInlayGeometries(
          this.config.cubeWidth,
          this.config.topTaper,
          this.config.topDishDepth,
          tier,
        );
        honeycombGeomByTier.set(tier, entry);
        this.disposables.push(entry.wallGeometry, entry.coreGeometry);
      }
      return entry;
    };

    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
    this.extraMaterials.push(proxyMat);

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const gridX = spec.col * step - halfOffset;
      const gridZ = spec.row * step - halfOffset;

      const group = new THREE.Group();
      group.position.set(gridX, 0.04, gridZ);

      // 1. Primary sculpted tactile rounded keycap
      const keycapGeom = createKeycapGeometry(
        this.config.cubeWidth,
        spec.baseHeight,
        this.config.cubeRadius,
        this.config.topDishDepth,
        this.config.topTaper,
      );
      this.disposables.push(keycapGeom);

      const keycapMat = this.materials.keycapMaterials[spec.material];
      const keycapMesh = new THREE.Mesh(keycapGeom, keycapMat);
      keycapMesh.castShadow = true;
      keycapMesh.receiveShadow = true;
      group.add(keycapMesh);

      // 2. Internal precision switch stem (glimpsed inside frosted glass & translucent acrylic)
      const stemGeom = createSwitchStemGeometry(
        this.config.cubeWidth,
        spec.baseHeight,
      );
      this.disposables.push(stemGeom);
      const stemMesh = new THREE.Mesh(stemGeom, this.materials.stemMaterial);
      stemMesh.castShadow = false;
      stemMesh.receiveShadow = false;
      group.add(stemMesh);

      // 3. Geometric honeycomb inlay (wall ring + radial bridges + inner hex facet)
      const isTranslucent = isTranslucentMaterial(spec.material);
      const { wallGeometry, coreGeometry } = getHoneycombGeoms(spec.honeycombTier);
      const honeycombWallMat = this.materials.createHoneycombWallMaterial(isTranslucent);
      const honeycombCoreMat = this.materials.createHoneycombCoreMaterial(isTranslucent);

      const honeycombGroup = new THREE.Group();
      // Starts slightly tucked beneath the crown dish; smoothly rises flush on click reveal
      honeycombGroup.position.y = spec.baseHeight - 0.036;
      honeycombGroup.visible = false;

      const wallMesh = new THREE.Mesh(wallGeometry, honeycombWallMat);
      wallMesh.castShadow = false;
      wallMesh.receiveShadow = true;
      honeycombGroup.add(wallMesh);

      const coreMesh = new THREE.Mesh(coreGeometry, honeycombCoreMat);
      coreMesh.castShadow = false;
      coreMesh.receiveShadow = true;
      honeycombGroup.add(coreMesh);

      group.add(honeycombGroup);

      // 4. Simplified invisible collision proxy box on raycast layer 1
      const proxyGeom = new THREE.BoxGeometry(
        this.config.cubeWidth + 0.06,
        spec.baseHeight + 0.35,
        this.config.cubeWidth + 0.06,
      );
      proxyGeom.translate(0, (spec.baseHeight + 0.35) * 0.5, 0);
      this.disposables.push(proxyGeom);
      const proxyMesh = new THREE.Mesh(proxyGeom, proxyMat);
      proxyMesh.layers.set(1);
      proxyMesh.userData.cubeIndex = i;
      group.add(proxyMesh);

      this.scene.add(group);
      this.proxyMeshes.push(proxyMesh);

      this.cubes.push({
        index: i,
        spec,
        gridX,
        gridZ,
        group,
        keycapMesh,
        stemMesh,
        honeycombGroup,
        honeycombWallMat,
        honeycombCoreMat,
        proxyMesh,
        currentY: 0,
        velocityY: 0,
        revealed: false,
        revealProgress: 0,
        rippleImpulse: 0,
        rippleTimer: 0,
        celebrationPhase: (spec.row + spec.col) * 0.14,
      });
    }
  }

  private updateCameraProjection(width: number, height: number): void {
    const aspect = width / Math.max(height, 1);
    // Keep hero sculpture comfortably framed on both wide desktop heroes and portrait viewports
    const baseFrustum = this.config.camera.frustumSize;
    const effectiveFrustum =
      aspect < 1.15 ? baseFrustum * (1.15 / Math.max(aspect, 0.56)) : baseFrustum;

    this.camera.left = (-effectiveFrustum * aspect) / 2;
    this.camera.right = (effectiveFrustum * aspect) / 2;
    this.camera.top = effectiveFrustum / 2;
    this.camera.bottom = -effectiveFrustum / 2;
    this.camera.updateProjectionMatrix();
  }

  private updateCameraTransform(parallaxX: number, parallaxY: number): void {
    const dist = 18;
    const elev =
      THREE.MathUtils.degToRad(this.config.camera.elevationAngleDeg) +
      parallaxY * this.config.camera.parallaxStrength * 0.55;
    const azim =
      THREE.MathUtils.degToRad(this.config.camera.azimuthAngleDeg) +
      parallaxX * this.config.camera.parallaxStrength;

    const horiz = Math.cos(elev) * dist;
    this.camera.position.set(
      Math.sin(azim) * horiz,
      Math.sin(elev) * dist + this.config.camera.lookAtY,
      Math.cos(azim) * horiz,
    );
    this.camera.lookAt(this.lookAtTarget);
  }

  private updatePointerNdc(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
  }

  private handlePointerMove(e: PointerEvent): void {
    this.updatePointerNdc(e);
    this.pointerInside = true;
    this.pointerParallaxX = -this.pointerNdc.x;
    this.pointerParallaxY = this.pointerNdc.y;

    // Continuous world-plane intersection for liquid-smooth cascading wave across the 5x5 grid
    this.hoverRaycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = this.hoverRaycaster.ray.intersectPlane(this.hoverPlane, this.rayHit);
    if (hit) {
      const distFromCenter = Math.hypot(this.rayHit.x, this.rayHit.z);
      if (distFromCenter < 4.5) {
        this.targetPointerWorld.copy(this.rayHit);
        if (this.targetPointerInfluence === 0) {
          // Initialize smoothly at entry point to avoid sweeping from origin
          this.smoothPointerWorld.copy(this.rayHit);
          this.trailPointerWorld.copy(this.rayHit);
        }
        this.targetPointerInfluence = 1;
      } else {
        this.targetPointerInfluence = 0;
      }
    }

    // Throttled proxy raycast for crisp hover cursor affordance
    const now = performance.now();
    if (now - this.lastPointerMoveCheck >= 28) {
      this.lastPointerMoveCheck = now;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const intersects = this.raycaster.intersectObjects(this.proxyMeshes, false);
      const nextHovered =
        intersects.length > 0
          ? (intersects[0].object.userData.cubeIndex as number)
          : -1;
      if (nextHovered !== this.hoveredIndex) {
        this.hoveredIndex = nextHovered;
        this.renderer.domElement.style.cursor =
          this.pressedIndex !== -1
            ? 'grabbing'
            : nextHovered !== -1
              ? 'pointer'
              : 'default';
      }
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.updatePointerNdc(e);
    this.pointerInside = true;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const intersects = this.raycaster.intersectObjects(this.proxyMeshes, false);
    if (intersects.length > 0) {
      const idx = intersects[0].object.userData.cubeIndex as number;
      this.pressedIndex = idx;
      const cube = this.cubes[idx];
      // Immediate tactile downward depression velocity
      cube.velocityY -= 2.4;
      this.audio.playPress(cube.spec.row, cube.spec.col);
      this.renderer.domElement.style.cursor = 'grabbing';
    }
  }

  private handlePointerUp(): void {
    if (this.pressedIndex === -1) return;

    const idx = this.pressedIndex;
    this.pressedIndex = -1;
    const cube = this.cubes[idx];

    // Toggle revealed geometric honeycomb state
    cube.revealed = !cube.revealed;

    // Tactile spring rebound impulse on release
    cube.velocityY += this.config.spring.releaseImpulse;
    this.audio.playRelease(cube.spec.row, cube.spec.col, cube.revealed);

    // Subtle mechanical ripple radiating into neighboring cubes
    for (let j = 0; j < this.cubes.length; j++) {
      if (j === idx) continue;
      const other = this.cubes[j];
      const gridDist = Math.hypot(
        other.spec.row - cube.spec.row,
        other.spec.col - cube.spec.col,
      );
      if (gridDist <= 2.35) {
        const falloff = Math.exp(-gridDist * 0.95);
        other.rippleImpulse = -this.config.spring.neighborRippleStrength * falloff;
        other.rippleTimer = gridDist * 0.055;
      }
    }

    // Check if the full 5x5 honeycomb mosaic is complete for a calm diagonal harmonic wave
    const allRevealed = this.cubes.every((c) => c.revealed);
    if (allRevealed) {
      this.celebrationWaveTime = this.elapsedSec;
    }

    this.renderer.domElement.style.cursor =
      this.hoveredIndex !== -1 ? 'pointer' : 'default';
  }

  private handlePointerLeave(): void {
    this.pointerInside = false;
    this.targetPointerInfluence = 0;
    this.pointerParallaxX = 0;
    this.pointerParallaxY = 0;
    this.hoveredIndex = -1;
    this.renderer.domElement.style.cursor = 'default';
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.updateCameraProjection(width, height);
    this.renderer.setSize(width, height);
  }

  private handleContextLost(e: Event): void {
    e.preventDefault();
    this.contextLost = true;
    this.onContextLossChange?.(true);
  }

  private handleContextRestored(): void {
    this.contextLost = false;
    this.onContextLossChange?.(false);
    this.lastTimeMs = performance.now();
    this.tick();
  }

  private stepSimulation(dt: number): void {
    this.elapsedSec += dt;

    // 1. Smoothly damp pointer tracking & cascading wave trail
    const { wave, spring } = this.config;
    const ptrAlpha = 1 - Math.exp(-wave.pointerSmoothness * dt);
    const trailAlpha = 1 - Math.exp(-(wave.pointerSmoothness * 0.42) * dt);

    this.smoothPointerWorld.lerp(this.targetPointerWorld, ptrAlpha);
    this.trailPointerWorld.lerp(this.smoothPointerWorld, trailAlpha);

    this.pointerInfluence = THREE.MathUtils.damp(
      this.pointerInfluence,
      this.targetPointerInfluence,
      6.2,
      dt,
    );

    // 2. Smooth subtle orthographic isometric parallax
    const parallaxDamp = this.prefersReducedMotion ? 0 : 4.2;
    if (parallaxDamp > 0) {
      this.smoothParallaxX = THREE.MathUtils.damp(
        this.smoothParallaxX,
        this.pointerInside ? this.pointerParallaxX : 0,
        parallaxDamp,
        dt,
      );
      this.smoothParallaxY = THREE.MathUtils.damp(
        this.smoothParallaxY,
        this.pointerInside ? this.pointerParallaxY : 0,
        parallaxDamp,
        dt,
      );
      this.updateCameraTransform(this.smoothParallaxX, this.smoothParallaxY);
    }

    const sigmaSq = wave.radius * wave.radius * 0.45;
    const trailSigmaSq = wave.radius * wave.radius * 0.72;
    const breathAmp = this.prefersReducedMotion ? 0 : wave.idleBreathAmplitude;

    // 3. Update each of the 25 cubes with cascading wave + spring press-and-release + honeycomb reveal
    for (let i = 0; i < this.cubes.length; i++) {
      const cube = this.cubes[i];

      // Trigger delayed neighbor ripple when its arrival timer hits zero
      if (cube.rippleTimer > 0) {
        cube.rippleTimer -= dt;
        if (cube.rippleTimer <= 0 && cube.rippleImpulse !== 0) {
          cube.velocityY += cube.rippleImpulse * 14.5;
          cube.rippleImpulse = 0;
        }
      }

      // Smooth honeycomb reveal transition (0..1)
      const targetReveal = cube.revealed ? 1 : 0;
      cube.revealProgress = THREE.MathUtils.damp(
        cube.revealProgress,
        targetReveal,
        7.2,
        dt,
      );

      // Update sculpted honeycomb inlay emergence & opacity
      if (cube.revealProgress > 0.004) {
        cube.honeycombGroup.visible = true;
        // Rises gently out of the recessed dish cavity into crisp flush alignment
        const eased =
          cube.revealProgress * cube.revealProgress * (3 - 2 * cube.revealProgress);
        cube.honeycombGroup.position.y =
          cube.spec.baseHeight - 0.036 + eased * 0.034;
        cube.honeycombGroup.scale.setScalar(0.84 + eased * 0.16);
        cube.honeycombWallMat.opacity = eased * 0.94;
        cube.honeycombCoreMat.opacity = eased * 0.78;
      } else {
        cube.honeycombGroup.visible = false;
        cube.honeycombWallMat.opacity = 0;
        cube.honeycombCoreMat.opacity = 0;
      }

      // A. Primary + trailing cascading hover wave elevation
      let hoverLift = 0;
      if (this.pointerInfluence > 0.001) {
        const dxLead = cube.gridX - this.smoothPointerWorld.x;
        const dzLead = cube.gridZ - this.smoothPointerWorld.z;
        const distLeadSq = dxLead * dxLead + dzLead * dzLead;

        const dxTrail = cube.gridX - this.trailPointerWorld.x;
        const dzTrail = cube.gridZ - this.trailPointerWorld.z;
        const distTrailSq = dxTrail * dxTrail + dzTrail * dzTrail;

        const leadBell = Math.exp(-distLeadSq / sigmaSq);
        const trailBell = Math.exp(-distTrailSq / trailSigmaSq);
        // Combining crisp lead peak with slightly lagging broader trail creates a tactile cascading wave
        hoverLift =
          (leadBell * 0.72 + trailBell * 0.42) *
          wave.maxLift *
          this.pointerInfluence;
      }

      // B. Gentle idle ambient organic swell so sculpture breathes calmly when untouched
      const idleBreath =
        breathAmp *
        Math.sin(
          this.elapsedSec * wave.idleBreathSpeed +
            cube.spec.row * 0.62 +
            cube.spec.col * 0.48,
        );

      // C. Revealed honeycomb height harmonization (subtle Nonogram relief terrace shift)
      const revealShift = cube.spec.revealedHeightDelta * 0.55 * cube.revealProgress;

      // D. Calm celebratory diagonal harmonic wave upon revealing all 25 honeycomb cells
      let celebrationLift = 0;
      const sinceComplete = this.elapsedSec - this.celebrationWaveTime;
      if (sinceComplete >= 0 && sinceComplete < 2.6) {
        const waveArg = sinceComplete - cube.celebrationPhase;
        if (waveArg > 0 && waveArg < 1.1) {
          celebrationLift = Math.sin((waveArg / 1.1) * Math.PI) * 0.24;
        }
      }

      // E. Pressed depression override
      const isPressed = this.pressedIndex === i;
      const pressOffset = isPressed ? -spring.pressDepth : 0;

      const targetY =
        hoverLift + idleBreath + revealShift + celebrationLift + pressOffset;

      // Second-order damped harmonic spring integration
      const localStiffness = isPressed ? spring.stiffness * 1.65 : spring.stiffness;
      const localDamping = isPressed ? spring.damping * 1.18 : spring.damping;
      const force = (targetY - cube.currentY) * localStiffness;
      cube.velocityY += (force - cube.velocityY * localDamping) * dt;
      cube.currentY += cube.velocityY * dt;

      // Clamp bottom travel cleanly so keycaps never clip through the plinth floor
      const minY = -Math.min(0.32, cube.spec.baseHeight * 0.48);
      if (cube.currentY < minY) {
        cube.currentY = minY;
        if (cube.velocityY < 0) cube.velocityY *= -0.15;
      }

      cube.group.position.y = 0.04 + cube.currentY;
    }
  }

  /**
   * Fence-sync software-WebGL pacing (prevents CPU starvation in headless/software environments).
   */
  private afterDraw(cb: () => void): void {
    if (this.disposed) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext | null;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private readonly tick = (): void => {
    if (this.disposed || this.contextLost) return;

    const nowMs = performance.now();
    const dt = Math.min((nowMs - this.lastTimeMs) * 0.001, 0.05);
    this.lastTimeMs = nowMs;

    this.stepSimulation(dt);
    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.boundResize);
    dom.removeEventListener('pointermove', this.boundPointerMove);
    dom.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
    dom.removeEventListener('pointerleave', this.boundPointerLeave);
    dom.removeEventListener('webglcontextlost', this.boundContextLost);
    dom.removeEventListener('webglcontextrestored', this.boundContextRestored);

    this.audio.dispose();

    for (const g of this.disposables) {
      g.dispose();
    }
    this.disposables.length = 0;

    for (const m of this.extraMaterials) {
      m.dispose();
    }
    this.extraMaterials.length = 0;

    this.materials.dispose();
    this.envRenderTarget?.dispose();
    this.renderer.dispose();

    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
