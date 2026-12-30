import { useEffect, useRef } from 'react';
import type { CompanionEmotion, CompanionVoiceOption } from './companionTypes.ts';

interface DotCharacterProps {
  emotion: CompanionEmotion;
  audioLevel: number; // 0..1 live mic or speech amplitude
  palette: CompanionVoiceOption['palette'];
  size?: number;
}

interface BodyDot {
  // Base normalized shape coordinates
  bx: number;
  by: number;
  br: number;
  layer: 'body' | 'ear' | 'halo';
  colorMix: number; // 0 = primary, 1 = secondary, 2 = accent
  phase: number;
  ringAngle: number;
  ringRadius: number;
  // Smooth current state
  x: number;
  y: number;
  r: number;
  alpha: number;
}

interface FaceDot {
  role: 'leftEye' | 'rightEye' | 'mouth' | 'blush' | 'extra';
  index: number;
  x: number;
  y: number;
  r: number;
  alpha: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixRgb(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number
): [number, number, number] {
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * t),
    Math.round(c1[1] + (c2[1] - c1[1]) * t),
    Math.round(c1[2] + (c2[2] - c1[2]) * t),
  ];
}

function buildBodyDots(): BodyDot[] {
  const dots: BodyDot[] = [];
  let idx = 0;

  // Plump rounded mochi/cloud body built strictly from concentric soft pastel dot rings
  const rings = [
    { rx: 0, ry: 0, count: 1, r: 9.2 },
    { rx: 19, ry: 17, count: 7, r: 8.6 },
    { rx: 38, ry: 34, count: 13, r: 8.1 },
    { rx: 57, ry: 50, count: 18, r: 7.6 },
    { rx: 75, ry: 65, count: 24, r: 7.1 },
    { rx: 92, ry: 79, count: 28, r: 6.5 },
  ];

  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const a = ring.count === 1 ? 0 : (i / ring.count) * Math.PI * 2 + ring.rx * 0.015;
      const x = Math.cos(a) * ring.rx;
      const y = Math.sin(a) * ring.ry + 8;
      // Gently flatten the bottom for a cozy marshmallow base
      const flatY = y > 40 ? 40 + (y - 40) * 0.78 : y;
      dots.push({
        bx: x,
        by: flatY,
        br: ring.r,
        layer: 'body',
        colorMix: (Math.sin(a * 1.5 + ring.rx * 0.03) + 1) * 0.5,
        phase: idx * 0.37,
        ringAngle: a,
        ringRadius: ring.rx,
        x,
        y: flatY,
        r: ring.r,
        alpha: 0.96,
      });
      idx++;
    }
  }

  // Two adorable rounded bunny/bear ear bumps made from clustered dots
  const earOffsets = [-56, 56];
  for (const ex of earOffsets) {
    const earPoints = [
      { ox: 0, oy: -82, r: 6.6 },
      { ox: -10, oy: -70, r: 6.4 },
      { ox: 10, oy: -70, r: 6.4 },
      { ox: -5, oy: -58, r: 6.8 },
      { ox: 6, oy: -58, r: 6.8 },
      { ox: 0, oy: -71, r: 5.0 },
    ];
    for (let j = 0; j < earPoints.length; j++) {
      const p = earPoints[j];
      const bx = ex + p.ox * (ex < 0 ? 1 : -1) - (ex < 0 ? 4 : -4);
      dots.push({
        bx,
        by: p.oy,
        br: p.r,
        layer: 'ear',
        colorMix: j === earPoints.length - 1 ? 2 : 0.35,
        phase: idx * 0.43,
        ringAngle: Math.atan2(p.oy, bx),
        ringRadius: 88,
        x: bx,
        y: p.oy,
        r: p.r,
        alpha: 0.95,
      });
      idx++;
    }
  }

  // Orbiting soft sparkle halo dots that respond dynamically to voice & emotion
  const haloCount = 16;
  for (let i = 0; i < haloCount; i++) {
    const a = (i / haloCount) * Math.PI * 2;
    const rx = 122;
    const ry = 108;
    const x = Math.cos(a) * rx;
    const y = Math.sin(a) * ry + 4;
    dots.push({
      bx: x,
      by: y,
      br: i % 2 === 0 ? 4.2 : 2.8,
      layer: 'halo',
      colorMix: i % 3 === 0 ? 2 : i % 2 === 0 ? 1 : 0,
      phase: i * 0.65,
      ringAngle: a,
      ringRadius: 120,
      x,
      y,
      r: i % 2 === 0 ? 4.2 : 2.8,
      alpha: 0.42,
    });
  }

  return dots;
}

