import React from 'react';

interface KnowlixLogoProps {
  className?: string;
  size?: number;
}

export const KnowlixLogo: React.FC<KnowlixLogoProps> = ({ className = '', size = 30 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <defs>
      <linearGradient id="knowlixPrismBg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
        <stop stopColor="#536DFE" />
        <stop offset="0.55" stopColor="#8A76F8" />
        <stop offset="1" stopColor="#85DDD5" />
      </linearGradient>
      <linearGradient id="knowlixFacet" x1="20" y1="14" x2="50" y2="50" gradientUnits="userSpaceOnUse">
        <stop stopColor="#FFFFFF" />
        <stop offset="1" stopColor="#D9CCF5" />
      </linearGradient>
    </defs>
    <rect width="64" height="64" rx="18" fill="url(#knowlixPrismBg)" />
    <rect x="2" y="2" width="60" height="60" rx="16" stroke="white" strokeOpacity="0.45" strokeWidth="2" />
    {/* Original abstract geometric Knowlix prism mark */}
    <rect x="17" y="16" width="8" height="32" rx="4" fill="#FFFFFF" />
    <path d="M27 32L42 17C43.5 15.5 46 16.6 46 18.7V21.5L34.5 32L46 42.5V45.3C46 47.4 43.5 48.5 42 47L27 32Z" fill="url(#knowlixFacet)" />
    <circle cx="44" cy="32" r="4.5" fill="#85DDD5" />
  </svg>
);
