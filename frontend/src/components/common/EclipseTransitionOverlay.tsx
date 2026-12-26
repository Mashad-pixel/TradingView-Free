import React, { useEffect, useRef } from 'react';

export type ThemeMode = 'dark' | 'light';

interface Props {
  active: boolean;
  targetTheme: ThemeMode;
  onMidpoint: (theme: ThemeMode) => void;
  onDone: () => void;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const u = clamp((x - e0) / (e1 - e0), 0, 1);
  return u * u * (3 - 2 * u);
};

function lerpRGB(c1: [number, number, number], c2: [number, number, number], t: number): [number, number, number] {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}

function triRGB(
  day: [number, number, number],
  eclipse: [number, number, number],
  night: [number, number, number],
  t: number
): [number, number, number] {
  if (t <= 0.5) return lerpRGB(day, eclipse, t * 2);
  return lerpRGB(eclipse, night, (t - 0.5) * 2);
}

function rgbStr(c: [number, number, number], a = 1) {
  return a >= 1 ? `rgb(${c[0]}, ${c[1]}, ${c[2]})` : `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a.toFixed(3)})`;
}

export const EclipseTransitionOverlay: React.FC<Props> = ({ active, targetTheme, onMidpoint, onDone }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const badgeRef = useRef<HTMLDivElement | null>(null);
  const dotRef = useRef<HTMLSpanElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const trackGlowRef = useRef<HTMLDivElement | null>(null);
  const sunIconRef = useRef<HTMLDivElement | null>(null);
  const moonIconRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const coronaRingRef = useRef<HTMLDivElement | null>(null);
  const svgSunRef = useRef<SVGGElement | null>(null);
  const svgEclipseRef = useRef<SVGGElement | null>(null);
  const svgDiscRef = useRef<SVGCircleElement | null>(null);
  const svgFlareRef = useRef<SVGGElement | null>(null);
  const svgMoonRef = useRef<SVGGElement | null>(null);

  const onMidpointRef = useRef(onMidpoint);
  const onDoneRef = useRef(onDone);
  onMidpointRef.current = onMidpoint;
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!active) return;

    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    if (!canvas || !overlay) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const startT = targetTheme === 'dark' ? 0 : 1;
    const endT = targetTheme === 'dark' ? 1 : 0;
    const totalMs = 1250;
    const fadeOutMs = 240;
    const started = performance.now();
    let midpointFired = false;
    let rafId = 0;

    const drawBg = (timeSec: number, t: number) => {
      const w = window.innerWidth;
      const h = window.innerHeight;

      const bgTop = triRGB([237, 231, 222], [18, 15, 12], [14, 12, 10], t);
      const bgMid = triRGB([242, 237, 229], [28, 23, 18], [20, 17, 14], t);
      const bgBot = triRGB([224, 215, 202], [14, 11, 9], [10, 9, 8], t);

      const grad = ctx.createLinearGradient(0, 0, w * 0.4, h);
      grad.addColorStop(0, rgbStr(bgTop));
      grad.addColorStop(0.5, rgbStr(bgMid));
      grad.addColorStop(1, rgbStr(bgBot));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Eclipse ambient golden halo across entire desktop
      const eclipseStrength = Math.exp(-Math.pow((t - 0.5) / 0.24, 2));
      if (eclipseStrength > 0.01) {
        const rad = ctx.createRadialGradient(w * 0.5, h * 0.5, 16, w * 0.5, h * 0.5, Math.max(w, h) * 0.58);
        rad.addColorStop(0, `rgba(244, 192, 106, ${(0.22 * eclipseStrength).toFixed(3)})`);
        rad.addColorStop(0.5, `rgba(176, 122, 54, ${(0.09 * eclipseStrength).toFixed(3)})`);
        rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, w, h);
      }

      // Flowing silk ribbons
      const d1 = Math.sin(timeSec * 1.1) * 26;
      const d2 = Math.cos(timeSec * 0.9) * 30;
      const d3 = Math.sin(timeSec * 0.7 + 1.4) * 22;

      const ribbons = [
        {
          p0: [-w * 0.16, h * 0.48 + d1],
          cp1: [w * 0.28, h * 0.38 - d2 * 0.5],
          cp2: [w * 0.65, h * 0.24 + d1 * 0.6],
          p1: [w * 1.16, h * 0.08 + d2],
          width: Math.max(w, h) * 0.056,
        },
        {
          p0: [w * 0.2 + d3 * 0.4, h * 1.1],
          cp1: [w * 0.34 - d1 * 0.5, h * 0.72],
          cp2: [w * 0.54 + d2 * 0.6, h * 0.46],
          p1: [w * 1.16, h * 0.34 - d3],
          width: Math.max(w, h) * 0.068,
        },
      ];

      const darkFactor = smoothstep(0.15, 0.55, t);
      const dayFactor = 1 - darkFactor;

      ribbons.forEach((r) => {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(r.p0[0], r.p0[1]);
        ctx.bezierCurveTo(r.cp1[0], r.cp1[1], r.cp2[0], r.cp2[1], r.p1[0], r.p1[1]);

        if (dayFactor > 0.01) {
          ctx.strokeStyle = `rgba(255, 252, 247, ${(0.58 * dayFactor).toFixed(3)})`;
          ctx.lineWidth = r.width * 0.7;
          ctx.filter = 'blur(16px)';
          ctx.stroke();
        }
        if (darkFactor > 0.01) {
          const boost = 1 + eclipseStrength * 0.6;
          const outer = triRGB([230, 210, 180], [238, 184, 102], [168, 134, 92], t);
          const core = triRGB([255, 250, 240], [255, 232, 178], [218, 184, 138], t);
          ctx.strokeStyle = rgbStr(outer, clamp(0.26 * darkFactor * boost, 0, 0.55));
          ctx.lineWidth = r.width * 0.85;
          ctx.filter = 'blur(20px)';
          ctx.stroke();

          ctx.strokeStyle = rgbStr(core, clamp(0.48 * darkFactor * boost, 0, 0.85));
          ctx.lineWidth = Math.max(2.5, r.width * 0.08);
          ctx.filter = 'blur(2px)';
          ctx.stroke();
        }
        ctx.restore();
      });
    };

    const render = (now: number) => {
      const elapsed = now - started;
      const rawP = clamp(elapsed / totalMs, 0, 1);
      // Smooth ease-in-out cubic so eclipse totality lingers briefly right in the center
      const eased = rawP < 0.5 ? 4 * rawP * rawP * rawP : 1 - Math.pow(-2 * rawP + 2, 3) / 2;
      const t = lerp(startT, endT, eased);
      const timeSec = elapsed * 0.001;

      if (!midpointFired && rawP >= 0.48) {
        midpointFired = true;
        onMidpointRef.current(targetTheme);
      }

      drawBg(timeSec, t);

      const darkMix = smoothstep(0.16, 0.52, t);
      const eclipsePeak = Math.exp(-Math.pow((t - 0.5) / 0.17, 2));
      const dayMix = 1 - smoothstep(0.08, 0.44, t);
      const nightMix = smoothstep(0.55, 0.92, t);
      const mode = t < 0.3 ? 'DAY' : t <= 0.7 ? 'SOLAR ECLIPSE' : 'NIGHT';

      if (labelRef.current && labelRef.current.textContent !== mode) {
        labelRef.current.textContent = mode;
      }
      if (badgeRef.current) {
        const bg = triRGB([250, 247, 242], [28, 25, 22], [28, 25, 22], t);
        const border = triRGB([255, 255, 255], [255, 224, 170], [255, 255, 255], t);
        const text = triRGB([46, 42, 38], [244, 228, 198], [236, 232, 226], t);
        badgeRef.current.style.backgroundColor = rgbStr(bg, lerp(0.72, 0.82, darkMix));
        badgeRef.current.style.border = `1px solid ${rgbStr(border, lerp(0.55, 0.18, darkMix) + eclipsePeak * 0.16)}`;
        badgeRef.current.style.color = rgbStr(text);
      }
      if (dotRef.current) {
        const dotColor = triRGB([38, 34, 30], [248, 206, 122], [245, 242, 236], t);
        dotRef.current.style.backgroundColor = rgbStr(dotColor);
        dotRef.current.style.boxShadow =
          eclipsePeak > 0.2 ? `0 0 ${12 * eclipsePeak}px rgba(248, 206, 122, ${(0.95 * eclipsePeak).toFixed(2)})` : 'none';
      }

      if (trackRef.current && thumbRef.current) {
        const top = triRGB([246, 241, 234], [52, 46, 38], [38, 34, 30], t);
        const bot = triRGB([236, 228, 217], [28, 24, 20], [22, 19, 16], t);
        const border = triRGB([255, 255, 255], [232, 192, 128], [130, 118, 104], t);
        trackRef.current.style.background = `linear-gradient(180deg, ${rgbStr(top, 0.82)} 0%, ${rgbStr(bot, 0.9)} 100%)`;
        trackRef.current.style.border = `1.5px solid ${rgbStr(border, lerp(0.78, 0.28, darkMix) + eclipsePeak * 0.18)}`;

        const trackW = trackRef.current.clientWidth || 460;
        const thumbW = thumbRef.current.clientWidth || 196;
        const pad = 12;
        const x = Math.max(0, trackW - thumbW - pad * 2) * t;
        thumbRef.current.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;

        const thC = triRGB([253, 250, 246], [56, 46, 34], [52, 46, 40], t);
        const thE = triRGB([236, 229, 219], [28, 22, 16], [26, 22, 19], t);
        const thRim = triRGB([255, 255, 255], [248, 208, 134], [175, 164, 150], t);
        thumbRef.current.style.background = `radial-gradient(circle at 38% 30%, ${rgbStr(thC, 0.94)} 0%, ${rgbStr(thE, 0.96)} 100%)`;
        thumbRef.current.style.border = `1.5px solid ${rgbStr(thRim, lerp(0.9, 0.34, darkMix) + eclipsePeak * 0.28)}`;
      }

      if (trackGlowRef.current) trackGlowRef.current.style.opacity = (eclipsePeak * 1).toFixed(3);
      if (coronaRingRef.current) coronaRingRef.current.style.opacity = (eclipsePeak * 1).toFixed(3);
      if (sunIconRef.current) sunIconRef.current.style.opacity = (smoothstep(0.38, 0.85, t) * 0.58).toFixed(3);
      if (moonIconRef.current) moonIconRef.current.style.opacity = ((1 - smoothstep(0.15, 0.62, t)) * 0.62).toFixed(3);

      if (svgSunRef.current) {
        svgSunRef.current.style.opacity = dayMix.toFixed(3);
        svgSunRef.current.setAttribute('transform', `scale(${lerp(0.62, 1.05, dayMix).toFixed(3)}) rotate(${((1 - dayMix) * 28).toFixed(2)})`);
      }
      if (svgEclipseRef.current) {
        svgEclipseRef.current.style.opacity = Math.pow(eclipsePeak, 0.78).toFixed(3);
        svgEclipseRef.current.setAttribute('transform', `scale(${lerp(0.84, 1.12, eclipsePeak).toFixed(3)})`);
      }
      if (svgDiscRef.current) {
        svgDiscRef.current.setAttribute('cx', ((0.5 - t) * 18).toFixed(2));
      }
      if (svgFlareRef.current) {
        const pulse = 0.92 + Math.sin(timeSec * 8) * 0.12;
        svgFlareRef.current.setAttribute('transform', `translate(12.2, -11.2) scale(${(eclipsePeak * pulse).toFixed(3)})`);
      }
      if (svgMoonRef.current) {
        svgMoonRef.current.style.opacity = nightMix.toFixed(3);
        svgMoonRef.current.setAttribute('transform', `scale(${lerp(0.68, 1.06, nightMix).toFixed(3)})`);
      }

      // Smooth fade-in and fade-out
      if (elapsed > totalMs) {
        const outP = clamp((elapsed - totalMs) / fadeOutMs, 0, 1);
        overlay.style.opacity = (1 - outP).toFixed(3);
        if (outP >= 1) {
          onDoneRef.current();
          return;
        }
      } else {
        const inP = clamp(elapsed / 120, 0, 1);
        overlay.style.opacity = inP.toFixed(3);
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(rafId);
    };
  }, [active, targetTheme]);

  if (!active) return null;

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[120] flex flex-col items-center justify-center pointer-events-auto select-none"
      style={{ opacity: 0 }}
      aria-live="polite"
      aria-label="Switching appearance theme"
    >
      <canvas ref={canvasRef} className="fixed inset-0 w-full h-full pointer-events-none" />

      <div className="relative z-10 flex flex-col items-center gap-8 px-6">
        {/* Status Pill */}
        <div
          ref={badgeRef}
          className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full backdrop-blur-xl text-[12px] font-medium tracking-[0.2em] uppercase"
        >
          <span ref={dotRef} className="w-2 h-2 rounded-full" />
          <span ref={labelRef}>SOLAR ECLIPSE</span>
        </div>

        {/* Big Centered Eclipse Toggle Switch */}
        <div
          ref={trackRef}
          className="relative rounded-full backdrop-blur-2xl shadow-2xl"
          style={{
            width: 'min(480px, 88vw)',
            height: 'min(224px, 42vw)',
          }}
        >
          <div
            ref={trackGlowRef}
            className="absolute -inset-4 rounded-full pointer-events-none"
            style={{
              background:
                'radial-gradient(circle at 50% 50%, rgba(246, 198, 118, 0.38) 0%, rgba(212, 152, 74, 0.12) 45%, transparent 72%)',
              opacity: 0,
            }}
          />

          {/* Left Sun Track Icon */}
          <div
            ref={sunIconRef}
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 text-zinc-400 pointer-events-none"
            style={{ left: '20.5%', opacity: 0 }}
          >
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <circle cx="12" cy="12" r="4.2" />
              <line x1="12" y1="2.8" x2="12" y2="5.1" />
              <line x1="12" y1="18.9" x2="12" y2="21.2" />
              <line x1="2.8" y1="12" x2="5.1" y2="12" />
              <line x1="18.9" y1="12" x2="21.2" y2="12" />
              <line x1="5.5" y1="5.5" x2="7.1" y2="7.1" />
              <line x1="16.9" y1="16.9" x2="18.5" y2="18.5" />
              <line x1="18.5" y1="5.5" x2="16.9" y2="7.1" />
              <line x1="7.1" y1="16.9" x2="5.5" y2="18.5" />
            </svg>
          </div>

          {/* Right Moon Track Icon */}
          <div
            ref={moonIconRef}
            className="absolute top-1/2 -translate-y-1/2 translate-x-1/2 text-zinc-500 pointer-events-none"
            style={{ right: '20.5%', opacity: 0 }}
          >
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20.2 14.8A8.3 8.3 0 0 1 9.2 3.8a8.4 8.4 0 1 0 11 11z" />
            </svg>
          </div>

          {/* Gliding Celestial Thumb */}
          <div
            ref={thumbRef}
            className="absolute rounded-full flex items-center justify-center shadow-2xl pointer-events-none"
            style={{
              top: 12,
              left: 12,
              width: 'calc(min(224px, 42vw) - 24px)',
              height: 'calc(min(224px, 42vw) - 24px)',
            }}
          >
            <div
              ref={coronaRingRef}
              className="absolute -inset-px rounded-full pointer-events-none"
              style={{
                border: '2px solid rgba(255, 224, 168, 0.9)',
                boxShadow: 'inset 0 0 34px rgba(246, 196, 115, 0.5), 0 0 36px rgba(240, 186, 98, 0.35)',
                opacity: 0,
              }}
            />
            <svg className="relative z-10 w-[70%] h-[70%] overflow-visible" viewBox="-50 -50 100 100" aria-hidden="true">
              <defs>
                <radialGradient id="tv2-corona-glow" cx="50%" cy="50%" r="50%">
                  <stop offset="30%" stopColor="#fff5dd" stopOpacity="0.95" />
                  <stop offset="48%" stopColor="#f3c16c" stopOpacity="0.72" />
                  <stop offset="72%" stopColor="#d49342" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#d49342" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="tv2-diamond-glow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
                  <stop offset="28%" stopColor="#ffefc8" stopOpacity="0.9" />
                  <stop offset="65%" stopColor="#f5c068" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="#f5c068" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="tv2-eclipse-rim" x1="0%" y1="100%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#cf8d3b" />
                  <stop offset="55%" stopColor="#f8d48c" />
                  <stop offset="100%" stopColor="#fff9ea" />
                </linearGradient>
                <filter id="tv2-bloom" x="-60%" y="-60%" width="220%" height="220%">
                  <feGaussianBlur stdDeviation="2.8" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              <g ref={svgSunRef}>
                <circle cx="0" cy="0" r="8.8" fill="#181614" />
                <g stroke="#181614" strokeWidth="2.6" strokeLinecap="round">
                  <line x1="0" y1="-13.6" x2="0" y2="-18" />
                  <line x1="0" y1="13.6" x2="0" y2="18" />
                  <line x1="-13.6" y1="0" x2="-18" y2="0" />
                  <line x1="13.6" y1="0" x2="18" y2="0" />
                  <line x1="-9.6" y1="-9.6" x2="-12.8" y2="-12.8" />
                  <line x1="9.6" y1="9.6" x2="12.8" y2="12.8" />
                  <line x1="9.6" y1="-9.6" x2="12.8" y2="-12.8" />
                  <line x1="-9.6" y1="9.6" x2="-12.8" y2="12.8" />
                </g>
              </g>

              <g ref={svgEclipseRef} opacity="0">
                <circle cx="0" cy="0" r="38" fill="url(#tv2-corona-glow)" />
                <circle cx="0" cy="0" r="17" fill="none" stroke="url(#tv2-eclipse-rim)" strokeWidth="2.8" filter="url(#tv2-bloom)" />
                <circle cx="0" cy="0" r="16.6" fill="none" stroke="#fff4d8" strokeWidth="1.2" opacity="0.95" />
                <circle ref={svgDiscRef} cx="0" cy="0" r="15.5" fill="#090807" />
                <g ref={svgFlareRef} transform="translate(12.2, -11.2)">
                  <circle cx="0" cy="0" r="11" fill="url(#tv2-diamond-glow)" />
                  <path d="M0,-10 L1.1,-1.1 L10,0 L1.1,1.1 L0,10 L-1.1,1.1 L-10,0 L-1.1,-1.1 Z" fill="#fffdf7" />
                  <circle cx="0" cy="0" r="2.4" fill="#ffffff" />
                </g>
              </g>

              <g ref={svgMoonRef} opacity="0">
                <path
                  d="M12.2,3.4 A12.8,12.8 0 0,1 -3.4,-12.2 A13.2,13.2 0 1,0 12.2,3.4 Z"
                  fill="#ffffff"
                  filter="url(#tv2-bloom)"
                />
              </g>
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};
