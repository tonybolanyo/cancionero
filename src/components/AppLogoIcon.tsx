import React from 'react';

interface AppLogoIconProps {
  className?: string;
}

/**
 * Compact monochrome brand mark matching public/icon.svg:
 * a precision 12-tooth gear wheel framing a classic 3+3 slotted guitar headstock.
 * Uses currentColor + evenodd cutouts so it stays crisp on both light and dark surfaces.
 */
export const AppLogoIcon: React.FC<AppLogoIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Outer 12-tooth precision gear wheel with carved inner chamber */}
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      fill="currentColor"
      d="M17.49 3.99 L18.51 1.72 A14.5 14.5 0 0 1 20.97 2.38 L20.71 4.85 A12.1 12.1 0 0 1 23.30 6.35 L25.31 4.89 A14.5 14.5 0 0 1 27.11 6.69 L25.65 8.70 A12.1 12.1 0 0 1 27.15 11.29 L29.62 11.03 A14.5 14.5 0 0 1 30.28 13.49 L28.01 14.51 A12.1 12.1 0 0 1 28.01 17.49 L30.28 18.51 A14.5 14.5 0 0 1 29.62 20.97 L27.15 20.71 A12.1 12.1 0 0 1 25.65 23.30 L27.11 25.31 A14.5 14.5 0 0 1 25.31 27.11 L23.30 25.65 A12.1 12.1 0 0 1 20.71 27.15 L20.97 29.62 A14.5 14.5 0 0 1 18.51 30.28 L17.49 28.01 A12.1 12.1 0 0 1 14.51 28.01 L13.49 30.28 A14.5 14.5 0 0 1 11.03 29.62 L11.29 27.15 A12.1 12.1 0 0 1 8.70 25.65 L6.69 27.11 A14.5 14.5 0 0 1 4.89 25.31 L6.35 23.30 A12.1 12.1 0 0 1 4.85 20.71 L2.38 20.97 A14.5 14.5 0 0 1 1.72 18.51 L3.99 17.49 A12.1 12.1 0 0 1 3.99 14.51 L1.72 13.49 A14.5 14.5 0 0 1 2.38 11.03 L4.85 11.29 A12.1 12.1 0 0 1 6.35 8.70 L4.89 6.69 A14.5 14.5 0 0 1 6.69 4.89 L8.70 6.35 A12.1 12.1 0 0 1 11.29 4.85 L11.03 2.38 A14.5 14.5 0 0 1 13.49 1.72 L14.51 3.99 A12.1 12.1 0 0 1 17.49 3.99 Z M6.10 16 A9.9 9.9 0 1 0 25.90 16 A9.9 9.9 0 1 0 6.10 16 Z"
    />

    {/* Left tuning pegs (3x) */}
    <rect x="8.2" y="10.7" width="3.2" height="1.6" rx="0.8" fill="currentColor" />
    <rect x="8.2" y="13.5" width="3.2" height="1.6" rx="0.8" fill="currentColor" />
    <rect x="8.2" y="16.3" width="3.2" height="1.6" rx="0.8" fill="currentColor" />

    {/* Right tuning pegs (3x) */}
    <rect x="20.6" y="10.7" width="3.2" height="1.6" rx="0.8" fill="currentColor" />
    <rect x="20.6" y="13.5" width="3.2" height="1.6" rx="0.8" fill="currentColor" />
    <rect x="20.6" y="16.3" width="3.2" height="1.6" rx="0.8" fill="currentColor" />

    {/* Sculpted 3+3 slotted guitar headstock with dual slot cutouts */}
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      fill="currentColor"
      d="M16 8.3 C15.1 8.3 14.4 7.7 13.1 7.7 C11.9 7.7 11.3 8.4 11.4 9.6 L11.6 17.3 C11.7 18.4 12.4 19.3 13.3 19.9 L13.5 20.1 L18.5 20.1 L18.7 19.9 C19.6 19.3 20.3 18.4 20.4 17.3 L20.6 9.6 C20.7 8.4 20.1 7.7 18.9 7.7 C17.6 7.7 16.9 8.3 16 8.3 Z M13.1 10.6 A0.9 0.9 0 0 1 14.9 10.6 V16.9 A0.9 0.9 0 0 1 13.1 16.9 Z M17.1 10.6 A0.9 0.9 0 0 1 18.9 10.6 V16.9 A0.9 0.9 0 0 1 17.1 16.9 Z"
    />

    {/* Nut bar & neck strings running into gear rim */}
    <rect x="13.1" y="20.5" width="5.8" height="1.15" rx="0.45" fill="currentColor" />
    <rect x="13.4" y="22.1" width="1.1" height="4.4" fill="currentColor" />
    <rect x="15.45" y="22.1" width="1.1" height="4.6" fill="currentColor" />
    <rect x="17.5" y="22.1" width="1.1" height="4.4" fill="currentColor" />
  </svg>
);
