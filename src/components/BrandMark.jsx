import React from 'react';

export function MeridianLogo({ size = 24 }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#0F172A" />
      <path d="M16 1H23C27.4183 1 31 4.58172 31 9V23C31 27.4183 27.4183 31 23 31H16V1Z" fill="#1D4ED8" />
      <line x1="16" y1="5" x2="16" y2="27" stroke="rgba(255,255,255,0.28)" strokeWidth="1" />
      <line x1="8.5" y1="21.5" x2="23.5" y2="10.5" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="16" cy="16" r="2.8" fill="#FFFFFF" />
    </svg>
  );
}

export default function BrandMark({ size = 24, sub = null, markClassName = '', light = false }) {
  return (
    <span className="brand-lockup">
      <MeridianLogo size={size} />
      <span
        className={`brand-mark ${markClassName}`.trim()}
        style={light ? { color: '#FFFFFF' } : undefined}
      >
        Meridian
      </span>
      {sub && (
        <span className="brand-sub" style={light ? { color: '#94A3B8' } : undefined}>
          {sub}
        </span>
      )}
    </span>
  );
}
