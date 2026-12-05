/** The Pillena wordmark: berry letters, the "ll" as two capsules (one full, one half-taken), terracotta accents (chosen 2026-12-06). */
const BERRY = '#5A2A3C';
const TERRACOTTA = '#D0643F';
const CREAM = '#FFF6EE';
const FONT = { fontFamily: "'Fredoka', 'Figtree Variable', sans-serif", fontWeight: 600, fontSize: 58 } as const;

export function Logo({ height = 32, className }: { height?: number; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 200 80" height={height} width={(height * 200) / 80} role="img" aria-label="Pillena">
      {/* "p" + dotless i; the dot is a terracotta circle */}
      <text x="0" y="60" fill={BERRY} textLength="50" lengthAdjust="spacingAndGlyphs" style={FONT}>
        pı
      </text>
      <circle cx="43" cy="18" r="6.5" fill={TERRACOTTA} />
      <rect className="logo-capsule" x="56" y="14" width="14" height="46" rx="7" fill={TERRACOTTA} />
      <g className="logo-capsule">
        <rect x="75.5" y="15.5" width="12" height="43" rx="6" fill={CREAM} stroke={BERRY} strokeWidth="3" />
        <path d="M75.5 37H87.5V52.5A6 6 0 0 1 75.5 52.5Z" fill={TERRACOTTA} />
      </g>
      <text x="93" y="60" fill={BERRY} textLength="104" lengthAdjust="spacingAndGlyphs" style={FONT}>
        ena
      </text>
    </svg>
  );
}
