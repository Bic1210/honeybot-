import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SculptureConfig } from './sculptureConfig';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates the tactile spherical concave dish depression at (x, z) on a keycap crown.
 */
export function evaluateKeycapDishOffset(
  x: number,
  z: number,
  width: number,
  dishDepth: number,
): number {
  const r = Math.hypot(x, z);
  const dishRadius = width * 0.42;
  if (r >= dishRadius) return 0;
  const u = r / dishRadius;
  // Smooth raised-cosine dome depression: crisp shoulder transition, gentle center dish
  const profile = 0.5 * (1 + Math.cos(Math.PI * u));
  return dishDepth * Math.pow(profile, 1.35);
}

/**
 * Creates a sculpted tactile mechanical keycap geometry:
 * - Generous rounded fillets (RoundedBoxGeometry)
 * - Subtle inward wall taper from skirt to crown (SA/Braun keycap ergonomics)
 * - Gentle spherical concave fingertip dish on the top face
 * - Bottom-center pivot at y = 0 so it seats cleanly inside the plinth socket
 */
export function createKeycapGeometry(
  width: number,
  height: number,
  radius: number,
  dishDepth: number,
  topTaper: number,
): THREE.BufferGeometry {
  const clampedRadius = Math.min(radius, width * 0.32, height * 0.36);
  const geom = new RoundedBoxGeometry(width, height, width, 6, clampedRadius);

  // Shift bottom flush to y = 0
  geom.translate(0, height * 0.5, 0);

  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const yNorm = THREE.MathUtils.clamp(y / height, 0, 1);

    // 1. Subtle ergonomic taper toward top crown
    const taperMask = smoothstep(0.14, 0.94, yNorm);
    const scaleXZ = 1 - topTaper * taperMask;
    x *= scaleXZ;
    z *= scaleXZ;

    // 2. Tactile concave dish on the top crown surface
    if (yNorm > 0.78) {
      const topMask = smoothstep(0.78, 0.98, yNorm);
      const dish = evaluateKeycapDishOffset(x, z, width * (1 - topTaper), dishDepth);
      y -= dish * topMask;
    }

    pos.setXYZ(i, x, y, z);
  }

  pos.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function safeMergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = parts.map((raw) => {
    const geom = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!geom.attributes.normal) {
      geom.computeVertexNormals();
    }
    // Keep only position + normal so attribute sets match across Box, Cylinder, and Extrude geometries
    for (const key of Object.keys(geom.attributes)) {
      if (key !== 'position' && key !== 'normal') {
        geom.deleteAttribute(key);
      }
    }
    return geom;
  });

  const merged = mergeGeometries(normalized, false);
  normalized.forEach((g) => g.dispose());
  parts.forEach((p) => p.dispose());

  if (!merged) {
    throw new Error('Failed to merge procedural geometry parts');
  }
  merged.computeVertexNormals();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Creates an internal Braun-inspired mechanical switch stem & collar assembly
 * seated inside/beneath each keycap (glimpsed cleanly through translucent acrylic
 * and frosted lavender glass caps).
 */
export function createSwitchStemGeometry(
  cubeWidth: number,
  height: number,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const stemHeight = Math.max(0.24, height * 0.56);

  // 1. Inner cylindrical switch column
  const column = new THREE.CylinderGeometry(
    cubeWidth * 0.16,
    cubeWidth * 0.19,
    stemHeight,
    24,
  );
  column.translate(0, stemHeight * 0.5 + 0.02, 0);
  parts.push(column);

  // 2. Subtle precision flange collar near base
  const collar = new THREE.CylinderGeometry(
    cubeWidth * 0.27,
    cubeWidth * 0.29,
    0.075,
    24,
  );
  collar.translate(0, 0.055, 0);
  parts.push(collar);

  // 3. Tactile MX-inspired cross-stem ribs near crown interior
  const barW = cubeWidth * 0.3;
  const barT = cubeWidth * 0.065;
  const barH = Math.min(0.16, stemHeight * 0.35);

  const barA = new THREE.BoxGeometry(barW, barH, barT);
  barA.translate(0, stemHeight - barH * 0.35, 0);
  parts.push(barA);

  const barB = new THREE.BoxGeometry(barT, barH, barW);
  barB.translate(0, stemHeight - barH * 0.35, 0);
  parts.push(barB);

  return safeMergeParts(parts);
}

/**
 * Creates a regular hexagonal 2D path centered at (cx, cy).
 */
function createHexPoints(
  cx: number,
  cy: number,
  radius: number,
  rotationRad: number,
): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = rotationRad + (i * Math.PI) / 3;
    pts.push(
      new THREE.Vector2(
        cx + Math.cos(angle) * radius,
        cy + Math.sin(angle) * radius,
      ),
    );
  }
  return pts;
}

function makeHexRingGeometry(
  outerR: number,
  innerR: number,
  depth: number,
  bevelSize: number,
  rotationRad: number,
): THREE.BufferGeometry {
  const outerPts = createHexPoints(0, 0, outerR, rotationRad);
  const shape = new THREE.Shape(outerPts);

  const innerPts = createHexPoints(0, 0, innerR, rotationRad).reverse();
  const hole = new THREE.Path(innerPts);
  shape.holes.push(hole);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize * 0.85,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 1,
  });

  // Orient flat in XZ plane, bottom at y = 0
  geom.rotateX(-Math.PI / 2);
  geom.translate(0, bevelSize * 0.85, 0);
  return geom;
}

