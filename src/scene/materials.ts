import * as THREE from 'three';
import type { KeycapMaterialKind, SculptureConfig } from './sculptureConfig';

export interface SculptureMaterialLibrary {
  backgroundTexture: THREE.CanvasTexture;
  contactShadowTexture: THREE.CanvasTexture;
  frostGrainTexture: THREE.CanvasTexture;
  keycapMaterials: Record<KeycapMaterialKind, THREE.MeshPhysicalMaterial>;
  stemMaterial: THREE.MeshPhysicalMaterial;
  socketWellMaterial: THREE.MeshStandardMaterial;
  plinthMaterial: THREE.MeshPhysicalMaterial;
  plinthDeckMaterial: THREE.MeshStandardMaterial;
  createHoneycombWallMaterial: (isTranslucentHost: boolean) => THREE.MeshPhysicalMaterial;
  createHoneycombCoreMaterial: (isTranslucentHost: boolean) => THREE.MeshPhysicalMaterial;
  dispose: () => void;
}

/**
 * Generates a dreamy white-to-lavender diffused gradient CanvasTexture
 * used as scene.background so transmissive frosted glass and acrylic refract
 * soft studio tones with zero dark artifacts.
 */
function createBackdropTexture(
  config: SculptureConfig,
): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Base soft vertical diffused wash
  const linear = ctx.createLinearGradient(0, 0, size * 0.35, size);
  linear.addColorStop(0, config.backdrop.innerWhite);
  linear.addColorStop(0.38, config.backdrop.midPearl);
  linear.addColorStop(0.76, config.backdrop.outerLavender);
  linear.addColorStop(1, config.backdrop.edgeWisteria);
  ctx.fillStyle = linear;
  ctx.fillRect(0, 0, size, size);

  // Soft overhead atmospheric bloom (calm porcelain white glow behind sculpture)
  const radialTop = ctx.createRadialGradient(
    size * 0.48,
    size * 0.36,
    size * 0.04,
    size * 0.5,
    size * 0.45,
    size * 0.68,
  );
  radialTop.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  radialTop.addColorStop(0.45, 'rgba(250, 247, 255, 0.45)');
  radialTop.addColorStop(1, 'rgba(225, 215, 244, 0.0)');
  ctx.fillStyle = radialTop;
  ctx.fillRect(0, 0, size, size);

  // Subtle lower-right lavender veil for painterly depth
  const radialBottom = ctx.createRadialGradient(
    size * 0.82,
    size * 0.84,
    size * 0.05,
    size * 0.78,
    size * 0.82,
    size * 0.55,
  );
  radialBottom.addColorStop(0, 'rgba(209, 195, 240, 0.42)');
  radialBottom.addColorStop(1, 'rgba(209, 195, 240, 0.0)');
  ctx.fillStyle = radialBottom;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a delicate lavender-tinted ambient contact occlusion shadow texture
 * placed directly beneath the sculpture plinth.
 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);

  // Soft rounded square occlusion gradient matching the 5x5 plinth silhouette
  const cx = size / 2;
  const cy = size / 2;

  const outerGrad = ctx.createRadialGradient(cx, cy, size * 0.14, cx, cy, size * 0.48);
  outerGrad.addColorStop(0, 'rgba(104, 82, 152, 0.22)');
  outerGrad.addColorStop(0.45, 'rgba(116, 96, 164, 0.12)');
  outerGrad.addColorStop(0.75, 'rgba(130, 112, 178, 0.04)');
  outerGrad.addColorStop(1, 'rgba(130, 112, 178, 0.0)');

  ctx.fillStyle = outerGrad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a fine procedural frosted-glass / satin-ceramic micro-grain roughness map
 * (linear color space) for tactile surface micro-diffusion.
 */
function createFrostGrainTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Deterministic pseudo-random micro-frost grain
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < size * size; i++) {
    // Subtle variation around mid-high value (224..255) so material roughness scalar controls base finish
    const v = Math.floor(226 + nextRand() * 29);
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2.5, 2.5);
  texture.anisotropy = Math.min(maxAnisotropy, 8);
  texture.needsUpdate = true;
  return texture;
}

export function isTranslucentMaterial(kind: KeycapMaterialKind): boolean {
  return (
    kind === 'frostedGlassLight' ||
    kind === 'frostedGlassMist' ||
    kind === 'acrylicAmethyst' ||
    kind === 'acrylicWisteria'
  );
}

