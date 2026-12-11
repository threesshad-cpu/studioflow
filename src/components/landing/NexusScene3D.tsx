"use client";

import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { DESCRIBE_BRIEFS, GALLERY_ARTWORKS } from "@/components/landing/nexusData";

type NexusScene3DProps = {
  scrollProgressRef: MutableRefObject<number>;
  pointerRef?: MutableRefObject<{ x: number; y: number }>;
  selectedBriefIdx: number;
  selectedBranchIdx: number;
  selectedArtworkIdx: number;
  onSelectArtwork: (idx: number) => void;
  onEnterDescribe?: () => void;
  onSelectBrief?: (idx: number) => void;
  onSelectBranch?: (idx: number) => void;
  isMobile: boolean;
  reducedMotion: boolean;
};

// Stage anchor centers in world space (right-aligned for desktop editorial split)
const STAGE_CENTERS = [
  new THREE.Vector3(2.08, 0.08, 0.0),
  new THREE.Vector3(2.18, 0.08, -12.0),
  new THREE.Vector3(2.22, 0.06, -24.0),
  new THREE.Vector3(2.14, 0.06, -36.0),
  new THREE.Vector3(2.12, 0.14, -48.5),
];

// Curved camera keyframes along the 5 Z-separated environments
const CAM_POSITIONS_DESKTOP = [
  new THREE.Vector3(-0.08, 0.22, 7.55),
  new THREE.Vector3(0.28, 0.42, -3.95),
  new THREE.Vector3(0.42, 0.45, -15.85),
  new THREE.Vector3(0.16, 0.32, -27.95),
  new THREE.Vector3(0.02, 0.3, -40.25),
];

const CAM_TARGETS_DESKTOP = [
  new THREE.Vector3(0.18, 0.04, 0.0),
  new THREE.Vector3(0.32, 0.06, -12.0),
  new THREE.Vector3(0.36, 0.06, -24.0),
  new THREE.Vector3(0.26, 0.04, -36.0),
  new THREE.Vector3(0.3, 0.08, -48.5),
];

// Mobile camera frames each 3D stage cleanly in the upper half above the narrative card
const CAM_POSITIONS_MOBILE = [
  new THREE.Vector3(2.08, -0.4, 11.2),
  new THREE.Vector3(2.18, -0.35, -0.6),
  new THREE.Vector3(2.22, -0.35, -12.6),
  new THREE.Vector3(2.14, -0.38, -24.7),
  new THREE.Vector3(2.12, -0.34, -37.1),
];

const CAM_TARGETS_MOBILE = [
  new THREE.Vector3(2.08, -1.72, 0.0),
  new THREE.Vector3(2.18, -1.68, -12.0),
  new THREE.Vector3(2.22, -1.68, -24.0),
  new THREE.Vector3(2.14, -1.72, -36.0),
  new THREE.Vector3(2.12, -1.66, -48.5),
];

const BRIEF_PLANE_DIMS: Array<[number, number, number]> = [
  [2.82, 2.15, 0.032],
  [2.6, 1.98, 0.032],
  [2.38, 1.82, 0.032],
];

const GENERATE_PLANE_DIMS: Array<[number, number, number]> = [
  [2.34, 1.48, 0.026],
  [2.18, 1.38, 0.026],
  [2.02, 1.28, 0.026],
  [1.88, 1.18, 0.026],
];

function createRoundedCardShape(width: number, height: number, radius: number): THREE.Shape {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw * 0.45, hh * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

function createRoundedGlassGeometry(
  width: number,
  height: number,
  depth = 0.028,
  radius = 0.14
): { fillGeo: THREE.BufferGeometry; borderGeo: THREE.BufferGeometry } {
  const shape = createRoundedCardShape(width, height, radius);
  const fillGeo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.008,
    bevelThickness: 0.008,
  });
  fillGeo.center();

  // Normalized 0..1 planar UVs so glassTexture maps smoothly edge-to-edge
  const posAttr = fillGeo.attributes.position;
  const uvs = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i++) {
    uvs[i * 2] = (posAttr.getX(i) + width / 2) / width;
    uvs[i * 2 + 1] = (posAttr.getY(i) + height / 2) / height;
  }
  fillGeo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));

  const borderPts = shape.getPoints(36).map((pt) => new THREE.Vector3(pt.x, pt.y, depth / 2 + 0.01));
  const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);

  return { fillGeo, borderGeo };
}

function createChamferedCubeGeometry(size: number): {
  cubeGeo: THREE.BufferGeometry;
  edgeGeo: THREE.BufferGeometry;
} {
  const bevel = size * 0.12;
  const inner = size - bevel * 2;
  const shape = createRoundedCardShape(inner, inner, size * 0.08);
  const cubeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: inner,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  cubeGeo.center();

  const edgeGeo = new THREE.EdgesGeometry(cubeGeo, 24);
  return { cubeGeo, edgeGeo };
}