function makeHexPrismGeometry(
  radius: number,
  depth: number,
  bevelSize: number,
  rotationRad: number,
): THREE.BufferGeometry {
  const pts = createHexPoints(0, 0, radius, rotationRad);
  const shape = new THREE.Shape(pts);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize * 0.85,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 1,
  });

  geom.rotateX(-Math.PI / 2);
  geom.translate(0, bevelSize * 0.85, 0);
  return geom;
}

/**
 * Conforms a geometry resting in XZ to follow the subtle concave dish curvature
 * of the keycap crown so the honeycomb relief feels machined directly into the keycap.
 */
function conformToKeycapDish(
  geom: THREE.BufferGeometry,
  crownWidth: number,
  dishDepth: number,
): void {
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const dish = evaluateKeycapDishOffset(x, z, crownWidth, dishDepth);
    pos.setY(i, y - dish);
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
}

/**
 * Creates the geometric honeycomb inlay pair for a keycap:
 * 1) `wallGeometry`: Precision beveled hexagonal cell ring + subtle 6-spoke lattice bridges
 *    aligned across the 5x5 grid so clicking adjacent cubes reveals an interlocking geometric honeycomb.
 * 2) `coreGeometry`: Recessed miniature inner hexagonal facet nested inside the cell ring.
 */
export function createHoneycombInlayGeometries(
  cubeWidth: number,
  topTaper: number,
  dishDepth: number,
  tier: number,
): {
  wallGeometry: THREE.BufferGeometry;
  coreGeometry: THREE.BufferGeometry;
} {
  const crownWidth = cubeWidth * (1 - topTaper);
  // Orient hexagons at 30 deg so flat edges align harmoniously in the isometric view
  const hexRotation = Math.PI / 6;

  // Tier subtly modulates cell scale for a sophisticated Nonogram/architectural rhythm
  const outerR = crownWidth * (0.31 + tier * 0.012);
  const innerR = outerR * 0.72;
  const wallDepth = 0.022;
  const bevel = 0.008;

  const wallParts: THREE.BufferGeometry[] = [];

  // Primary hexagonal cell wall
  const mainRing = makeHexRingGeometry(outerR, innerR, wallDepth, bevel, hexRotation);
  wallParts.push(mainRing);

  // Six delicate radial honeycomb connector ribs extending from the hex vertices
  // toward the crown perimeter so revealed adjacent cubes visually weave into a honeycomb mesh
  const ribLength = crownWidth * 0.135;
  const ribThickness = crownWidth * 0.044;
  for (let i = 0; i < 6; i++) {
    const angle = hexRotation + (i * Math.PI) / 3;
    const rib = new THREE.BoxGeometry(ribLength, wallDepth + bevel * 1.1, ribThickness);
    const radialDist = outerR + ribLength * 0.36;
    rib.rotateY(-angle);
    rib.translate(
      Math.cos(angle) * radialDist,
      (wallDepth + bevel * 1.1) * 0.5,
      Math.sin(angle) * radialDist,
    );
    wallParts.push(rib);
  }

  const wallGeometry = safeMergeParts(wallParts);
  conformToKeycapDish(wallGeometry, crownWidth, dishDepth);

  // Inner tactile hexagonal facet jewel seated inside the honeycomb cell
  const coreGeometry = makeHexPrismGeometry(
    innerR * 0.76,
    0.014,
    0.006,
    hexRotation,
  );
  conformToKeycapDish(coreGeometry, crownWidth, dishDepth);

  return { wallGeometry, coreGeometry };
}

/**
 * Creates the minimalist Braun-inspired architectural plinth tray & recessed deck
 * that houses the 5x5 keycap grid so the sculpture feels like a physical industrial design object.
 */
export function createPlinthGeometries(config: SculptureConfig): {
  outerBody: THREE.BufferGeometry;
  innerDeck: THREE.BufferGeometry;
  socketRing: THREE.BufferGeometry;
} {
  const step = config.cubeWidth + config.cubeGap;
  const gridSpan = config.gridSize * step - config.cubeGap;

  // Generous calm perimeter framing like a Dieter Rams desk instrument
  const outerSpan = gridSpan + 0.64;
  const outerHeight = 0.34;
  const outerBody = new RoundedBoxGeometry(
    outerSpan,
    outerHeight,
    outerSpan,
    6,
    0.16,
  );
  // Top face of plinth sits at y = 0.04; bottom rests at y = -0.30
  outerBody.translate(0, -outerHeight * 0.5 + 0.04, 0);

  // Slightly recessed inner deck framing the 5x5 keycap array
  const deckSpan = gridSpan + 0.24;
  const innerDeck = new RoundedBoxGeometry(deckSpan, 0.04, deckSpan, 4, 0.09);
  innerDeck.translate(0, 0.032, 0);

  // Individual recessed socket rim beneath each keycap (instanced 25x)
  const socketSize = config.cubeWidth + 0.05;
  const socketRing = new RoundedBoxGeometry(socketSize, 0.05, socketSize, 3, 0.11);
  socketRing.translate(0, 0.038, 0);

  return { outerBody, innerDeck, socketRing };
}
