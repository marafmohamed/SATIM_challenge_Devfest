"use client";

import * as React from "react";

export type LoginTheme = "dark" | "light";

interface ForecastBackdropProps {
  theme: LoginTheme;
}

interface Palette {
  bg: string;
  vignetteColor: [number, number, number];
  vignetteAlpha: number;
  dotBase: [number, number, number];
  dotBaseAlpha: number;
  dotActiveActual: [number, number, number];
  dotActiveForecast: [number, number, number];
  actualPrimary: [number, number, number];
  actualPrimaryAlpha: number;
  actualEcho: [number, number, number];
  actualEchoAlpha: number;
  forecastPrimary: [number, number, number];
  forecastPrimaryAlpha: number;
  forecastEcho: [number, number, number];
  forecastEchoAlpha: number;
  bandFill: string;
  splitGuide: string;
}

const PALETTES: Record<LoginTheme, Palette> = {
  dark: {
    bg: "#0A111F",
    vignetteColor: [6, 10, 20],
    vignetteAlpha: 0.64,
    dotBase: [148, 163, 184],
    dotBaseAlpha: 0.22,
    dotActiveActual: [226, 232, 240],
    dotActiveForecast: [239, 68, 68],
    actualPrimary: [241, 245, 249],
    actualPrimaryAlpha: 0.86,
    actualEcho: [203, 213, 225],
    actualEchoAlpha: 0.3,
    forecastPrimary: [225, 37, 27],
    forecastPrimaryAlpha: 0.95,
    forecastEcho: [225, 37, 27],
    forecastEchoAlpha: 0.24,
    bandFill: "rgba(225, 37, 27, 0.08)",
    splitGuide: "rgba(226, 232, 240, 0.09)",
  },
  light: {
    bg: "#FBFBFB",
    vignetteColor: [251, 251, 251],
    vignetteAlpha: 0.86,
    dotBase: [15, 23, 42],
    dotBaseAlpha: 0.16,
    dotActiveActual: [15, 23, 42],
    dotActiveForecast: [225, 37, 27],
    actualPrimary: [15, 23, 42],
    actualPrimaryAlpha: 0.74,
    actualEcho: [71, 85, 105],
    actualEchoAlpha: 0.25,
    forecastPrimary: [225, 37, 27],
    forecastPrimaryAlpha: 0.92,
    forecastEcho: [225, 37, 27],
    forecastEchoAlpha: 0.24,
    bandFill: "rgba(225, 37, 27, 0.08)",
    splitGuide: "rgba(15, 23, 42, 0.08)",
  },
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

/**
 * Evaluates a calm, diurnal-style payment trajectory across normalized x in [0, 1].
 * Left of splitX (0.5): steady observed transaction rhythm.
 * Right of splitX (0.5): projected forecast curving into an expected peak crest.
 */
function sampleCurve(
  nx: number,
  height: number,
  timeSec: number,
  splitRatio: number
) {
  const baseline = height * 0.56;
  const amp = Math.min(height * 0.115, 86);

  // Slow harmonic drift (~22s cycle) — felt as alive, never distracting.
  const driftA = timeSec * 0.26;
  const driftB = timeSec * 0.15;

  // Base diurnal wave across full width
  const baseWave =
    Math.sin(nx * Math.PI * 3.4 - driftA) * 0.42 +
    Math.sin(nx * Math.PI * 6.2 + driftB * 0.7 + 0.9) * 0.15;

  // Gentle rising trend heading into the forecast horizon
  const trend = (nx - 0.35) * 0.24;

  // Expected peak crest on the forecast (right) side, breathing slowly
  const peakCenter = 0.74 + Math.sin(driftB * 0.55) * 0.025;
  const peakDist = (nx - peakCenter) / 0.13;
  const peakBell = Math.exp(-peakDist * peakDist) * (0.92 + Math.sin(driftA * 0.6) * 0.08);

  // Subtle trough right before peak to accentuate the forecast transition
  const preDipDist = (nx - (splitRatio + 0.03)) / 0.1;
  const preDip = Math.exp(-preDipDist * preDipDist) * 0.16;

  // Calm secondary wave on the observed side (echoing satim-forecast-wide.webp)
  const observedBumpDist = (nx - 0.26) / 0.14;
  const observedBump = Math.exp(-observedBumpDist * observedBumpDist) * 0.34;

  const yOffset = (baseWave * 0.48 + trend + peakBell + observedBump - preDip) * amp;
  const y = baseline - yOffset;

  // Companion echo line below the observed trajectory, converging seamlessly at splitRatio
  const echoWeight = clamp((splitRatio - nx) / 0.34, 0, 1);
  const echoGap = (5.5 + Math.sin(nx * 10 - driftB) * 2.2) * echoWeight * echoWeight;
  const echoY = y + echoGap;

  // Subtle forecast uncertainty band half-width expanding gently past splitRatio
  const forecastProgress = clamp((nx - splitRatio) / (1 - splitRatio), 0, 1);
  const bandHalf =
    Math.pow(forecastProgress, 0.82) * Math.min(height * 0.055, 42);

  return { y, echoY, bandHalf, forecastProgress };
}

export function ForecastBackdrop({ theme }: ForecastBackdropProps) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const themeRef = React.useRef<LoginTheme>(theme);
  themeRef.current = theme;

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery.matches;

    const pointer = {
      x: -9999,
      y: -9999,
      targetX: -9999,
      targetY: -9999,
      active: false,
      strength: 0,
    };

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let startTime = performance.now();
    let curveSamples: Float32Array = new Float32Array(0);

    const DOT_SPACING = 24;
    const DOT_BASE_RADIUS = 1.1;
    const POINTER_RADIUS = 112;
    const SPLIT_RATIO = 0.5;

    function resize() {
      if (!canvas) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      curveSamples = new Float32Array(Math.max(2, Math.ceil(width / 2) + 2));
    }

    function onPointerMove(event: PointerEvent) {
      pointer.targetX = event.clientX;
      pointer.targetY = event.clientY;
      pointer.active = true;
      if (pointer.x < -9000) {
        pointer.x = event.clientX;
        pointer.y = event.clientY;
      }
    }

    function onPointerLeave() {
      pointer.active = false;
    }

    function onMotionChange(event: MediaQueryListEvent) {
      reducedMotion = event.matches;
      if (!reducedMotion && !rafId) {
        startTime = performance.now();
        rafId = window.requestAnimationFrame(draw);
      } else if (reducedMotion) {
        drawFrame(0);
      }
    }

    function drawFrame(timeSec: number) {
      if (!ctx || width === 0 || height === 0) return;
      const palette = PALETTES[themeRef.current];

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Base canvas fill
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, width, height);

      // Smooth pointer tracking (heavily damped for calm fintech feel)
      pointer.strength = lerp(pointer.strength, pointer.active ? 1 : 0, 0.08);
      if (pointer.active) {
        pointer.x = lerp(pointer.x, pointer.targetX, 0.14);
        pointer.y = lerp(pointer.y, pointer.targetY, 0.14);
      }

      const splitX = width * SPLIT_RATIO;

      // Pre-sample curve y across x for fast dot-to-wave proximity checks
      const sampleCount = curveSamples.length;
      for (let i = 0; i < sampleCount; i++) {
        const nx = i / (sampleCount - 1);
        curveSamples[i] = sampleCurve(nx, height, timeSec, SPLIT_RATIO).y;
      }

      // 2. Precision dot matrix
      const cols = Math.ceil(width / DOT_SPACING) + 1;
      const rows = Math.ceil(height / DOT_SPACING) + 1;
      const offsetX = (width - (cols - 1) * DOT_SPACING) * 0.5;
      const offsetY = (height - (rows - 1) * DOT_SPACING) * 0.5;

      const centerX = width * 0.5;
      const centerY = height * 0.54;
      const maxEdgeX = width * 0.56;
      const maxEdgeY = height * 0.54;

      for (let r = 0; r < rows; r++) {
        const baseY = offsetY + r * DOT_SPACING;
        const dyEdge = (baseY - centerY) / maxEdgeY;
        const vyEdge = dyEdge * dyEdge;

        for (let c = 0; c < cols; c++) {
          const baseX = offsetX + c * DOT_SPACING;
          const dxEdge = (baseX - centerX) / maxEdgeX;

          // Elliptical organic fade toward outer viewport corners
          const edgeDist = Math.sqrt(dxEdge * dxEdge * 0.72 + vyEdge * 0.95);
          const edgeFade = clamp(1 - Math.max(0, edgeDist - 0.52) / 0.72, 0.14, 1);

          // Proximity to the moving forecast wave
          const sampleIdx = clamp(
            Math.round((baseX / width) * (sampleCount - 1)),
            0,
            sampleCount - 1
          );
          const waveY = curveSamples[sampleIdx];
          const waveDist = Math.abs(baseY - waveY);
          const waveGlow = clamp(1 - waveDist / 46, 0, 1);
          const waveInfluence = waveGlow * waveGlow;

          // Subtle cursor proximity illumination (minimal displacement, zero bounce)
          let pointerInfluence = 0;
          let nudgeX = 0;
          let nudgeY = 0;
          if (pointer.strength > 0.01) {
            const pdx = baseX - pointer.x;
            const pdy = baseY - pointer.y;
            const pDistSq = pdx * pdx + pdy * pdy;
            if (pDistSq < POINTER_RADIUS * POINTER_RADIUS) {
              const pDist = Math.sqrt(pDistSq);
              const t = 1 - pDist / POINTER_RADIUS;
              pointerInfluence = t * t * pointer.strength;
              if (pDist > 0.001) {
                const push = pointerInfluence * 1.35;
                nudgeX = (pdx / pDist) * push;
                nudgeY = (pdy / pDist) * push;
              }
            }
          }

          const forecastBlend = clamp((baseX - (splitX - 36)) / 72, 0, 1);
          const highlight = Math.max(pointerInfluence, waveInfluence * 0.68);

          const activeColor = [
            lerp(palette.dotActiveActual[0], palette.dotActiveForecast[0], forecastBlend),
            lerp(palette.dotActiveActual[1], palette.dotActiveForecast[1], forecastBlend),
            lerp(palette.dotActiveActual[2], palette.dotActiveForecast[2], forecastBlend),
          ];

          const cr = Math.round(lerp(palette.dotBase[0], activeColor[0], highlight));
          const cg = Math.round(lerp(palette.dotBase[1], activeColor[1], highlight));
          const cb = Math.round(lerp(palette.dotBase[2], activeColor[2], highlight));

          const alpha =
            (palette.dotBaseAlpha +
              waveInfluence * 0.24 +
              pointerInfluence * 0.36) *
            edgeFade;

          const radius =
            DOT_BASE_RADIUS +
            waveInfluence * 0.32 +
            pointerInfluence * 0.55;

          ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(baseX + nudgeX, baseY + nudgeY, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 3. Whisper-quiet vertical "Now" hairline behind the card center
      const guideGrad = ctx.createLinearGradient(0, height * 0.14, 0, height * 0.86);
      guideGrad.addColorStop(0, "rgba(0,0,0,0)");
      guideGrad.addColorStop(0.5, palette.splitGuide);
      guideGrad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.save();
      ctx.strokeStyle = guideGrad;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(splitX, height * 0.14);
      ctx.lineTo(splitX, height * 0.86);
      ctx.stroke();
      ctx.restore();

      // 4. Build waveform points across full viewport
      const step = Math.max(3, Math.round(width / 220));
      const xs: number[] = [];
      const ys: number[] = [];
      const echoYs: number[] = [];
      const bandHalves: number[] = [];

      for (let x = 0; x <= width + step; x += step) {
        const clampedX = Math.min(x, width);
        const nx = clampedX / width;
        const pt = sampleCurve(nx, height, timeSec, SPLIT_RATIO);
        xs.push(clampedX);
        ys.push(pt.y);
        echoYs.push(pt.echoY);
        bandHalves.push(pt.bandHalf);
      }

      const splitIdx = xs.findIndex((x) => x >= splitX);
      const safeSplitIdx = splitIdx === -1 ? Math.floor(xs.length / 2) : splitIdx;

      // 5. Subtle forecast uncertainty ribbon on the right half
      if (safeSplitIdx < xs.length - 1) {
        ctx.save();
        const bandGrad = ctx.createLinearGradient(splitX, 0, width, 0);
        bandGrad.addColorStop(0, "rgba(225, 37, 27, 0)");
        bandGrad.addColorStop(0.18, palette.bandFill);
        bandGrad.addColorStop(0.84, palette.bandFill);
        bandGrad.addColorStop(1, "rgba(225, 37, 27, 0)");

        ctx.fillStyle = bandGrad;
        ctx.beginPath();
        ctx.moveTo(xs[safeSplitIdx], ys[safeSplitIdx]);
        for (let i = safeSplitIdx + 1; i < xs.length; i++) {
          ctx.lineTo(xs[i], ys[i] - bandHalves[i]);
        }
        for (let i = xs.length - 1; i >= safeSplitIdx; i--) {
          ctx.lineTo(xs[i], ys[i] + bandHalves[i]);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 6. Left side: Observed companion echo stroke (converging into main curve at center)
      if (safeSplitIdx > 1) {
        ctx.save();
        const [er, eg, eb] = palette.actualEcho;
        const echoGrad = ctx.createLinearGradient(0, 0, splitX, 0);
        echoGrad.addColorStop(0, `rgba(${er}, ${eg}, ${eb}, 0)`);
        echoGrad.addColorStop(0.14, `rgba(${er}, ${eg}, ${eb}, ${palette.actualEchoAlpha})`);
        echoGrad.addColorStop(0.88, `rgba(${er}, ${eg}, ${eb}, ${palette.actualEchoAlpha * 0.9})`);
        echoGrad.addColorStop(1, `rgba(${er}, ${eg}, ${eb}, 0)`);

        ctx.strokeStyle = echoGrad;
        ctx.lineWidth = 1.1;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(xs[0], echoYs[0]);
        for (let i = 1; i <= safeSplitIdx; i++) {
          ctx.lineTo(xs[i], echoYs[i]);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 7. Left side: Primary observed stroke blending smoothly into SATIM red at center
      if (safeSplitIdx > 1) {
        ctx.save();
        const [ar, ag, ab] = palette.actualPrimary;
        const [fr, fg, fb] = palette.forecastPrimary;
        const actualGrad = ctx.createLinearGradient(0, 0, splitX + 18, 0);
        actualGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0)`);
        actualGrad.addColorStop(0.1, `rgba(${ar}, ${ag}, ${ab}, ${palette.actualPrimaryAlpha})`);
        actualGrad.addColorStop(0.88, `rgba(${ar}, ${ag}, ${ab}, ${palette.actualPrimaryAlpha})`);
        actualGrad.addColorStop(1, `rgba(${fr}, ${fg}, ${fb}, ${palette.forecastPrimaryAlpha})`);

        ctx.strokeStyle = actualGrad;
        ctx.lineWidth = 2.1;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(xs[0], ys[0]);
        for (let i = 1; i <= safeSplitIdx; i++) {
          ctx.lineTo(xs[i], ys[i]);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 8. Right side: Dashed SATIM red forecast curve marching subtly forward
      if (safeSplitIdx < xs.length - 1) {
        const [fr, fg, fb] = palette.forecastPrimary;
        const forecastGrad = ctx.createLinearGradient(splitX, 0, width, 0);
        forecastGrad.addColorStop(0, `rgba(${fr}, ${fg}, ${fb}, ${palette.forecastPrimaryAlpha})`);
        forecastGrad.addColorStop(0.86, `rgba(${fr}, ${fg}, ${fb}, ${palette.forecastPrimaryAlpha})`);
        forecastGrad.addColorStop(1, `rgba(${fr}, ${fg}, ${fb}, 0)`);

        // Subtle lower forecast echo hairline
        ctx.save();
        ctx.strokeStyle = `rgba(${fr}, ${fg}, ${fb}, ${palette.forecastEchoAlpha})`;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 10]);
        ctx.lineDashOffset = reducedMotion ? 0 : -timeSec * 10;
        ctx.beginPath();
        ctx.moveTo(xs[safeSplitIdx], ys[safeSplitIdx]);
        for (let i = safeSplitIdx + 1; i < xs.length; i++) {
          const offset = Math.min(7, (i - safeSplitIdx) * 0.25);
          ctx.lineTo(xs[i], ys[i] + offset);
        }
        ctx.stroke();
        ctx.restore();

        // Primary crisp dashed crimson forecast curve
        ctx.save();
        ctx.strokeStyle = forecastGrad;
        ctx.lineWidth = 2.25;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.setLineDash([10, 8]);
        ctx.lineDashOffset = reducedMotion ? 0 : -timeSec * 13;
        ctx.beginPath();
        ctx.moveTo(xs[safeSplitIdx], ys[safeSplitIdx]);
        for (let i = safeSplitIdx + 1; i < xs.length; i++) {
          ctx.lineTo(xs[i], ys[i]);
        }
        ctx.stroke();
        ctx.restore();

        // Crisp peak crest indicator dot on the right forecast hump
        let peakIdx = safeSplitIdx;
        let minY = Number.POSITIVE_INFINITY;
        for (let i = safeSplitIdx + 4; i < xs.length - 4; i++) {
          if (ys[i] < minY) {
            minY = ys[i];
            peakIdx = i;
          }
        }
        if (peakIdx > safeSplitIdx && xs[peakIdx] < width * 0.94) {
          const px = xs[peakIdx];
          const py = ys[peakIdx];
          ctx.save();
          ctx.strokeStyle = `rgba(${fr}, ${fg}, ${fb}, 0.34)`;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.arc(px, py, 7.5, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = `rgba(${fr}, ${fg}, ${fb}, 0.95)`;
          ctx.beginPath();
          ctx.arc(px, py, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // 9. Soft perimeter vignette matching canvas RGB (prevents muddy gray blending in light mode)
      const [vr, vg, vb] = palette.vignetteColor;
      const vignette = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.3,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.76
      );
      vignette.addColorStop(0, `rgba(${vr}, ${vg}, ${vb}, 0)`);
      vignette.addColorStop(1, `rgba(${vr}, ${vg}, ${vb}, ${palette.vignetteAlpha})`);
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
    }

    function draw(now: number) {
      if (document.hidden) {
        rafId = 0;
        return;
      }
      const elapsedSec = (now - startTime) / 1000;
      drawFrame(elapsedSec);
      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      } else {
        rafId = 0;
      }
    }

    function onVisibilityChange() {
      if (!document.hidden && !reducedMotion && !rafId) {
        rafId = window.requestAnimationFrame(draw);
      }
    }

    resize();
    if (reducedMotion) {
      drawFrame(0);
    } else {
      rafId = window.requestAnimationFrame(draw);
    }

    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);
    motionQuery.addEventListener("change", onMotionChange);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motionQuery.removeEventListener("change", onMotionChange);
    };
  }, []);

  // Re-paint immediately on theme flip even if reduced-motion is active
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motionQuery.matches) {
      window.dispatchEvent(new Event("resize"));
    }
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 h-full w-full"
    />
  );
}
