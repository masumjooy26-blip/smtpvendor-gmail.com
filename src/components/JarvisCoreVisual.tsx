import React, { useEffect, useRef } from 'react';

export type JarvisCoreState = 'idle' | 'listening' | 'processing' | 'speaking';

interface CoreProps {
  state: JarvisCoreState;
  analyser: AnalyserNode | null;
  onToggleVoice: () => void;
  voiceLabel: string;
}

export const JarvisCoreAperture: React.FC<CoreProps> = ({
  state,
  analyser,
  onToggleVoice,
  voiceLabel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const bufferLength = analyser ? analyser.frequencyBinCount : 32;
    const dataArray = new Uint8Array(bufferLength);

    const draw = (time: number) => {
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      if (analyser && (state === 'listening' || state === 'speaking')) {
        analyser.getByteFrequencyData(dataArray);
      }

      const barCount = 36;
      const barWidth = width / barCount;
      const midY = height / 2;

      for (let i = 0; i < barCount; i++) {
        let amplitude = 0.08;
        if (analyser && (state === 'listening' || state === 'speaking')) {
          const val = dataArray[i % bufferLength] / 255;
          amplitude = Math.max(0.1, val * 0.9);
        } else if (state === 'processing') {
          amplitude = 0.2 + 0.35 * Math.abs(Math.sin(time * 0.008 + i * 0.35));
        } else if (state === 'speaking') {
          amplitude = 0.25 + 0.5 * Math.abs(Math.sin(time * 0.014 + i * 0.5));
        } else {
          amplitude = 0.08 + 0.06 * Math.sin(time * 0.003 + i * 0.4);
        }

        const barH = Math.max(3, amplitude * (height - 8));
        const x = i * barWidth + barWidth * 0.2;
        const w = Math.max(2, barWidth * 0.55);

        ctx.fillStyle =
          state === 'listening'
            ? 'rgba(239, 68, 68, 0.85)'
            : state === 'processing'
              ? 'rgba(56, 189, 248, 0.85)'
              : 'rgba(245, 158, 11, 0.85)';

        ctx.fillRect(x, midY - barH / 2, w, barH);
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [analyser, state]);

  const ringSpeed =
    state === 'processing'
      ? 'animate-[spin_4s_linear_infinite]'
      : state === 'listening' || state === 'speaking'
        ? 'animate-[spin_8s_linear_infinite]'
        : 'animate-[spin_24s_linear_infinite]';

  const reverseRingSpeed =
    state === 'processing'
      ? 'animate-[spin_6s_linear_infinite_reverse]'
      : 'animate-[spin_32s_linear_infinite_reverse]';

  const accentStroke =
    state === 'listening'
      ? 'stroke-red-500'
      : state === 'processing'
        ? 'stroke-sky-400'
        : 'stroke-amber-500';

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6">
      <button
        type="button"
        onClick={onToggleVoice}
        title={voiceLabel}
        className="relative w-28 h-28 shrink-0 flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 group"
      >
        <svg
          viewBox="0 0 120 120"
          className={`absolute inset-0 w-full h-full ${ringSpeed}`}
          aria-hidden="true"
        >
          <circle
            cx="60"
            cy="60"
            r="56"
            fill="none"
            className="stroke-slate-300 dark:stroke-slate-700"
            strokeWidth="1.5"
            strokeDasharray="10 6 3 6"
          />
          <circle
            cx="60"
            cy="60"
            r="49"
            fill="none"
            className={accentStroke}
            strokeWidth="2"
            strokeDasharray="42 28 18 28"
          />
        </svg>

        <svg
          viewBox="0 0 120 120"
          className={`absolute inset-0 w-full h-full ${reverseRingSpeed}`}
          aria-hidden="true"
        >
          <circle
            cx="60"
            cy="60"
            r="42"
            fill="none"
            className="stroke-slate-400/50 dark:stroke-slate-600/60"
            strokeWidth="1"
            strokeDasharray="6 4"
          />
        </svg>

        <div className="w-16 h-16 rounded-full overflow-hidden border border-slate-300 dark:border-slate-700 bg-slate-900 shadow-sm group-hover:scale-105 transition-transform">
          <img
            src="/src/assets/images/elis_core_emblem_1796488095772.jpg"
            alt="mIT Core Aperture"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
      </button>

      <div className="flex-1 w-full space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono uppercase tracking-wider">
            {state === 'listening'
              ? 'MIC ACTIVE · LISTENING'
              : state === 'processing'
                ? 'GEMINI CORE · ANALYZING'
                : state === 'speaking'
                  ? 'VOICE OUTPUT · SPEAKING'
                  : 'mIT CORE · STANDBY'}
          </span>
          <span className="font-mono tabular-nums">24kHz Audio Ready</span>
        </div>
        <canvas
          ref={canvasRef}
          width={420}
          height={44}
          className="w-full h-11 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        />
      </div>
    </div>
  );
};

interface GaugeProps {
  label: string;
  percent: number;
  sublabel: string;
  tone?: 'amber' | 'sky' | 'emerald';
}

export const RadialArcGauge: React.FC<GaugeProps> = ({
  label,
  percent,
  sublabel,
  tone = 'amber',
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  const strokeClass =
    clamped > 85
      ? 'stroke-red-500'
      : tone === 'sky'
        ? 'stroke-sky-500'
        : tone === 'emerald'
          ? 'stroke-emerald-500'
          : 'stroke-amber-500';

  return (
    <div className="flex items-center gap-3.5 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
      <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
        <svg viewBox="0 0 64 64" className="w-16 h-16 -rotate-90" aria-hidden="true">
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            strokeWidth="5"
            className="stroke-slate-200 dark:stroke-slate-800"
          />
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className={`${strokeClass} transition-all duration-300`}
          />
        </svg>
        <span className="absolute text-xs font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
          {Math.round(clamped)}%
        </span>
      </div>
      <div className="min-w-0">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
          {label}
        </div>
        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate mt-0.5">
          {sublabel}
        </div>
      </div>
    </div>
  );
};
