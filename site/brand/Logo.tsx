// 卖家雷达字标与雷达标记。页面用 Wordmark 画站名，RingMark 兼作加载动画。
import { SITE } from "../site.ts";

export function Wordmark({ size = 24, className = "", title = SITE.name }: { size?: number; className?: string; title?: string }) {
  return (
    <span className={`inline-flex items-center font-black leading-none tracking-[-0.03em] ${className}`} style={{ fontSize: Math.round(size * 0.92) }} aria-label={title} role="img">
      <RingMark className="mr-[0.28em] inline-block size-[0.86em] text-accent" />
      <span aria-hidden="true">{SITE.name}</span>
    </span>
  );
}

/** Concentric radar rings, a sweep, and a detected signal; spinning, it is the loader. */
export function RingMark({ className = "", spinning = false }: { className?: string; spinning?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".45" />
      <circle cx="12" cy="12" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.25" opacity=".7" />
      <g style={spinning ? { transformOrigin: "12px 12px", animation: "spin-slow 1.1s linear infinite" } : undefined}>
        <path d="M12 12 19.1 5.4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M12 12 19.6 4.9A10.4 10.4 0 0 1 22.4 12Z" fill="currentColor" opacity=".18" />
      </g>
      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
      <circle cx="19.1" cy="5.4" r="1.5" fill="#ffb84d" />
    </svg>
  );
}