export function NexusScene3D({
  scrollProgressRef,
  selectedBriefIdx,
  selectedBranchIdx,
  selectedArtworkIdx,
  onSelectArtwork,
  onEnterDescribe,
  onSelectBrief,
  onSelectBranch,
  isMobile,
  reducedMotion,
}: NexusScene3DProps) {
  const { camera } = useThree();

  // 01 ENTER refs
  const heroClusterRef = useRef<THREE.Group>(null);
  const heroPavilionGroupRef = useRef<THREE.Group>(null);
  const heroRingOuterRef = useRef<THREE.Group>(null);
  const heroRingInnerRef = useRef<THREE.Group>(null);
  const heroCoreMatRef = useRef<THREE.ShaderMaterial>(null);
  const heroDragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    baseRotY: number;
    baseRotX: number;
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    baseRotY: 0,
    baseRotX: 0,
  });
  const heroManualRotRef = useRef({ x: 0, y: 0 });

  // 02 DESCRIBE refs
  const describeGroupRef = useRef<THREE.Group>(null);
  const describeRingRef = useRef<THREE.Group>(null);
  const briefLayerRefs = useRef<Array<THREE.Group | null>>([]);
  const briefStreamRef = useRef<THREE.Mesh>(null);

  // 03 CLARIFY refs
  const clarifyGroupRef = useRef<THREE.Group>(null);
  const clarifyRingRef = useRef<THREE.Group>(null);
  const branchMatRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const branchNodeRefs = useRef<Array<THREE.Group | null>>([]);

  // 04 GENERATE refs
  const generateGroupRef = useRef<THREE.Group>(null);
  const layerRefs = useRef<Array<THREE.Group | null>>([]);

  // 05 INSPECT refs
  const galleryGroupRef = useRef<THREE.Group>(null);
  const artworkRefs = useRef<Array<THREE.Group | null>>([]);

  const particlesRef = useRef<THREE.Points>(null);

  const hoveredArtworkRef = useRef<number | null>(null);
  const heroHoverRef = useRef<boolean>(false);
  const dragStateRef = useRef<{ active: boolean; startX: number; baseRotY: number }>({
    active: false,
    startX: 0,
    baseRotY: 0,
  });
  const artworkRotYRef = useRef<number[]>([0, 0, 0, 0]);
  const smoothedProgressRef = useRef(scrollProgressRef.current);

  const desiredCamPos = useMemo(() => new THREE.Vector3(), []);
  const desiredTarget = useMemo(() => new THREE.Vector3(), []);
  const currentTarget = useMemo(() => new THREE.Vector3(0.18, 0.04, 0), []);
  const briefColor = useMemo(() => new THREE.Color(), []);

  // Smooth CatmullRom camera curves for desktop & mobile
  const { camPosCurve, camTargetCurve } = useMemo(() => {
    const posPts = isMobile ? CAM_POSITIONS_MOBILE : CAM_POSITIONS_DESKTOP;
    const tgtPts = isMobile ? CAM_TARGETS_MOBILE : CAM_TARGETS_DESKTOP;
    return {
      camPosCurve: new THREE.CatmullRomCurve3(posPts, false, "catmullrom", 0.35),
      camTargetCurve: new THREE.CatmullRomCurve3(tgtPts, false, "catmullrom", 0.35),
    };
  }, [isMobile]);

  // Snap camera immediately on mount or layout-mode switch so hash-restored refreshes start on target
  useEffect(() => {
    const initialP = Math.max(0, Math.min(1, scrollProgressRef.current));
    smoothedProgressRef.current = initialP;
    camPosCurve.getPoint(initialP, desiredCamPos);
    camTargetCurve.getPoint(initialP, desiredTarget);
    camera.position.copy(desiredCamPos);
    currentTarget.copy(desiredTarget);
    camera.lookAt(currentTarget);
  }, [camera, camPosCurve, camTargetCurve, currentTarget, desiredCamPos, desiredTarget, scrollProgressRef]);

  // Load distinct per-stage local artwork textures and dispose on unmount
  const { textures, heroIslandTex, describeTextures, clarifyTextures, generateTex } = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const loadTex = (src: string) => {
      const tex = loader.load(src);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      return tex;
    };
    return {
      textures: GALLERY_ARTWORKS.map((item) => loadTex(item.src)),
      heroIslandTex: loadTex("/images/hero-island.jpg"),
      describeTextures: [
        loadTex("/images/stages/describe-glasshouse.jpg"),
        loadTex("/samples/fal-live-test.jpg"),
        loadTex("/images/hero-studio.jpg"),
      ],
      clarifyTextures: [
        loadTex("/images/stages/clarify-mood.jpg"),
        loadTex("/images/stages/clarify-lighting.jpg"),
        loadTex("/images/stages/clarify-style.jpg"),
      ],
      generateTex: loadTex("/images/stages/generate-synthesis.jpg"),
    };
  }, []);

  useEffect(() => {
    return () => {
      textures.forEach((tex) => tex.dispose());
      heroIslandTex.dispose();
      describeTextures.forEach((tex) => tex.dispose());
      clarifyTextures.forEach((tex) => tex.dispose());
      generateTex.dispose();
    };
  }, [textures, heroIslandTex, describeTextures, clarifyTextures, generateTex]);

  // Procedural rounded glass textures, volumetric plasma core shader, and glow sprites
  const { glassTexture, glowTexture, plasmaOrbShader, outerRimShader, heroBackdropShader } = useMemo(() => {
    const gCanvas = document.createElement("canvas");
    gCanvas.width = 256;
    gCanvas.height = 256;
    const gCtx = gCanvas.getContext("2d");
    if (gCtx) {
      const grad = gCtx.createLinearGradient(0, 0, 256, 256);
      grad.addColorStop(0, "rgba(186, 230, 253, 0.42)");
      grad.addColorStop(0.35, "rgba(56, 189, 248, 0.16)");
      grad.addColorStop(0.7, "rgba(37, 99, 235, 0.14)");
      grad.addColorStop(1, "rgba(139, 92, 246, 0.28)");
      gCtx.fillStyle = grad;
      gCtx.fillRect(0, 0, 256, 256);

      const spec = gCtx.createLinearGradient(0, 24, 210, 220);
      spec.addColorStop(0, "rgba(255,255,255,0)");
      spec.addColorStop(0.44, "rgba(224,242,254,0.22)");
      spec.addColorStop(0.56, "rgba(255,255,255,0)");
      gCtx.fillStyle = spec;
      gCtx.fillRect(0, 0, 256, 256);
    }
    const gTex = new THREE.CanvasTexture(gCanvas);
    gTex.colorSpace = THREE.SRGBColorSpace;

    const rCanvas = document.createElement("canvas");
    rCanvas.width = 256;
    rCanvas.height = 256;
    const rCtx = rCanvas.getContext("2d");
    if (rCtx) {
      const rg = rCtx.createRadialGradient(128, 128, 4, 128, 128, 128);
      rg.addColorStop(0, "rgba(224, 242, 254, 0.95)");
      rg.addColorStop(0.22, "rgba(56, 189, 248, 0.62)");
      rg.addColorStop(0.52, "rgba(37, 99, 235, 0.24)");
      rg.addColorStop(0.8, "rgba(99, 102, 241, 0.08)");
      rg.addColorStop(1, "rgba(5, 10, 22, 0)");
      rCtx.fillStyle = rg;
      rCtx.fillRect(0, 0, 256, 256);
    }
    const rTex = new THREE.CanvasTexture(rCanvas);
    rTex.colorSpace = THREE.SRGBColorSpace;

    // Translucent Sapphire Glass Shell Shader (reveals inner faceted crystal core)
    const plasmaMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uHover: { value: 0 },
      },
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDirW = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform float uHover;
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        varying vec3 vLocalPos;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(vViewDirW);
          vec3 L = normalize(vec3(-0.62, 0.72, 0.85));
          vec3 L2 = normalize(vec3(0.75, -0.45, 0.35));

          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 2.15);
          float diffuse = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
          float backGlow = clamp(dot(N, L2), 0.0, 1.0);

          // Subtle stationary caustic shimmer on the glass shell
          vec3 p = normalize(vLocalPos);
          float swirl = 0.5 + 0.5 * sin(p.x * 4.2 + p.y * 3.1 + cos(p.z * 3.8 - p.x * 2.2));
          float swirl2 = 0.5 + 0.5 * cos(p.y * 5.0 - p.z * 3.4 + p.x * 2.1);
          float energy = smoothstep(0.25, 0.92, swirl * 0.6 + swirl2 * 0.4);

          vec3 deepNavy = vec3(0.04, 0.14, 0.4);
          vec3 cobalt = vec3(0.14, 0.45, 0.9);
          vec3 cyan = vec3(0.24, 0.78, 0.99);
          vec3 iceWhite = vec3(0.88, 0.97, 1.0);
          vec3 violetRim = vec3(0.5, 0.42, 0.98);

          vec3 base = mix(deepNavy, cobalt, diffuse * 0.82);
          base = mix(base, cyan, energy * 0.42 * diffuse);
          base += violetRim * backGlow * 0.32;

          // Crisp upper-left glass specular sheen + bright Fresnel rim
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 72.0);
          float coreCenter = pow(ndotv, 2.2) * (0.2 + 0.18 * energy);

          vec3 col = base
            + cyan * coreCenter * 0.35
            + mix(cyan, iceWhite, fresnel * 0.65) * fresnel * (1.25 + uHover * 0.35)
            + iceWhite * spec * 0.85;

          float alpha = clamp(0.24 + fresnel * 0.68 + spec * 0.5, 0.24, 0.92);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    // Soft outer glowing atmosphere shell around the orb
    const rimMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {},
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDirW = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          float ndotv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDirW))), 0.0, 1.0);
          float rim = pow(1.0 - ndotv, 3.2);
          vec3 col = vec3(0.26, 0.75, 0.99) * rim * 0.95;
          gl_FragColor = vec4(col, rim * 0.65);
        }
      `,
    });

    // Full-Page Edge-Feathered Floating Pavilion Shader (seamless blend into #050a16)
    const heroBackdropMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uMap: { value: heroIslandTex },
        uHover: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uHover;
        varying vec2 vUv;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          // Smooth left-side text fade + soft top/bottom/right edge feathering
          float fadeLeft = smoothstep(0.02, 0.34, vUv.x);
          float fadeRight = smoothstep(1.0, 0.84, vUv.x);
          float fadeTop = smoothstep(1.0, 0.8, vUv.y);
          float fadeBottom = smoothstep(0.0, 0.22, vUv.y);
          float alpha = fadeLeft * fadeRight * fadeTop * fadeBottom;
          vec3 col = tex.rgb * (1.0 + uHover * 0.08);
          gl_FragColor = vec4(col, alpha * 0.96);
        }
      `,
    });

    return {
      glassTexture: gTex,
      glowTexture: rTex,
      plasmaOrbShader: plasmaMat,
      outerRimShader: rimMat,
      heroBackdropShader: heroBackdropMat,
    };
  }, [heroIslandTex]);

  useEffect(() => {
    return () => {
      glassTexture.dispose();
      glowTexture.dispose();
      plasmaOrbShader.dispose();
      outerRimShader.dispose();
      heroBackdropShader.dispose();
    };
  }, [glassTexture, glowTexture, plasmaOrbShader, outerRimShader, heroBackdropShader]);

  // Rounded glass & chamfered crystal geometries across all stages
  const roundedGeos = useMemo(() => {
    const heroGlass = createRoundedGlassGeometry(1.66, 2.0, 0.026, 0.15);
    const briefCards = BRIEF_PLANE_DIMS.map(([w, h, d]) =>
      createRoundedGlassGeometry(w, h, d, 0.14)
    );
    const briefArtPlanes = BRIEF_PLANE_DIMS.map(([w, h]) => {
      const pw = w - 0.08;
      const ph = h - 0.08;
      const geo = new THREE.ShapeGeometry(createRoundedCardShape(pw, ph, 0.12));
      const pos = geo.attributes.position;
      const uvs = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uvs[i * 2] = (pos.getX(i) + pw / 2) / pw;
        uvs[i * 2 + 1] = (pos.getY(i) + ph / 2) / ph;
      }
      geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      return geo;
    });
    const clarifyCube = createChamferedCubeGeometry(0.56);
    const clarifyCardFrame = createRoundedGlassGeometry(1.24, 1.66, 0.036, 0.12);
    const clarifyCardPlane = new THREE.ShapeGeometry(createRoundedCardShape(1.14, 1.56, 0.1));
    const ccPos = clarifyCardPlane.attributes.position;
    const ccUvs = new Float32Array(ccPos.count * 2);
    for (let i = 0; i < ccPos.count; i++) {
      ccUvs[i * 2] = (ccPos.getX(i) + 1.14 / 2) / 1.14;
      ccUvs[i * 2 + 1] = (ccPos.getY(i) + 1.56 / 2) / 1.56;
    }
    clarifyCardPlane.setAttribute("uv", new THREE.BufferAttribute(ccUvs, 2));
    const generateCards = GENERATE_PLANE_DIMS.map(([w, h, d]) =>
      createRoundedGlassGeometry(w, h, d, 0.13)
    );
    const inspectFrame = createRoundedGlassGeometry(2.06, 1.4, 0.04, 0.12);
    const inspectArtPlane = new THREE.ShapeGeometry(createRoundedCardShape(1.92, 1.26, 0.09));
    // Planar 0..1 UVs for artwork textures
    const artPos = inspectArtPlane.attributes.position;
    const artUvs = new Float32Array(artPos.count * 2);
    for (let i = 0; i < artPos.count; i++) {
      artUvs[i * 2] = (artPos.getX(i) + 1.92 / 2) / 1.92;
      artUvs[i * 2 + 1] = (artPos.getY(i) + 1.26 / 2) / 1.26;
    }
    inspectArtPlane.setAttribute("uv", new THREE.BufferAttribute(artUvs, 2));

    // Hero Floating Pavilion rounded frame + planar 0..1 UV artwork face
    const heroPavilionFrame = createRoundedGlassGeometry(3.04, 2.02, 0.045, 0.16);
    const heroPavilionPlane = new THREE.ShapeGeometry(createRoundedCardShape(2.92, 1.9, 0.13));
    const hpPos = heroPavilionPlane.attributes.position;
    const hpUvs = new Float32Array(hpPos.count * 2);
    for (let i = 0; i < hpPos.count; i++) {
      hpUvs[i * 2] = (hpPos.getX(i) + 2.92 / 2) / 2.92;
      hpUvs[i * 2 + 1] = (hpPos.getY(i) + 1.9 / 2) / 1.9;
    }
    heroPavilionPlane.setAttribute("uv", new THREE.BufferAttribute(hpUvs, 2));

    // Rounded artwork face for 04 GENERATE front layer
    const [gw, gh] = GENERATE_PLANE_DIMS[3];
    const genArtPlane = new THREE.ShapeGeometry(createRoundedCardShape(gw - 0.08, gh - 0.08, 0.09));
    const genPos = genArtPlane.attributes.position;
    const genUvs = new Float32Array(genPos.count * 2);
    const gaw = gw - 0.08;
    const gah = gh - 0.08;
    for (let i = 0; i < genPos.count; i++) {
      genUvs[i * 2] = (genPos.getX(i) + gaw / 2) / gaw;
      genUvs[i * 2 + 1] = (genPos.getY(i) + gah / 2) / gah;
    }
    genArtPlane.setAttribute("uv", new THREE.BufferAttribute(genUvs, 2));

    return {
      heroGlass,
      heroPavilionFrame,
      heroPavilionPlane,
      briefCards,
      briefArtPlanes,
      clarifyCube,
      clarifyCardFrame,
      clarifyCardPlane,
      generateCards,
      inspectFrame,
      inspectArtPlane,
      genArtPlane,
    };
  }, []);

  useEffect(() => {
    return () => {
      roundedGeos.heroGlass.fillGeo.dispose();
      roundedGeos.heroGlass.borderGeo.dispose();
      roundedGeos.heroPavilionFrame.fillGeo.dispose();
      roundedGeos.heroPavilionFrame.borderGeo.dispose();
      roundedGeos.heroPavilionPlane.dispose();
      roundedGeos.briefCards.forEach((c) => {
        c.fillGeo.dispose();
        c.borderGeo.dispose();
      });
      roundedGeos.briefArtPlanes.forEach((g) => g.dispose());
      roundedGeos.clarifyCube.cubeGeo.dispose();
      roundedGeos.clarifyCube.edgeGeo.dispose();
      roundedGeos.clarifyCardFrame.fillGeo.dispose();
      roundedGeos.clarifyCardFrame.borderGeo.dispose();
      roundedGeos.clarifyCardPlane.dispose();
      roundedGeos.generateCards.forEach((c) => {
        c.fillGeo.dispose();
        c.borderGeo.dispose();
      });
      roundedGeos.inspectFrame.fillGeo.dispose();
      roundedGeos.inspectFrame.borderGeo.dispose();
      roundedGeos.inspectArtPlane.dispose();
      roundedGeos.genArtPlane.dispose();
    };
  }, [roundedGeos]);

  useEffect(() => {
    return () => {
      dragStateRef.current.active = false;
      heroDragRef.current.active = false;
      if (typeof document !== "undefined") document.body.style.cursor = "";
    };
  }, []);

  // Procedural branching curves (core tube + outer glow sheath) for 03 CLARIFY
  const clarifyTubes = useMemo(() => {
    const branches = [
      [new THREE.Vector3(-1.12, 0.08, 0.55), new THREE.Vector3(-0.05, 0.68, 0.12), new THREE.Vector3(1.12, 0.92, -0.45)],
      [new THREE.Vector3(-1.12, 0.08, 0.55), new THREE.Vector3(-0.28, -0.32, 0.38), new THREE.Vector3(0.55, -0.58, 0.15)],
      [new THREE.Vector3(-1.12, 0.08, 0.55), new THREE.Vector3(0.2, -0.22, -0.15), new THREE.Vector3(1.52, -0.32, -0.85)],
    ];
    return branches.map((pts) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      return {
        core: new THREE.TubeGeometry(curve, isMobile ? 16 : 28, 0.02, 8, false),
        glow: new THREE.TubeGeometry(curve, isMobile ? 16 : 28, 0.052, 8, false),
      };
    });
  }, [isMobile]);

  // Brief energy ribbon for 02 DESCRIBE
  const briefStreamGeo = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.6, -0.62, 1.05),
      new THREE.Vector3(-0.68, -0.2, 0.55),
      new THREE.Vector3(0.28, 0.14, 0.12),
      new THREE.Vector3(1.15, 0.25, -0.38),
    ]);
    return new THREE.TubeGeometry(curve, isMobile ? 16 : 28, 0.022, 8, false);
  }, [isMobile]);

  useEffect(() => {
    return () => {
      clarifyTubes.forEach((pair) => {
        pair.core.dispose();
        pair.glow.dispose();
      });
      briefStreamGeo.dispose();
    };
  }, [clarifyTubes, briefStreamGeo]);

  // Volumetric deterministic starfield particle field spanning z=+6 to -56
  const particleGeometry = useMemo(() => {
    const count = isMobile ? 95 : 280;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r1 = ((i * 9301 + 49297) % 233280) / 233280;
      const r2 = ((i * 7321 + 19417) % 233280) / 233280;
      const r3 = ((i * 4519 + 8191) % 233280) / 233280;
      positions[i * 3] = (r1 - 0.5) * 17;
      positions[i * 3 + 1] = (r2 - 0.5) * 10;
      positions[i * 3 + 2] = 5 - r3 * 60;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return geo;
  }, [isMobile]);

  useEffect(() => {
    return () => {
      particleGeometry.dispose();
    };
  }, [particleGeometry]);

  const ringSegments = isMobile ? 48 : 96;
  const sphereSegments = isMobile ? 10 : 18;

  useFrame((state, delta) => {
    const clampedDelta = Math.min(delta, 0.05);
    const t = state.clock.getElapsedTime();
    const lerpSpeed = reducedMotion ? 1 : 1 - Math.exp(-clampedDelta * 8.5);

    // Smooth exponential damping on target stage progress ONLY when navigating stages
    const targetProgress = scrollProgressRef.current;
    if (reducedMotion || Math.abs(targetProgress - smoothedProgressRef.current) < 0.0002) {
      smoothedProgressRef.current = targetProgress;
    } else {
      smoothedProgressRef.current = THREE.MathUtils.lerp(
        smoothedProgressRef.current,
        targetProgress,
        1 - Math.exp(-clampedDelta * 8.5)
      );
    }
    const p = Math.max(0, Math.min(1, smoothedProgressRef.current));

    // 1. Curved 3D camera flight across the 5 stages (completely steady when settled)
    camPosCurve.getPoint(p, desiredCamPos);
    camTargetCurve.getPoint(p, desiredTarget);

    if (reducedMotion || camera.position.distanceToSquared(desiredCamPos) < 0.000004) {
      camera.position.copy(desiredCamPos);
    } else {
      camera.position.lerp(desiredCamPos, lerpSpeed);
    }
    if (reducedMotion || currentTarget.distanceToSquared(desiredTarget) < 0.000004) {
      currentTarget.copy(desiredTarget);
    } else {
      currentTarget.lerp(desiredTarget, lerpSpeed);
    }
    camera.lookAt(currentTarget);

    // 2. 01 ENTER: Floating Spatial Pavilion + Animated Orbital Energy Rings
    if (particlesRef.current && !reducedMotion) {
      particlesRef.current.rotation.y += clampedDelta * 0.015;
    }
    if (heroClusterRef.current) {
      heroClusterRef.current.visible = p < 0.24;
      heroClusterRef.current.position.y = reducedMotion ? 0.08 : 0.08 + Math.sin(t * 0.75) * 0.055;
      heroClusterRef.current.rotation.y = THREE.MathUtils.lerp(
        heroClusterRef.current.rotation.y,
        heroManualRotRef.current.y + (reducedMotion ? 0 : Math.sin(t * 0.45) * 0.03),
        lerpSpeed
      );
      heroClusterRef.current.rotation.x = THREE.MathUtils.lerp(
        heroClusterRef.current.rotation.x,
        heroManualRotRef.current.x + (reducedMotion ? 0 : Math.cos(t * 0.52) * 0.018),
        lerpSpeed
      );
      const targetScale = heroHoverRef.current ? 1.035 : 1.0;
      heroClusterRef.current.scale.setScalar(
        THREE.MathUtils.lerp(heroClusterRef.current.scale.x, targetScale, lerpSpeed)
      );
    }
    if (heroPavilionGroupRef.current && !reducedMotion) {
      heroPavilionGroupRef.current.position.y =
        (isMobile ? 0.16 : -0.04) + Math.sin(t * 0.95) * 0.03;
    }
    heroBackdropShader.uniforms.uHover.value = THREE.MathUtils.lerp(
      heroBackdropShader.uniforms.uHover.value,
      heroHoverRef.current ? 1 : 0,
      lerpSpeed
    );
    if (heroRingOuterRef.current && !reducedMotion) {
      heroRingOuterRef.current.rotation.z += clampedDelta * 0.22;
    }
    if (heroRingInnerRef.current && !reducedMotion) {
      heroRingInnerRef.current.rotation.z -= clampedDelta * 0.32;
    }
    if (heroCoreMatRef.current) {
      heroCoreMatRef.current.uniforms.uHover.value = THREE.MathUtils.lerp(
        heroCoreMatRef.current.uniforms.uHover.value,
        heroHoverRef.current ? 1 : 0,
        lerpSpeed
      );
    }

    // 3. 02 DESCRIBE: Animated Depth-Parallax Stacked Glass Planes + Orbital Energy Arc
    if (describeGroupRef.current) {
      const dist2 = Math.abs(p - 0.25);
      describeGroupRef.current.visible = dist2 < 0.242;
      describeGroupRef.current.scale.setScalar(
        Math.max(0.001, THREE.MathUtils.smoothstep(0.242 - dist2, 0, 0.11))
      );
    }
    if (describeRingRef.current && !reducedMotion) {
      describeRingRef.current.rotation.z += clampedDelta * 0.2;
    }
    briefLayerRefs.current.forEach((plane, idx) => {
      if (!plane) return;
      const active = idx === selectedBriefIdx;
      const targetScale = active ? 1.06 : 0.94;
      plane.scale.setScalar(THREE.MathUtils.lerp(plane.scale.x, targetScale, lerpSpeed));
      const floatY = reducedMotion ? 0 : Math.sin(t * 0.78 + idx * 0.95) * 0.05;
      const swayY = reducedMotion ? 0 : Math.cos(t * 0.52 + idx * 0.7) * 0.035;
      plane.position.y = (idx - 1) * 0.14 + floatY;
      plane.rotation.y = -0.34 + swayY;
    });
    if (briefStreamRef.current) {
      const mat = briefStreamRef.current.material as THREE.MeshStandardMaterial;
      const targetBrief = DESCRIBE_BRIEFS[selectedBriefIdx] ?? DESCRIBE_BRIEFS[0];
      briefColor.set(targetBrief.tint);
      mat.color.lerp(briefColor, lerpSpeed);
      mat.emissive.lerp(briefColor, lerpSpeed);
    }

    // 4. 03 CLARIFY: Fanned Illuminated Glass Cards on Holographic Pedestal
    if (clarifyGroupRef.current) {
      const dist3 = Math.abs(p - 0.5);
      clarifyGroupRef.current.visible = dist3 < 0.242;
      const clarifyProximity = Math.max(0.001, THREE.MathUtils.smoothstep(0.242 - dist3, 0, 0.11));
      const clarifyFocus = Math.max(0.4, 1 - dist3 * 2.5);
      clarifyGroupRef.current.scale.setScalar((0.9 + clarifyFocus * 0.12) * clarifyProximity);
      if (clarifyRingRef.current && !reducedMotion) {
        clarifyRingRef.current.rotation.z += clampedDelta * 0.22;
      }
      const baseYs = [0.22, 0.34, 0.22];
      for (let i = 0; i < 3; i++) {
        const active = i === selectedBranchIdx;
        const tubeMat = branchMatRefs.current[i];
        const node = branchNodeRefs.current[i];
        if (tubeMat) {
          tubeMat.emissiveIntensity = THREE.MathUtils.lerp(tubeMat.emissiveIntensity, active ? 1.6 : 0.34, lerpSpeed);
          tubeMat.opacity = THREE.MathUtils.lerp(tubeMat.opacity, active ? 0.96 : 0.42, lerpSpeed);
        }
        if (node) {
          const targetS = active ? 1.08 : 0.96;
          node.scale.setScalar(THREE.MathUtils.lerp(node.scale.x, targetS, lerpSpeed));
          const floatY = reducedMotion ? 0 : Math.sin(t * 0.85 + i * 1.05) * 0.04;
          node.position.y = baseYs[i] + floatY;
        }
      }
    }

    // 5. 04 GENERATE: Poised Diagonal Cascading Glass & Artwork Planes
    if (generateGroupRef.current) {
      const dist4 = Math.abs(p - 0.75);
      generateGroupRef.current.visible = dist4 < 0.242;
      generateGroupRef.current.scale.setScalar(
        Math.max(0.001, THREE.MathUtils.smoothstep(0.242 - dist4, 0, 0.11))
      );
      const genAlignment = Math.max(0, Math.min(1, 1 - dist4 * 3.0));
      const spread = 1 - genAlignment;
      const zOffsets = [-0.84, -0.32, 0.2, 0.72];
      const xOffsets = [0.74, 0.37, 0.0, -0.37];
      const yOffsets = [0.34, 0.16, -0.02, -0.2];
      for (let i = 0; i < 4; i++) {
        const layer = layerRefs.current[i];
        if (!layer) continue;
        layer.position.z = THREE.MathUtils.lerp(layer.position.z, zOffsets[i] * (0.78 + spread * 0.45), lerpSpeed);
        layer.position.x = THREE.MathUtils.lerp(layer.position.x, xOffsets[i] * (0.85 + spread * 0.4), lerpSpeed);
        layer.position.y = THREE.MathUtils.lerp(layer.position.y, yOffsets[i] * (0.85 + spread * 0.35), lerpSpeed);
        layer.rotation.y = THREE.MathUtils.lerp(
          layer.rotation.y,
          -0.38 + (i - 1.5) * spread * 0.1,
          lerpSpeed
        );
      }
    }

    // 6. 05 INSPECT: Spatial 3D Gallery (slides on selection, tilts on drag)
    if (galleryGroupRef.current) {
      const dist5 = Math.abs(p - 1.0);
      galleryGroupRef.current.visible = dist5 < 0.242;
      galleryGroupRef.current.scale.setScalar(
        Math.max(0.001, THREE.MathUtils.smoothstep(0.242 - dist5, 0, 0.11))
      );
      GALLERY_ARTWORKS.forEach((_, idx) => {
        const card = artworkRefs.current[idx];
        if (!card) return;
        const isSelected = idx === selectedArtworkIdx;
        const offset = idx - selectedArtworkIdx;
        const targetX = isSelected ? 0 : offset < 0 ? offset * 1.48 : offset * 1.85;
        const targetZ = isSelected ? 1.15 : -Math.abs(offset) * 0.95;
        const targetScale = isSelected ? 1.16 : Math.max(0.56, 0.78 - Math.abs(offset) * 0.08);
        const targetRotY = isSelected ? artworkRotYRef.current[idx] : -offset * 0.28;

        card.position.x = THREE.MathUtils.lerp(card.position.x, targetX, lerpSpeed);
        card.position.z = THREE.MathUtils.lerp(card.position.z, targetZ, lerpSpeed);
        card.position.y = THREE.MathUtils.lerp(
          card.position.y,
          isSelected ? 0.16 : -0.08 + (hoveredArtworkRef.current === idx ? 0.1 : 0),
          lerpSpeed
        );
        card.scale.setScalar(THREE.MathUtils.lerp(card.scale.x, targetScale, lerpSpeed));
        card.rotation.y = THREE.MathUtils.lerp(card.rotation.y, targetRotY, lerpSpeed);
      });
    }
  });

  return (
    <>
      <ambientLight intensity={0.9} color="#93c5fd" />
      <directionalLight position={[4, 6, 5]} intensity={1.75} color="#e0f2fe" />
      <pointLight position={[-2.5, 2.2, 3.5]} intensity={1.85} color="#38bdf8" distance={20} />
      {!isMobile && (
        <>
          <pointLight position={[2.2, 1.5, -10.5]} intensity={1.75} color="#38bdf8" distance={16} />
          <pointLight position={[2.2, 1.2, -22.5]} intensity={1.75} color="#8b5cf6" distance={16} />
          <pointLight position={[2.1, 1.4, -34.5]} intensity={1.8} color="#5eead4" distance={16} />
          <pointLight position={[2.0, 1.8, -46.5]} intensity={2.0} color="#d6c29a" distance={18} />
        </>
      )}

      {/* Subtle ambient starfield across all 5 environments */}
      <points ref={particlesRef} geometry={particleGeometry}>
        <pointsMaterial size={isMobile ? 0.055 : 0.048} color="#93c5fd" transparent opacity={0.62} sizeAttenuation />
      </points>

      {/* =====================================================================
          01 ENTER (z = 0): Volumetric Luminous Sapphire Orb + Rounded Glass Parallax
      ===================================================================== */}
      <group
        ref={heroClusterRef}
        position={[STAGE_CENTERS[0].x, STAGE_CENTERS[0].y, STAGE_CENTERS[0].z]}
        onPointerOver={(e) => {
          e.stopPropagation();
          heroHoverRef.current = true;
          document.body.style.cursor = "grab";
        }}
        onPointerOut={() => {
          heroHoverRef.current = false;
          if (!heroDragRef.current.active) document.body.style.cursor = "auto";
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          heroDragRef.current = {
            active: true,
            moved: false,
            startX: e.clientX,
            startY: e.clientY,
            baseRotY: heroManualRotRef.current.y,
            baseRotX: heroManualRotRef.current.x,
          };
          const pointerTarget = e.target as unknown as {
            setPointerCapture?: (pointerId: number) => void;
          } | null;
          pointerTarget?.setPointerCapture?.(e.pointerId);
          document.body.style.cursor = "grabbing";
        }}
        onPointerMove={(e) => {
          if (!heroDragRef.current.active) return;
          const dx = e.clientX - heroDragRef.current.startX;
          const dy = e.clientY - heroDragRef.current.startY;
          if (Math.hypot(dx, dy) > 5) {
            heroDragRef.current.moved = true;
          }
          heroManualRotRef.current.y = heroDragRef.current.baseRotY + dx * 0.008;
          heroManualRotRef.current.x = Math.max(
            -0.65,
            Math.min(0.65, heroDragRef.current.baseRotX + dy * 0.006)
          );
        }}
        onPointerUp={(e) => {
          const wasClick = heroDragRef.current.active && !heroDragRef.current.moved;
          heroDragRef.current.active = false;
          const pointerTarget = e.target as unknown as {
            hasPointerCapture?: (pointerId: number) => boolean;
            releasePointerCapture?: (pointerId: number) => void;
          } | null;
          if (pointerTarget?.hasPointerCapture?.(e.pointerId)) {
            pointerTarget.releasePointerCapture?.(e.pointerId);
          }
          document.body.style.cursor = heroHoverRef.current ? "grab" : "auto";
          if (wasClick) {
            onEnterDescribe?.();
          }
        }}
        onPointerCancel={() => {
          heroDragRef.current.active = false;
          document.body.style.cursor = "auto";
        }}
      >
        {/* Full-Page Edge-Feathered Floating Pavilion Backdrop (Zero Box Borders) */}
        <group
          ref={heroPavilionGroupRef}
          position={isMobile ? [0, 0.16, -0.8] : [-0.45, -0.04, -1.1]}
        >
          <mesh>
            <planeGeometry args={isMobile ? [5.8, 3.8] : [9.6, 5.8]} />
            <primitive object={heroBackdropShader} attach="material" />
          </mesh>
        </group>

        {/* Soft Golden-Sapphire Atmospheric Bloom behind the Pavilion */}
        <sprite position={[0, 0.22, -0.85]} scale={[6.8, 6.2, 1]}>
          <spriteMaterial
            map={glowTexture}
            color="#38bdf8"
            transparent
            opacity={0.44}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </sprite>
        <sprite position={[0, 0.42, -0.65]} scale={[4.6, 4.6, 1]}>
          <spriteMaterial
            map={glowTexture}
            color="#d6c29a"
            transparent
            opacity={0.34}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </sprite>

        {/* Animated Sweeping Champagne & Electric-Cyan Orbital Energy Ribbons */}
        <group ref={heroRingOuterRef} rotation={[Math.PI / 2.45, 0.24, -0.14]}>
          <mesh>
            <torusGeometry args={[2.32, 0.017, 12, ringSegments]} />
            <meshStandardMaterial color="#f3d8a4" emissive="#d6b478" emissiveIntensity={0.95} metalness={0.85} roughness={0.18} />
          </mesh>
          <mesh>
            <torusGeometry args={[2.32, 0.055, 8, ringSegments]} />
            <meshBasicMaterial color="#d6c29a" transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
          <group position={[2.32, 0, 0]}>
            <mesh>
              <sphereGeometry args={[0.072, sphereSegments, sphereSegments]} />
              <meshStandardMaterial color="#fffbeb" emissive="#e5d2ab" emissiveIntensity={2.0} />
            </mesh>
            <sprite scale={[0.45, 0.45, 1]}>
              <spriteMaterial map={glowTexture} color="#e5d2ab" transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} />
            </sprite>
          </group>
          <group position={[-2.32, 0, 0]}>
            <mesh>
              <sphereGeometry args={[0.055, sphereSegments, sphereSegments]} />
              <meshStandardMaterial color="#e0f2fe" emissive="#7dd3fc" emissiveIntensity={1.7} />
            </mesh>
            <sprite scale={[0.35, 0.35, 1]}>
              <spriteMaterial map={glowTexture} color="#7dd3fc" transparent opacity={0.75} blending={THREE.AdditiveBlending} depthWrite={false} />
            </sprite>
          </group>
        </group>

        <group ref={heroRingInnerRef} rotation={[-Math.PI / 3.1, 0.38, 0.22]}>
          <mesh>
            <torusGeometry args={[1.98, 0.016, 10, ringSegments]} />
            <meshStandardMaterial color="#bae6fd" emissive="#38bdf8" emissiveIntensity={1.2} metalness={0.75} roughness={0.2} />
          </mesh>
          <mesh>
            <torusGeometry args={[1.98, 0.05, 8, ringSegments]} />
            <meshBasicMaterial color="#38bdf8" transparent opacity={0.26} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
          <group position={[0, 1.98, 0]}>
            <mesh>
              <sphereGeometry args={[0.064, sphereSegments, sphereSegments]} />
              <meshStandardMaterial color="#e0f2fe" emissive="#38bdf8" emissiveIntensity={2.0} />
            </mesh>
            <sprite scale={[0.42, 0.42, 1]}>
              <spriteMaterial map={glowTexture} color="#38bdf8" transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} />
            </sprite>
          </group>
        </group>
      </group>

      {/* =====================================================================
          02 DESCRIBE (z = -12): Rounded Stacked Frosted Glass Brief Planes
      ===================================================================== */}
      <group
        ref={describeGroupRef}
        visible={false}
        position={[STAGE_CENTERS[1].x, STAGE_CENTERS[1].y, STAGE_CENTERS[1].z]}
      >
        <sprite position={[0, 0, -1.0]} scale={[5.2, 4.0, 1]}>
          <spriteMaterial
            map={glowTexture}
            color="#38bdf8"
            transparent
            opacity={0.46}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </sprite>

        {[0, 1, 2].map((i) => {
          const isSelected = i === selectedBriefIdx;
          const briefTex = describeTextures[i] ?? describeTextures[0];
          return (
            <group
              key={i}
              ref={(el) => {
                briefLayerRefs.current[i] = el;
              }}
              position={[(i - 1) * 0.56, (i - 1) * 0.14, (1 - i) * 0.72]}
              rotation={[0.04, -0.34, 0]}
              onPointerOver={(e) => {
                e.stopPropagation();
                document.body.style.cursor = "pointer";
              }}
              onPointerOut={() => {
                document.body.style.cursor = "auto";
              }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectBrief?.(i);
              }}
            >
              <mesh geometry={roundedGeos.briefCards[i].fillGeo}>
                <meshStandardMaterial
                  map={glassTexture}
                  color={isSelected ? "#1d458a" : "#102857"}
                  emissive={isSelected ? "#38bdf8" : "#2563eb"}
                  emissiveIntensity={isSelected ? 0.92 : 0.4}
                  transparent
                  opacity={isSelected ? 0.78 : 0.44}
                  roughness={0.12}
                  metalness={0.36}
                />
              </mesh>
              {isSelected && (
                <mesh position={[0, 0, 0.036]} geometry={roundedGeos.briefArtPlanes[i]}>
                  <meshBasicMaterial map={briefTex} transparent opacity={0.96} toneMapped={false} />
                </mesh>
              )}
              <lineLoop geometry={roundedGeos.briefCards[i].borderGeo}>
                <lineBasicMaterial
                  color={isSelected ? "#e0f2fe" : "#7dd3fc"}
                  transparent
                  opacity={isSelected ? 0.96 : 0.58}
                />
              </lineLoop>
            </group>
          );
        })}

        {/* Animated Champagne-Gold & Electric-Cyan Orbital Arc around Glass Layers */}
        <group ref={describeRingRef} rotation={[Math.PI / 2.6, 0.25, -0.22]}>
          <mesh>
            <torusGeometry args={[2.35, 0.015, 10, ringSegments]} />
            <meshStandardMaterial color="#f3d8a4" emissive="#d6b478" emissiveIntensity={0.95} metalness={0.85} roughness={0.18} />
          </mesh>
          <mesh>
            <torusGeometry args={[2.35, 0.048, 8, ringSegments]} />
            <meshBasicMaterial color="#38bdf8" transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
          <group position={[2.35, 0, 0]}>
            <mesh>
              <sphereGeometry args={[0.068, sphereSegments, sphereSegments]} />
              <meshStandardMaterial color="#fffbeb" emissive="#e5d2ab" emissiveIntensity={2.0} />
            </mesh>
            <sprite scale={[0.45, 0.45, 1]}>
              <spriteMaterial map={glowTexture} color="#e5d2ab" transparent opacity={0.9} blending={THREE.AdditiveBlending} depthWrite={false} />
            </sprite>
          </group>
        </group>

        <mesh ref={briefStreamRef} geometry={briefStreamGeo}>
          <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1.25} transparent opacity={0.88} />
        </mesh>
      </group>

      {/* =====================================================================
          03 CLARIFY (z = -24): Holographic Pedestal + 3 Illuminated Glass Direction Cards
      ===================================================================== */}
      <group
        ref={clarifyGroupRef}
        visible={false}
        position={[STAGE_CENTERS[2].x, STAGE_CENTERS[2].y, STAGE_CENTERS[2].z]}
      >
        <sprite position={[0, 0.25, -0.9]} scale={[5.6, 4.4, 1]}>
          <spriteMaterial
            map={glowTexture}
            color="#8b5cf6"
            transparent
            opacity={0.48}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </sprite>

        {/* Glowing Cyan Holographic Pedestal Rings */}
        <group position={[0, -0.84, 0.2]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.92, 1.38, ringSegments]} />
            <meshBasicMaterial color="#38bdf8" transparent opacity={0.34} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
            <ringGeometry args={[1.38, 1.46, ringSegments]} />
            <meshBasicMaterial color="#bae6fd" transparent opacity={0.85} side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
            <ringGeometry args={[0.52, 0.86, ringSegments]} />
            <meshBasicMaterial color="#7dd3fc" transparent opacity={0.48} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        </group>

        {/* Animated Champagne-Gold Orbital Ring Sweeping Around the 3 Cards */}
        <group ref={clarifyRingRef} position={[0, 0.08, 0.1]} rotation={[Math.PI / 2.35, 0.14, -0.18]}>
          <mesh>
            <torusGeometry args={[2.08, 0.014, 10, ringSegments]} />
            <meshStandardMaterial color="#f3d8a4" emissive="#d6b478" emissiveIntensity={0.95} metalness={0.85} roughness={0.18} />
          </mesh>
          <mesh>
            <torusGeometry args={[2.08, 0.045, 8, ringSegments]} />
            <meshBasicMaterial color="#d6c29a" transparent opacity={0.2} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
          <group position={[2.08, 0, 0]}>
            <mesh>
              <sphereGeometry args={[0.06, sphereSegments, sphereSegments]} />
              <meshStandardMaterial color="#fffbeb" emissive="#e5d2ab" emissiveIntensity={2.0} />
            </mesh>
            <sprite scale={[0.4, 0.4, 1]}>
              <spriteMaterial map={glowTexture} color="#e5d2ab" transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} />
            </sprite>
          </group>
        </group>

        {(
          [
            { pos: [-1.14, 0.22, 0.06], rot: [0.02, 0.24, 0.04], tex: clarifyTextures[0], tint: "#8b5cf6" },
            { pos: [0, 0.34, 0.38], rot: [0, 0, 0], tex: clarifyTextures[1], tint: "#38bdf8" },
            { pos: [1.14, 0.22, 0.06], rot: [0.02, -0.24, -0.04], tex: clarifyTextures[2], tint: "#6366f1" },
          ] as const
        ).map((card, i) => {
          const active = i === selectedBranchIdx;
          return (
            <group
              key={i}
              ref={(el) => {
                branchNodeRefs.current[i] = el;
              }}
              position={card.pos as unknown as [number, number, number]}
              rotation={card.rot as unknown as [number, number, number]}
              onPointerOver={(e) => {
                e.stopPropagation();
                document.body.style.cursor = "pointer";
              }}
              onPointerOut={() => {
                document.body.style.cursor = "auto";
              }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectBranch?.(i);
              }}
            >
              <mesh geometry={roundedGeos.clarifyCardFrame.fillGeo}>
                <meshStandardMaterial
                  map={glassTexture}
                  color={active ? "#1d458a" : "#102857"}
                  emissive={active ? "#38bdf8" : card.tint}
                  emissiveIntensity={active ? 0.95 : 0.45}
                  transparent
                  opacity={active ? 0.78 : 0.56}
                  roughness={0.14}
                  metalness={0.34}
                />
              </mesh>
              <mesh position={[0, 0, 0.038]} geometry={roundedGeos.clarifyCardPlane}>
                <meshBasicMaterial map={card.tex} transparent opacity={active ? 0.96 : 0.84} toneMapped={false} />
              </mesh>
              <lineLoop geometry={roundedGeos.clarifyCardFrame.borderGeo}>
                <lineBasicMaterial
                  color={active ? "#bae6fd" : "#7dd3fc"}
                  transparent
                  opacity={active ? 0.98 : 0.65}
                />
              </lineLoop>
            </group>
          );
        })}
      </group>

      {/* =====================================================================
          04 GENERATE (z = -36): Rounded Diagonal Cascading Glass & Artwork Planes
      ===================================================================== */}
      <group
        ref={generateGroupRef}
        visible={false}
        position={[STAGE_CENTERS[3].x, STAGE_CENTERS[3].y, STAGE_CENTERS[3].z]}
      >
        <sprite position={[0.15, 0.05, -0.7]} scale={[5.0, 4.0, 1]}>
          <spriteMaterial
            map={glowTexture}
            color="#38bdf8"
            transparent
            opacity={0.46}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </sprite>

        {[0, 1, 2, 3].map((i) => (
          <group
            key={i}
            ref={(el) => {
              layerRefs.current[i] = el;
            }}
            position={[0.74 - i * 0.37, 0.34 - i * 0.18, -0.84 + i * 0.52]}
          >
            <mesh geometry={roundedGeos.generateCards[i].fillGeo}>
              <meshStandardMaterial
                map={glassTexture}
                color={i === 3 ? "#0f2042" : i === 2 ? "#1b3f7d" : "#112450"}
                emissive={i === 3 ? "#2563eb" : i === 2 ? "#38bdf8" : i === 1 ? "#6366f1" : "#2563eb"}
                emissiveIntensity={i === 3 ? 0.32 : 0.48 + i * 0.14}
                transparent
                opacity={i === 3 ? 0.92 : 0.52 + i * 0.1}
                roughness={0.14}
                metalness={0.4}
              />
            </mesh>
            {i === 3 && (
              <mesh position={[0, 0, 0.034]} geometry={roundedGeos.genArtPlane}>
                <meshBasicMaterial map={generateTex} toneMapped={false} />
              </mesh>
            )}
            <lineLoop geometry={roundedGeos.generateCards[i].borderGeo}>
              <lineBasicMaterial
                color={i === 3 ? "#e5d2ab" : i === 2 ? "#7dd3fc" : "#93c5fd"}
                transparent
                opacity={i === 3 ? 0.95 : 0.68}
              />
            </lineLoop>
          </group>
        ))}

        <mesh rotation={[1.15, 0.35, -0.25]} position={[0.1, 0, -0.1]}>
          <torusGeometry args={[2.08, 0.015, 8, ringSegments]} />
          <meshStandardMaterial color="#f5e6c8" emissive="#d6c29a" emissiveIntensity={0.95} />
        </mesh>
        <mesh rotation={[-1.1, -0.28, 0.2]} position={[0.1, 0, -0.1]}>
          <torusGeometry args={[1.72, 0.013, 8, ringSegments]} />
          <meshStandardMaterial color="#7dd3fc" emissive="#38bdf8" emissiveIntensity={0.85} />
        </mesh>
      </group>

      {/* =====================================================================
          05 INSPECT (z = -48.5): Rounded Spatial 3D Gallery with Champagne Halo
      ===================================================================== */}
      <group
        ref={galleryGroupRef}
        visible={false}
        position={[STAGE_CENTERS[4].x, STAGE_CENTERS[4].y, STAGE_CENTERS[4].z]}
      >
        <sprite position={[0, 0.36, -0.65]} scale={[4.8, 4.8, 1]}>
          <spriteMaterial
            map={glowTexture}
            color="#d6c29a"
            transparent
            opacity={0.5}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </sprite>
        <mesh position={[0, -1.15, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[2.5, 3.25, ringSegments]} />
          <meshBasicMaterial color="#d6c29a" transparent opacity={0.18} side={THREE.DoubleSide} />
        </mesh>
        <mesh position={[0, 0.36, -0.38]}>
          <torusGeometry args={[1.48, 0.026, 12, ringSegments]} />
          <meshStandardMaterial color="#fef3c7" emissive="#d6c29a" emissiveIntensity={1.25} metalness={0.85} roughness={0.16} />
        </mesh>
        <mesh position={[0, 0.36, -0.38]}>
          <torusGeometry args={[1.48, 0.075, 10, ringSegments]} />
          <meshBasicMaterial color="#d6c29a" transparent opacity={0.2} blending={THREE.AdditiveBlending} depthWrite={false} />
        </mesh>

        {GALLERY_ARTWORKS.map((art, idx) => {
          const isSelected = idx === selectedArtworkIdx;
          return (
            <group
              key={art.id}
              ref={(el) => {
                artworkRefs.current[idx] = el;
              }}
              position={[(idx - selectedArtworkIdx) * 1.85, 0, 0]}
              onPointerOver={(e) => {
                e.stopPropagation();
                hoveredArtworkRef.current = idx;
                document.body.style.cursor = isSelected ? "grab" : "pointer";
              }}
              onPointerOut={() => {
                if (hoveredArtworkRef.current === idx) hoveredArtworkRef.current = null;
                dragStateRef.current.active = false;
                document.body.style.cursor = "auto";
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (!isSelected) {
                  onSelectArtwork(idx);
                  return;
                }
                dragStateRef.current = {
                  active: true,
                  startX: e.clientX,
                  baseRotY: artworkRotYRef.current[idx],
                };
                const pointerTarget = e.target as unknown as {
                  setPointerCapture?: (pointerId: number) => void;
                } | null;
                pointerTarget?.setPointerCapture?.(e.pointerId);
                document.body.style.cursor = "grabbing";
              }}
              onPointerMove={(e) => {
                if (!dragStateRef.current.active || !isSelected) return;
                const dx = e.clientX - dragStateRef.current.startX;
                artworkRotYRef.current[idx] = Math.max(
                  -0.65,
                  Math.min(0.65, dragStateRef.current.baseRotY + dx * 0.005)
                );
              }}
              onPointerUp={(e) => {
                dragStateRef.current.active = false;
                const pointerTarget = e.target as unknown as {
                  hasPointerCapture?: (pointerId: number) => boolean;
                  releasePointerCapture?: (pointerId: number) => void;
                } | null;
                if (pointerTarget?.hasPointerCapture?.(e.pointerId)) {
                  pointerTarget.releasePointerCapture?.(e.pointerId);
                }
                document.body.style.cursor = isSelected ? "grab" : "pointer";
              }}
              onPointerCancel={(e) => {
                dragStateRef.current.active = false;
                const pointerTarget = e.target as unknown as {
                  hasPointerCapture?: (pointerId: number) => boolean;
                  releasePointerCapture?: (pointerId: number) => void;
                } | null;
                if (pointerTarget?.hasPointerCapture?.(e.pointerId)) {
                  pointerTarget.releasePointerCapture?.(e.pointerId);
                }
                document.body.style.cursor = "auto";
              }}
            >
              <mesh position={[0, 0, -0.025]} geometry={roundedGeos.inspectFrame.fillGeo}>
                <meshStandardMaterial
                  color="#0b162c"
                  emissive={isSelected ? "#d6c29a" : "#2468b7"}
                  emissiveIntensity={isSelected ? 0.58 : 0.22}
                  metalness={0.7}
                  roughness={0.26}
                />
              </mesh>
              <lineLoop position={[0, 0, -0.025]} geometry={roundedGeos.inspectFrame.borderGeo}>
                <lineBasicMaterial
                  color={isSelected ? "#f5e6c8" : "#78aeea"}
                  transparent
                  opacity={isSelected ? 0.92 : 0.45}
                />
              </lineLoop>
              <mesh position={[0, 0, 0.01]} geometry={roundedGeos.inspectArtPlane}>
                <meshBasicMaterial map={textures[idx]} toneMapped={false} />
              </mesh>
            </group>
          );
        })}
      </group>
    </>
  );
}
