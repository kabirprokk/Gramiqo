import React from "react";

export function BrandMark({ size = 28, className = "" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="gq-web-bg" x1="16" y1="8" x2="112" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#1C1B19" />
          <stop offset="1" stopColor="#0D0D0C" />
        </linearGradient>
      </defs>
      <rect width="128" height="128" rx="30" fill="url(#gq-web-bg)" />
      <rect
        x="1.5"
        y="1.5"
        width="125"
        height="125"
        rx="28.5"
        stroke="#FFFFFF"
        strokeOpacity="0.12"
        strokeWidth="3"
      />
      <path
        d="M84 36.5C78.2 31.8 70.9 29 63 29C44.2 29 29 44.2 29 63C29 81.8 44.2 97 63 97C81.8 97 97 81.8 97 63V61H65"
        stroke="#F7F6F2"
        strokeWidth="13"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="94" cy="36" r="10.5" fill="#FF4D1C" />
    </svg>
  );
}
