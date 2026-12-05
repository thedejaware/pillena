/** The Pillena wordmark: berry letters, a ringing terracotta bell as the dot of the "i" (chosen 2026-12-06). */
const BERRY = '#5A2A3C';
const BELL = '#E07A5F';
const FONT = { fontFamily: "'Fredoka', 'Figtree Variable', sans-serif", fontWeight: 600, fontSize: 58 } as const;

export function Logo({ height = 32, className }: { height?: number; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 214 80" height={height} width={(height * 214) / 80} role="img" aria-label="Pillena">
      <text x="0" y="62" fill={BERRY} textLength="34" lengthAdjust="spacingAndGlyphs" style={FONT}>
        p
      </text>
      {/* dotless i: the bell is its dot */}
      <text x="36" y="62" fill={BERRY} textLength="15" lengthAdjust="spacingAndGlyphs" style={FONT}>
        ı
      </text>
      <g className="logo-bell" fill={BELL}>
        <path d="M35 23V17A8.5 8.5 0 0 1 52 17V23Z" />
        <rect x="32" y="22" width="23" height="4" rx="2" />
        <circle cx="43.5" cy="29" r="2.6" />
        <path d="M28 11Q25.5 16 28 21M59 11Q61.5 16 59 21" fill="none" stroke={BELL} strokeWidth="2.2" strokeLinecap="round" />
      </g>
      <text x="54" y="62" fill={BERRY} textLength="158" lengthAdjust="spacingAndGlyphs" style={FONT}>
        llena
      </text>
    </svg>
  );
}
