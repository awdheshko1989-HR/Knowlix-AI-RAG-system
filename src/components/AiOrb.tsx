import React from 'react';

interface AiOrbProps {
  size?: 'sm' | 'md' | 'lg';
  pulse?: boolean;
  className?: string;
}

export const AiOrb: React.FC<AiOrbProps> = ({ size = 'lg', pulse = false, className = '' }) => {
  const dims =
    size === 'sm' ? 'h-10 w-10' : size === 'md' ? 'h-16 w-16' : 'h-24 w-24';

  return (
    <div
      className={`knowlix-orb-wrap relative flex items-center justify-center shrink-0 ${dims} ${className}`}
      aria-hidden="true"
    >
      {/* Outer soft halo */}
      <div
        className={`absolute -inset-3 rounded-full blur-xl opacity-65 pointer-events-none ${
          pulse ? 'animate-pulse' : ''
        }`}
        style={{
          background:
            'radial-gradient(circle, rgba(83,109,254,0.45) 0%, rgba(133,221,213,0.32) 48%, rgba(242,213,235,0) 72%)',
        }}
      />
      {/* Morphing iridescent glass core */}
      <div className="knowlix-orb-shell relative h-full w-full overflow-hidden border border-white/75">
        <div className="knowlix-orb-swirl absolute -inset-3" />
        {/* Inner liquid silk ribbon highlight */}
        <div
          className="absolute inset-1 rounded-full opacity-75"
          style={{
            background:
              'linear-gradient(145deg, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0.08) 42%, rgba(83,109,254,0.28) 100%)',
          }}
        />
        {/* Gloss specular reflection */}
        <div
          className="absolute top-[14%] left-[20%] h-[22%] w-[36%] rounded-full bg-white/85 blur-[1.5px] -rotate-12"
        />
        <div
          className="absolute bottom-[18%] right-[18%] h-[14%] w-[26%] rounded-full bg-[#85DDD5]/80 blur-[2px] rotate-12"
        />
      </div>
    </div>
  );
};
