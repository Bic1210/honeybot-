/**
 * Editable Scene Configuration
 * ----------------------------
 * Adjust grid layout, topographic heights, material recipes, wave dynamics,
 * press-and-release spring feel, honeycomb reveal styling, lighting, and camera
 * framing in one lightweight config module for hero-section customization.
 */

export type KeycapMaterialKind =
  | 'frostedGlassLight'
  | 'frostedGlassMist'
  | 'ceramicAlabaster'
  | 'ceramicLilac'
  | 'ceramicDove'
  | 'acrylicAmethyst'
  | 'acrylicWisteria';

export interface KeycapCellSpec {
  row: number;
  col: number;
  /** Resting height of the rounded keycap cube (world units) */
  baseHeight: number;
  /** Curated material finish */
  material: KeycapMaterialKind;
  /** Target height shift when honeycomb cell is revealed */
  revealedHeightDelta: number;
  /** Honeycomb relief elevation style (0 = inner cell, 1 = outer ring, 2 = crest) */
  honeycombTier: number;
}

export interface SculptureConfig {
  gridSize: number;
  cubeWidth: number;
  cubeGap: number;
  cubeRadius: number;
  topDishDepth: number;
  topTaper: number;

  /** Hover cascading wave physics */
  wave: {
    radius: number;
    maxLift: number;
    pointerSmoothness: number;
    cascadeDelayFactor: number;
    idleBreathAmplitude: number;
    idleBreathSpeed: number;
  };

  /** Tactile mechanical press-and-release spring physics */
  spring: {
    stiffness: number;
    damping: number;
    pressDepth: number;
    releaseImpulse: number;
    neighborRippleStrength: number;
  };

  /** Orthographic isometric hero camera */
  camera: {
    frustumSize: number;
    elevationAngleDeg: number;
    azimuthAngleDeg: number;
    parallaxStrength: number;
    lookAtY: number;
  };

  /** Dreamy white-to-lavender diffused backdrop stops */
  backdrop: {
    innerWhite: string;
    midPearl: string;
    outerLavender: string;
    edgeWisteria: string;
  };

  /** Curated 5x5 abstract landscape heights (row-major, 0..4) */
  heightMap: number[][];

  /** Curated 5x5 material distribution (row-major, 0..4) */
  materialMap: KeycapMaterialKind[][];

  /** Curated Nonogram-inspired honeycomb height terrace targets */
  honeycombTierMap: number[][];
}

export const SCULPTURE_CONFIG: SculptureConfig = {
  gridSize: 5,
  cubeWidth: 0.88,
  cubeGap: 0.13,
  cubeRadius: 0.145,
  topDishDepth: 0.042,
  topTaper: 0.055,

  wave: {
    radius: 2.35,
    maxLift: 0.42,
    pointerSmoothness: 10.5,
    cascadeDelayFactor: 0.14,
    idleBreathAmplitude: 0.032,
    idleBreathSpeed: 0.85,
  },

  spring: {
    stiffness: 240,
    damping: 19,
    pressDepth: 0.28,
    releaseImpulse: 1.45,
    neighborRippleStrength: 0.11,
  },

  camera: {
    frustumSize: 7.45,
    elevationAngleDeg: 35.264, // True isometric elevation arctan(1 / sqrt(2))
    azimuthAngleDeg: 45,
    parallaxStrength: 0.045,
    lookAtY: 0.34,
  },

  backdrop: {
    innerWhite: '#ffffff',
    midPearl: '#f8f5fd',
    outerLavender: '#ede6f9',
    edgeWisteria: '#e1d7f4',
  },

  // Subtle abstract topographic landscape: gentle diagonal terraced ridge & quiet valleys
  heightMap: [
    [0.64, 0.86, 1.04, 0.78, 0.58],
    [0.82, 1.18, 0.94, 1.12, 0.72],
    [0.98, 0.76, 1.32, 0.88, 0.96],
    [0.70, 1.08, 0.84, 1.20, 0.68],
    [0.56, 0.74, 1.02, 0.80, 0.62],
  ],

  // Balanced editorial curation across frosted lavender glass, soft ceramic, and translucent purple acrylic
  materialMap: [
    [
      'ceramicAlabaster',
      'frostedGlassLight',
      'acrylicWisteria',
      'ceramicLilac',
      'frostedGlassMist',
    ],
    [
      'frostedGlassMist',
      'acrylicAmethyst',
      'ceramicAlabaster',
      'frostedGlassLight',
      'ceramicDove',
    ],
    [
      'ceramicLilac',
      'frostedGlassLight',
      'acrylicAmethyst',
      'ceramicAlabaster',
      'acrylicWisteria',
    ],
    [
      'acrylicWisteria',
      'ceramicDove',
      'frostedGlassMist',
      'acrylicAmethyst',
      'frostedGlassLight',
    ],
    [
      'frostedGlassLight',
      'ceramicAlabaster',
      'ceramicLilac',
      'frostedGlassMist',
      'ceramicAlabaster',
    ],
  ],

  // Geometric honeycomb terrace tiers (center crest = 2, hex ring = 1, outer corners = 0)
  honeycombTierMap: [
    [0, 1, 1, 1, 0],
    [1, 2, 2, 2, 1],
    [1, 2, 3, 2, 1],
    [1, 2, 2, 2, 1],
    [0, 1, 1, 1, 0],
  ],
};

export function buildCellSpecs(config: SculptureConfig): KeycapCellSpec[] {
  const specs: KeycapCellSpec[] = [];
  for (let row = 0; row < config.gridSize; row++) {
    for (let col = 0; col < config.gridSize; col++) {
      const baseHeight = config.heightMap[row][col];
      const honeycombTier = config.honeycombTierMap[row][col];
      // When revealed, cubes subtly harmonize into a stepped honeycomb relief terrace
      const targetHoneycombHeight = 0.72 + honeycombTier * 0.19;
      specs.push({
        row,
        col,
        baseHeight,
        material: config.materialMap[row][col],
        revealedHeightDelta: targetHoneycombHeight - baseHeight,
        honeycombTier,
      });
    }
  }
  return specs;
}
