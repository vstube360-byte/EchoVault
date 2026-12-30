import React, { useState } from 'react';
import { Disc3 } from 'lucide-react';

interface ArtworkTileProps {
  src?: string;
  alt: string;
  title?: string;
  dominantColor?: string;
  className?: string;
  iconSize?: 'sm' | 'md' | 'lg';
}

export const ArtworkTile: React.FC<ArtworkTileProps> = ({
  src,
  alt,
  title,
  dominantColor = '#C88743',
  className = '',
  iconSize = 'md',
}) => {
  const [failed, setFailed] = useState(false);

  const iconClasses =
    iconSize === 'sm' ? 'h-4 w-4' : iconSize === 'lg' ? 'h-12 w-12' : 'h-7 w-7';

  if (src && !failed) {
    return (
      <div className={`relative overflow-hidden bg-[#171A22] ${className}`}>
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative flex flex-col items-center justify-center overflow-hidden ${className}`}
      style={{
        background: `radial-gradient(circle at 30% 25%, ${dominantColor}55 0%, #151821 72%, #0D0F14 100%)`,
      }}
      aria-label={alt}
    >
      <Disc3 className={`${iconClasses} text-[#F2EFEA]/65`} />
      {iconSize === 'lg' && title && (
        <span className="mt-2 max-w-[80%] truncate text-xs font-medium text-[#F2EFEA]/70">
          {title}
        </span>
      )}
    </div>
  );
};