function buildFaceDots(): FaceDot[] {
  const dots: FaceDot[] = [];
  // 5 dots per eye (allows round eyes, smiling ^ arcs, sleepy dots, starry eyes, blinking!)
  for (let i = 0; i < 5; i++) {
    dots.push({ role: 'leftEye', index: i, x: -28, y: -4, r: 4.5, alpha: 1 });
    dots.push({ role: 'rightEye', index: i, x: 28, y: -4, r: 4.5, alpha: 1 });
  }
  // 7 dots for expressive mouth (smile, O mouth speaking, sad frown, wavy confused!)
  for (let i = 0; i < 7; i++) {
    dots.push({ role: 'mouth', index: i, x: 0, y: 20, r: 3.1, alpha: 1 });
  }
  // 6 cheek blush dots (3 left, 3 right)
  for (let i = 0; i < 6; i++) {
    const side = i < 3 ? -1 : 1;
    const k = i % 3;
    dots.push({
      role: 'blush',
      index: i,
      x: side * (48 + (k - 1) * 7),
      y: 16 + (k === 1 ? -3 : 2),
      r: k === 1 ? 5.2 : 3.8,
      alpha: 0.72,
    });
  }
  // 8 floating emotion dots (thought bubbles, sparkles, question mark, tiny hearts)
  for (let i = 0; i < 8; i++) {
    dots.push({ role: 'extra', index: i, x: 0, y: -110, r: 0, alpha: 0 });
  }
  return dots;
}