export function createMaterialLibrary(
  config: SculptureConfig,
  isSoftwareGl: boolean,
  maxAnisotropy: number,
): SculptureMaterialLibrary {
  const backgroundTexture = createBackdropTexture(config);
  const contactShadowTexture = createContactShadowTexture();
  const frostGrainTexture = createFrostGrainTexture(maxAnisotropy);

  const trackedDisposables: THREE.Material[] = [];

  // Shared helper so software WebGL renders translucent glass/acrylic gracefully
  // without the expensive extra transmission pass while staying visually luminous.
  const makeTransmissiveFinish = (opts: {
    color: string;
    roughness: number;
    transmission: number;
    softwareOpacity: number;
    thickness: number;
    ior: number;
    attenuationColor: string;
    attenuationDistance: number;
    clearcoat: number;
    clearcoatRoughness: number;
    sheen?: number;
    sheenColor?: string;
    envMapIntensity?: number;
    useGrain?: boolean;
  }) => {
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(opts.color),
      roughness: opts.roughness,
      roughnessMap: opts.useGrain ? frostGrainTexture : null,
      metalness: 0.0,
      transmission: isSoftwareGl ? 0 : opts.transmission,
      transparent: isSoftwareGl,
      opacity: isSoftwareGl ? opts.softwareOpacity : 1.0,
      thickness: opts.thickness,
      ior: opts.ior,
      attenuationColor: new THREE.Color(opts.attenuationColor),
      attenuationDistance: opts.attenuationDistance,
      clearcoat: opts.clearcoat,
      clearcoatRoughness: opts.clearcoatRoughness,
      sheen: opts.sheen ?? 0.22,
      sheenRoughness: 0.55,
      sheenColor: new THREE.Color(opts.sheenColor ?? '#ffffff'),
      specularIntensity: 0.85,
      specularColor: new THREE.Color('#ffffff'),
      envMapIntensity: opts.envMapIntensity ?? 0.95,
    });
    trackedDisposables.push(mat);
    return mat;
  };

  const makeCeramicFinish = (opts: {
    color: string;
    roughness: number;
    clearcoat: number;
    clearcoatRoughness: number;
    sheen: number;
    sheenColor: string;
  }) => {
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(opts.color),
      roughness: opts.roughness,
      roughnessMap: frostGrainTexture,
      metalness: 0.0,
      clearcoat: opts.clearcoat,
      clearcoatRoughness: opts.clearcoatRoughness,
      sheen: opts.sheen,
      sheenRoughness: 0.62,
      sheenColor: new THREE.Color(opts.sheenColor),
      specularIntensity: 0.55,
      envMapIntensity: 0.72,
    });
    trackedDisposables.push(mat);
    return mat;
  };

  const keycapMaterials: Record<KeycapMaterialKind, THREE.MeshPhysicalMaterial> = {
    // 1. Frosted lavender glass (airy luminous frost)
    frostedGlassLight: makeTransmissiveFinish({
      color: '#eee8fc',
      roughness: 0.34,
      transmission: 0.78,
      softwareOpacity: 0.72,
      thickness: 1.15,
      ior: 1.48,
      attenuationColor: '#bda5f2',
      attenuationDistance: 2.3,
      clearcoat: 0.34,
      clearcoatRoughness: 0.3,
      sheen: 0.35,
      sheenColor: '#ffffff',
      envMapIntensity: 1.0,
      useGrain: true,
    }),

    // 2. Frosted lavender glass (deeper mist frost)
    frostedGlassMist: makeTransmissiveFinish({
      color: '#dfd5f7',
      roughness: 0.42,
      transmission: 0.66,
      softwareOpacity: 0.76,
      thickness: 1.35,
      ior: 1.5,
      attenuationColor: '#9f82e3',
      attenuationDistance: 1.75,
      clearcoat: 0.28,
      clearcoatRoughness: 0.36,
      sheen: 0.32,
      sheenColor: '#f7f3ff',
      envMapIntensity: 0.95,
      useGrain: true,
    }),

    // 3. Soft ceramic (warm alabaster porcelain)
    ceramicAlabaster: makeCeramicFinish({
      color: '#f8f5fc',
      roughness: 0.46,
      clearcoat: 0.32,
      clearcoatRoughness: 0.34,
      sheen: 0.38,
      sheenColor: '#ffffff',
    }),

    // 4. Soft ceramic (pastel lilac bisque)
    ceramicLilac: makeCeramicFinish({
      color: '#e6ddf5',
      roughness: 0.48,
      clearcoat: 0.28,
      clearcoatRoughness: 0.38,
      sheen: 0.36,
      sheenColor: '#faf7ff',
    }),

    // 5. Soft ceramic (muted lavender-dove stone)
    ceramicDove: makeCeramicFinish({
      color: '#d8cde9',
      roughness: 0.54,
      clearcoat: 0.22,
      clearcoatRoughness: 0.44,
      sheen: 0.3,
      sheenColor: '#f1ebfc',
    }),

    // 6. Translucent purple acrylic (refined optical amethyst)
    acrylicAmethyst: makeTransmissiveFinish({
      color: '#a98ede',
      roughness: 0.14,
      transmission: 0.74,
      softwareOpacity: 0.72,
      thickness: 1.45,
      ior: 1.49,
      attenuationColor: '#6d4db8',
      attenuationDistance: 1.55,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
      sheen: 0.18,
      sheenColor: '#ede6ff',
      envMapIntensity: 1.15,
      useGrain: false,
    }),

    // 7. Translucent purple acrylic (light smoky wisteria)
    acrylicWisteria: makeTransmissiveFinish({
      color: '#c6b3ee',
      roughness: 0.18,
      transmission: 0.8,
      softwareOpacity: 0.68,
      thickness: 1.25,
      ior: 1.49,
      attenuationColor: '#8868cf',
      attenuationDistance: 1.9,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
      sheen: 0.2,
      sheenColor: '#f5f0ff',
      envMapIntensity: 1.1,
      useGrain: false,
    }),
  };

  // Internal mechanical switch stem (subtle anodized pearl-lilac visible inside translucent caps)
  const stemMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#d8cef0'),
    roughness: 0.3,
    metalness: 0.14,
    clearcoat: 0.45,
    clearcoatRoughness: 0.26,
    envMapIntensity: 0.85,
  });
  trackedDisposables.push(stemMaterial);

  // Recessed socket well lining inside the Braun-inspired architectural tray
  const socketWellMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#e1d8f1'),
    roughness: 0.76,
    metalness: 0.0,
    envMapIntensity: 0.5,
  });
  trackedDisposables.push(socketWellMaterial);

  // Precision matte alabaster architectural base plinth
  const plinthMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#f4f0fa'),
    roughness: 0.58,
    roughnessMap: frostGrainTexture,
    metalness: 0.0,
    clearcoat: 0.16,
    clearcoatRoughness: 0.48,
    sheen: 0.25,
    sheenColor: new THREE.Color('#ffffff'),
    envMapIntensity: 0.65,
  });
  trackedDisposables.push(plinthMaterial);

  // Subtle recessed inner deck inside the plinth lip
  const plinthDeckMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#eae3f6'),
    roughness: 0.68,
    metalness: 0.0,
    envMapIntensity: 0.55,
  });
  trackedDisposables.push(plinthDeckMaterial);

  // Per-cell sculpted honeycomb inlay wall material (smoothly animated on reveal)
  const createHoneycombWallMaterial = (isTranslucentHost: boolean) => {
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(isTranslucentHost ? '#f6f2ff' : '#8e71cc'),
      roughness: isTranslucentHost ? 0.24 : 0.34,
      metalness: isTranslucentHost ? 0.06 : 0.04,
      clearcoat: 0.65,
      clearcoatRoughness: 0.2,
      transparent: true,
      opacity: 0.0,
      envMapIntensity: 0.95,
    });
    trackedDisposables.push(mat);
    return mat;
  };

  // Per-cell inner honeycomb hexagonal jewel/facet material
  const createHoneycombCoreMaterial = (isTranslucentHost: boolean) => {
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(isTranslucentHost ? '#c8b4f2' : '#d6c8f3'),
      roughness: 0.28,
      metalness: 0.05,
      clearcoat: 0.5,
      clearcoatRoughness: 0.24,
      transparent: true,
      opacity: 0.0,
      envMapIntensity: 0.85,
    });
    trackedDisposables.push(mat);
    return mat;
  };

  return {
    backgroundTexture,
    contactShadowTexture,
    frostGrainTexture,
    keycapMaterials,
    stemMaterial,
    socketWellMaterial,
    plinthMaterial,
    plinthDeckMaterial,
    createHoneycombWallMaterial,
    createHoneycombCoreMaterial,
    dispose() {
      backgroundTexture.dispose();
      contactShadowTexture.dispose();
      frostGrainTexture.dispose();
      for (const m of trackedDisposables) {
        m.dispose();
      }
      trackedDisposables.length = 0;
    },
  };
}
