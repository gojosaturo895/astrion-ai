"use client";

import { useId } from "react";

interface AstrionLogoProps {
  size?: number;
  variant?: "badge" | "mark";
  className?: string;
}

/**
 * Custom geometric "A" + orbital ring brand mark for ASTRION AI.
 */
export function AstrionLogo({
  size = 28,
  variant = "badge",
  className = "",
}: AstrionLogoProps) {
  const uid = useId().replace(/:/g, "");
  const aGradId = `astrion-a-${uid}`;
  const orbitGradId = `astrion-orbit-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ display: "block", flexShrink: 0 }}
    >
      <defs>
        <linearGradient
          id={aGradId}
          x1="14"
          y1="10"
          x2="50"
          y2="52"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#e0d7ff" />
          <stop offset="50%" stopColor="#8775ff" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient
          id={orbitGradId}
          x1="8"
          y1="40"
          x2="56"
          y2="24"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#a78bfa" />
          <stop offset="100%" stopColor="#f472b6" stopOpacity="0.9" />
        </linearGradient>
      </defs>

      {variant === "badge" && (
        <>
          <rect width="64" height="64" rx="16" fill="#0d1220" />
          <rect
            x="1.5"
            y="1.5"
            width="61"
            height="61"
            rx="14.5"
            stroke="#263047"
            strokeWidth="3"
          />
        </>
      )}

      <path
        d="M32 11L49.5 50.5H41.4L32 28.4L22.6 50.5H14.5L32 11Z"
        fill={`url(#${aGradId})`}
      />
      <path
        d="M11 39.5C19.5 32.5 34.5 29.8 53 33.2"
        stroke={`url(#${orbitGradId})`}
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <circle cx="48.5" cy="19.5" r="3.2" fill="#38bdf8" />
    </svg>
  );
}