export function DotCharacter({
  emotion,
  audioLevel,
  palette,
  size = 340,
}: DotCharacterProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const emotionRef = useRef<CompanionEmotion>(emotion);
  const audioLevelRef = useRef(audioLevel);
  const paletteRef = useRef(palette);

  emotionRef.current = emotion;
  audioLevelRef.current = audioLevel;
  paletteRef.current = palette;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;

    const bodyDots = buildBodyDots();
    const faceDots = buildFaceDots();

    let curPrimary = [...paletteRef.current.primary] as [number, number, number];
    let curSecondary = [...paletteRef.current.secondary] as [number, number, number];
    let curAccent = [...paletteRef.current.accent] as [number, number, number];
    let curBlush = [...paletteRef.current.blush] as [number, number, number];

    let smoothAudio = 0;
    let bodyBounceY = 0;
    let bodyTilt = 0;
    let bodyScaleX = 1;
    let bodyScaleY = 1;
    let blinkTimer = 2.6;
    let blinkAmount = 0;
    let time = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const animate = (ts: number) => {
      const rawDt = Math.min((ts - lastTs) / 1000, 0.05);
      lastTs = ts;
      const dt = prefersReduced ? rawDt * 0.2 : rawDt;
      time += dt;

      const emo = emotionRef.current;
      const targetPalette = paletteRef.current;
      const kColor = 1 - Math.exp(-dt * 4.5);
      curPrimary = mixRgb(curPrimary, targetPalette.primary, kColor);
      curSecondary = mixRgb(curSecondary, targetPalette.secondary, kColor);
      curAccent = mixRgb(curAccent, targetPalette.accent, kColor);
      curBlush = mixRgb(curBlush, targetPalette.blush, kColor);

      const targetAudio = Math.max(0, Math.min(1, audioLevelRef.current));
      smoothAudio = lerp(smoothAudio, targetAudio, 1 - Math.exp(-dt * 16));

      // Natural blinking cycle
      blinkTimer -= dt;
      if (blinkTimer <= 0) {
        blinkTimer = emo === 'excited' ? 1.8 + Math.random() * 2.2 : 2.8 + Math.random() * 3.0;
      }
      const inBlink = blinkTimer > 0 && blinkTimer < 0.16 && emo !== 'happy' && emo !== 'sad';
      blinkAmount = lerp(blinkAmount, inBlink ? 1 : 0, 1 - Math.exp(-dt * 26));

      // Whole-body organic spring motion per emotion
      let tBounce = Math.sin(time * 2.1) * 5;
      let tTilt = Math.sin(time * 1.1) * 0.025;
      let tScaleX = 1 + Math.sin(time * 2.1 + 0.5) * 0.018;
      let tScaleY = 1 - Math.sin(time * 2.1 + 0.5) * 0.018;

      if (emo === 'listening') {
        tBounce = Math.sin(time * 2.8) * 3 - smoothAudio * 7;
        tTilt = Math.sin(time * 1.8) * 0.04;
        const swell = 1 + smoothAudio * 0.075;
        tScaleX = swell;
        tScaleY = swell;
      } else if (emo === 'thinking') {
        tBounce = Math.sin(time * 2.6) * 6;
        tTilt = Math.sin(time * 1.9) * 0.09;
        tScaleX = 0.97 + Math.sin(time * 3.2) * 0.025;
        tScaleY = 1.02 - Math.sin(time * 3.2) * 0.025;
      } else if (emo === 'speaking') {
        tBounce = -Math.abs(Math.sin(time * 6.5)) * (5 + smoothAudio * 10);
        tTilt = Math.sin(time * 3.8) * (0.04 + smoothAudio * 0.05);
        tScaleX = 1 + smoothAudio * 0.055;
        tScaleY = 1 - smoothAudio * 0.03 + Math.abs(Math.sin(time * 6.5)) * 0.04;
      } else if (emo === 'happy') {
        tBounce = -Math.abs(Math.sin(time * 5.2)) * 14;
        tTilt = Math.sin(time * 2.6) * 0.06;
        tScaleX = 1.02 + Math.cos(time * 5.2) * 0.035;
        tScaleY = 0.98 - Math.cos(time * 5.2) * 0.035;
      } else if (emo === 'excited') {
        tBounce = -Math.abs(Math.sin(time * 8.4)) * 22;
        tTilt = Math.sin(time * 5.5) * 0.1;
        tScaleX = 1.04 + Math.cos(time * 8.4) * 0.055;
        tScaleY = 0.96 - Math.cos(time * 8.4) * 0.055;
      } else if (emo === 'sad') {
        tBounce = 10 + Math.sin(time * 1.3) * 2.5;
        tTilt = Math.sin(time * 0.9) * 0.05 - 0.04;
        tScaleX = 1.04;
        tScaleY = 0.92;
      } else if (emo === 'confused') {
        tBounce = Math.sin(time * 2.2) * 4;
        tTilt = 0.14 + Math.sin(time * 1.7) * 0.03;
        tScaleX = 0.99;
        tScaleY = 1.01;
      }

      const kBody = 1 - Math.exp(-dt * 8.5);
      bodyBounceY = lerp(bodyBounceY, tBounce, kBody);
      bodyTilt = lerp(bodyTilt, tTilt, kBody);
      bodyScaleX = lerp(bodyScaleX, tScaleX, kBody);
      bodyScaleY = lerp(bodyScaleY, tScaleY, kBody);

      // Clear canvas
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2 + 10;
      const scaleFactor = size / 340;

      // Soft ground shadow ellipse made from faint dotted cushion
      const shadowScale = 1 - Math.max(0, -bodyBounceY) * 0.015;
      ctx.save();
      ctx.translate(cx, cy + 92 * scaleFactor);
      ctx.scale(shadowScale * scaleFactor, scaleFactor);
      ctx.fillStyle = `rgba(${curPrimary[0]}, ${curPrimary[1]}, ${curPrimary[2]}, 0.16)`;
      for (let i = -3; i <= 3; i++) {
        const sr = (1 - Math.abs(i) / 4.2) * 11;
        ctx.beginPath();
        ctx.arc(i * 18, 0, sr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.translate(cx, cy + bodyBounceY * scaleFactor);
      ctx.rotate(bodyTilt);
      ctx.scale(bodyScaleX * scaleFactor, bodyScaleY * scaleFactor);

      // Update & draw body, ear, and halo dots
      const kDot = 1 - Math.exp(-dt * 10);
      for (const dot of bodyDots) {
        let tx = dot.bx;
        let ty = dot.by;
        let tr = dot.br;
        let ta = 0.95;

        if (dot.layer === 'body') {
          const wave =
            emo === 'thinking'
              ? Math.sin(time * 4.5 + dot.ringAngle * 3 + dot.ringRadius * 0.06) * 5.2
              : emo === 'excited'
                ? Math.sin(time * 9.0 + dot.phase) * 3.8
                : emo === 'speaking'
                  ? Math.sin(time * 7.2 + dot.ringAngle * 2) * (1.5 + smoothAudio * 4.5)
                  : Math.sin(time * 2.3 + dot.phase) * 1.9;
          const radialShift = emo === 'listening' ? smoothAudio * 8 * (dot.ringRadius / 92) : 0;
          tx += Math.cos(dot.ringAngle) * (wave + radialShift);
          ty += Math.sin(dot.ringAngle) * (wave + radialShift);
          tr = dot.br * (1 + Math.sin(time * 2.6 + dot.phase) * 0.07);
          if (emo === 'sad') {
            ty += Math.abs(dot.bx) * 0.05;
            ta = 0.88;
          }
        } else if (dot.layer === 'ear') {
          const earWiggle =
            emo === 'excited'
              ? Math.sin(time * 12 + (dot.bx > 0 ? Math.PI : 0)) * 7
              : emo === 'happy'
                ? Math.sin(time * 6.5 + (dot.bx > 0 ? 0.5 : 0)) * 4
                : emo === 'listening'
                  ? -6 - smoothAudio * 8
                  : emo === 'sad'
                    ? 12
                    : Math.sin(time * 2.2 + dot.phase) * 1.8;
          ty += earWiggle;
          if (emo === 'sad') {
            tx += dot.bx > 0 ? 10 : -10;
          }
          ta = 0.96;
        } else {
          // Orbiting halo dots
          const orbitSpeed =
            emo === 'thinking'
              ? 1.55
              : emo === 'excited'
                ? 2.2
                : emo === 'speaking'
                  ? 0.95 + smoothAudio * 0.9
                  : emo === 'listening'
                    ? 0.65
                    : 0.28;
          const angle = dot.ringAngle + time * orbitSpeed;
          const expand =
            emo === 'excited'
              ? 14 + Math.sin(time * 8 + dot.phase) * 10
              : emo === 'listening'
                ? 6 + smoothAudio * 26 * (0.6 + 0.4 * Math.sin(time * 7 + dot.phase))
                : emo === 'speaking'
                  ? 4 + smoothAudio * 22 * (0.5 + 0.5 * Math.cos(time * 9 + dot.phase))
                  : emo === 'happy'
                    ? 8 + Math.sin(time * 5 + dot.phase) * 6
                    : emo === 'sad'
                      ? -6
                      : Math.sin(time * 1.8 + dot.phase) * 4;
          tx = Math.cos(angle) * (120 + expand);
          ty = Math.sin(angle) * (104 + expand) + (emo === 'happy' ? -4 : 4);
          tr =
            emo === 'excited' || emo === 'speaking'
              ? dot.br * (1.1 + smoothAudio * 0.6 + Math.sin(time * 6 + dot.phase) * 0.25)
              : emo === 'listening'
                ? dot.br * (1 + smoothAudio * 0.65)
                : dot.br;
          ta =
            emo === 'sad'
              ? 0.25
              : emo === 'listening' || emo === 'speaking' || emo === 'excited'
                ? 0.72 + Math.sin(time * 5 + dot.phase) * 0.2
                : 0.45 + Math.sin(time * 2.2 + dot.phase) * 0.14;
        }

        dot.x = lerp(dot.x, tx, kDot);
        dot.y = lerp(dot.y, ty, kDot);
        dot.r = lerp(dot.r, tr, kDot);
        dot.alpha = lerp(dot.alpha, ta, kDot);

        const c =
          dot.colorMix >= 1.5
            ? curAccent
            : mixRgb(curPrimary, curSecondary, Math.min(1, Math.max(0, dot.colorMix)));

        ctx.fillStyle = `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${dot.alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, Math.max(0.5, dot.r), 0, Math.PI * 2);
        ctx.fill();
      }

      // Compute expressive face dot targets (strictly dots!)
      const eyeLookX =
        emo === 'thinking' ? Math.sin(time * 1.5) * 9 + 6 : emo === 'confused' ? -4 : 0;
      const eyeLookY =
        emo === 'thinking' ? -10 : emo === 'sad' ? 6 : emo === 'listening' ? -2 : 0;

      const kFace = 1 - Math.exp(-dt * 14);
      for (const f of faceDots) {
        let tx = f.x;
        let ty = f.y;
        let tr = f.r;
        let ta = f.alpha;

        if (f.role === 'leftEye' || f.role === 'rightEye') {
          const isLeft = f.role === 'leftEye';
          const ex = (isLeft ? -30 : 30) + eyeLookX;
          const ey = -4 + eyeLookY;
          const i = f.index;

          if (emo === 'happy' || emo === 'excited') {
            // Adorable smiling ^ ^ dot arcs!
            const arcOffset = i - 2; // -2..2
            tx = ex + arcOffset * 5.8;
            ty = ey + Math.abs(arcOffset) * Math.abs(arcOffset) * 2.1 - 3;
            tr = emo === 'excited' ? 3.9 : 3.5;
            ta = 0.96;
          } else if (emo === 'sad') {
            // Soft caring drooping arc
            const arcOffset = i - 2;
            tx = ex + arcOffset * 5.2;
            ty = ey - Math.abs(arcOffset) * 1.6 + (isLeft ? arcOffset * 1.2 : -arcOffset * 1.2) + 4;
            tr = 3.2;
            ta = 0.85;
          } else if (emo === 'confused') {
            // Funny curious mismatched dot eyes!
            const clusterOffsets = [
              [0, 0],
              [-4, -3],
              [4, -3],
              [-4, 3],
              [4, 3],
            ];
            const [ox, oy] = clusterOffsets[i];
            const s = isLeft ? 1.15 : 0.72;
            tx = ex + ox * s;
            ty = ey + oy * s + (isLeft ? -3 : 3);
            tr = isLeft ? 4.4 : 3.1;
            ta = 0.96;
          } else {
            // Expressive plump round dot eyes with smooth blinking
            const clusterOffsets = [
              [0, 0],
              [-4.2, -4.0],
              [4.2, -4.0],
              [-4.2, 4.0],
              [4.2, 4.0],
            ];
            const [ox, oy] = clusterOffsets[i];
            tx = ex + ox;
            ty = ey + oy * (1 - blinkAmount * 0.92);
            tr = blinkAmount > 0.55 ? 2.6 : i === 0 ? 5.2 : 4.2;
            ta = 0.96;
          }
        } else if (f.role === 'mouth') {
          const m = f.index - 3; // -3..3
          const my = 20;

          if (emo === 'speaking') {
            // Animated cute oval dot mouth syncing directly to AI voice amplitude!
            const openAmt = 2.5 + smoothAudio * 10.5 + Math.abs(Math.sin(time * 13)) * 2.5;
            const angle = (f.index / 7) * Math.PI * 2;
            tx = Math.cos(angle) * (8 + smoothAudio * 6);
            ty = my + Math.sin(angle) * openAmt;
            tr = 2.7 + smoothAudio * 0.8;
            ta = 0.92;
          } else if (emo === 'happy' || emo === 'excited') {
            tx = m * 5.2;
            ty = my - Math.abs(m) * Math.abs(m) * 1.1 + 4;
            tr = 3.0;
            ta = 0.95;
          } else if (emo === 'sad') {
            tx = m * 4.5;
            ty = my + Math.abs(m) * Math.abs(m) * 1.1 + 2;
            tr = 2.7;
            ta = 0.82;
          } else if (emo === 'confused') {
            tx = m * 4.6;
            ty = my + Math.sin(m * 1.3 + time * 2) * 3.5;
            tr = 2.7;
            ta = 0.9;
          } else if (emo === 'thinking') {
            tx = 6 + m * 2.6;
            ty = my + 1;
            tr = Math.abs(m) <= 1 ? 2.9 : 1.8;
            ta = Math.abs(m) <= 1 ? 0.9 : 0;
          } else if (emo === 'listening') {
            tx = m * 3.4;
            ty = my - Math.abs(m) * 0.4 + 2 + smoothAudio * 2;
            tr = Math.abs(m) <= 2 ? 2.9 : 0;
            ta = Math.abs(m) <= 2 ? 0.9 : 0;
          } else {
            // Sweet gentle idle smile
            tx = m * 4.0;
            ty = my - Math.abs(m) * 0.9 + 3;
            tr = Math.abs(m) <= 2 ? 2.8 : 0;
            ta = Math.abs(m) <= 2 ? 0.88 : 0;
          }
        } else if (f.role === 'blush') {
          const side = f.index < 3 ? -1 : 1;
          const k = f.index % 3;
          tx = side * (50 + (k - 1) * 7.5);
          ty = 15 + (k === 1 ? -3 : 2);
          tr = k === 1 ? 5.6 : 4.0;
          ta =
            emo === 'happy' || emo === 'excited'
              ? 0.92
              : emo === 'sad'
                ? 0.36
                : 0.68 + smoothAudio * 0.22;
        } else if (f.role === 'extra') {
          const i = f.index;
          if (emo === 'thinking' && i < 3) {
            // Floating bouncing thought dots!
            tx = 72 + i * 13;
            ty = -76 - i * 13 + Math.sin(time * 5 - i * 0.8) * 5;
            tr = 3.2 + i * 1.4;
            ta = 0.88;
          } else if (emo === 'confused' && i < 6) {
            // Cute floating dot question mark "?"
            const qPts = [
              [84, -98],
              [94, -104],
              [102, -97],
              [96, -86],
              [92, -77],
              [92, -64],
            ];
            tx = qPts[i][0];
            ty = qPts[i][1] + Math.sin(time * 3.5) * 4;
            tr = i === 5 ? 3.8 : 3.2;
            ta = 0.92;
          } else if ((emo === 'excited' || emo === 'happy') && i < 6) {
            // Floating cheerful sparkle dots!
            const a = (i / 6) * Math.PI * 2 + time * 0.9;
            const rr = 114 + Math.sin(time * 6 + i) * 14;
            tx = Math.cos(a) * rr;
            ty = Math.sin(a) * (rr * 0.78) - 24;
            tr = emo === 'excited' ? 4.4 : 3.3;
            ta = 0.82;
          } else {
            tr = 0;
            ta = 0;
          }
        }

        f.x = lerp(f.x, tx, kFace);
        f.y = lerp(f.y, ty, kFace);
        f.r = lerp(f.r, tr, kFace);
        f.alpha = lerp(f.alpha, ta, kFace);

        if (f.alpha < 0.02 || f.r < 0.3) continue;

        if (f.role === 'blush') {
          ctx.fillStyle = `rgba(${curBlush[0]}, ${curBlush[1]}, ${curBlush[2]}, ${f.alpha.toFixed(3)})`;
        } else if (f.role === 'extra') {
          ctx.fillStyle = `rgba(${curAccent[0]}, ${curAccent[1]}, ${curAccent[2]}, ${f.alpha.toFixed(3)})`;
        } else {
          // Soft dark berry/plum-ink dots for crisp, adorable cartoon contrast
          ctx.fillStyle = `rgba(43, 39, 64, ${f.alpha.toFixed(3)})`;
        }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();

        // Add tiny twinkling white sparkle highlight dot inside the center of open eyes
        if (
          (f.role === 'leftEye' || f.role === 'rightEye') &&
          f.index === 0 &&
          emo !== 'happy' &&
          emo !== 'excited' &&
          emo !== 'sad' &&
          blinkAmount < 0.45
        ) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.beginPath();
          ctx.arc(f.x - 2.6, f.y - 2.8, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(rafId);
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`Animated dot companion feeling ${emotion}`}
      className="select-none pointer-events-none block"
    />
  );
}
