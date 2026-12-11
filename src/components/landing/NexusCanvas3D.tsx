"use client";

import { Component, useEffect, useState, type MutableRefObject, type ReactNode } from "react";
import { Canvas } from "@react-three/fiber";
import { NexusScene3D } from "@/components/landing/NexusScene3D";

type NexusCanvas3DProps = {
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
  paused: boolean;
  reducedMotion: boolean;
  onFallback?: () => void;
};

class WebGLErrorBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

function isWebGLAvailable(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    if (!("WebGLRenderingContext" in window || "WebGL2RenderingContext" in window)) return false;
    const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!context) return false;

    // Release the temporary capability-probe context instead of keeping a
    // second WebGL context alive beside the actual R3F renderer.
    context.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function NexusCanvas3D({
  scrollProgressRef,
  pointerRef,
  selectedBriefIdx,
  selectedBranchIdx,
  selectedArtworkIdx,
  onSelectArtwork,
  onEnterDescribe,
  onSelectBrief,
  onSelectBranch,
  isMobile,
  paused,
  reducedMotion,
  onFallback,
}: NexusCanvas3DProps) {
  const [supported, setSupported] = useState<boolean>(true);

  useEffect(() => {
    if (!isWebGLAvailable()) {
      setSupported(false);
      onFallback?.();
    }
  }, [onFallback]);

  if (!supported) return null;

  return (
    <WebGLErrorBoundary
      onError={() => {
        setSupported(false);
        onFallback?.();
      }}
    >
      <Canvas
        dpr={isMobile ? [1, 1] : [1, 1.5]}
        frameloop={paused ? "never" : "always"}
        camera={{
          position: isMobile ? [2.08, -0.4, 11.2] : [-0.08, 0.22, 7.55],
          fov: isMobile ? 54 : 44,
          near: 0.1,
          far: 75,
        }}
        gl={{ antialias: !isMobile, alpha: true, powerPreference: "high-performance" }}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener(
            "webglcontextlost",
            (event) => {
              event.preventDefault();
              setSupported(false);
              onFallback?.();
            },
            false
          );
        }}
      >
        <NexusScene3D
          scrollProgressRef={scrollProgressRef}
          pointerRef={pointerRef}
          selectedBriefIdx={selectedBriefIdx}
          selectedBranchIdx={selectedBranchIdx}
          selectedArtworkIdx={selectedArtworkIdx}
          onSelectArtwork={onSelectArtwork}
          onEnterDescribe={onEnterDescribe}
          onSelectBrief={onSelectBrief}
          onSelectBranch={onSelectBranch}
          isMobile={isMobile}
          reducedMotion={reducedMotion}
        />
      </Canvas>
    </WebGLErrorBoundary>
  );
}
