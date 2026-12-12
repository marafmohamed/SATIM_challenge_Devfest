import * as React from "react";

/**
 * Main SATIM AI Agent mark built from `assets/bot-svg.svg`.
 * Renders the robot chassis in `currentColor` and accents the chat bubble in
 * SATIM brand crimson (`var(--brand-primary)`) by default.
 */
export function SatimBotLogo({
  accentColor = "var(--brand-primary)",
  strokeWidth = 34,
  ...props
}: React.SVGProps<SVGSVGElement> & {
  accentColor?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
      {...props}
    >
      {/* Robot chassis, antenna & eyes */}
      <g
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="45" cy="136" r="30" />
        <line x1="45" y1="166" x2="45" y2="286" />
        <path d="M 78 286 H 45 A 30 30 0 0 0 15 316 V 376 A 30 30 0 0 0 45 406 H 78" />
        <path d="M 434 286 H 467 A 30 30 0 0 1 497 316 V 376 A 30 30 0 0 1 467 406 H 434" />
        <path d="M 211 196 H 181 A 105 105 0 0 0 76 301 V 392 A 105 105 0 0 0 181 497 H 331 A 105 105 0 0 0 436 392 V 301 A 105 105 0 0 0 404.5 226" />
        <line x1="181" y1="316" x2="181" y2="346" />
        <line x1="331" y1="316" x2="331" y2="346" />
        <line x1="226" y1="406" x2="286" y2="406" />
      </g>

      {/* Top-right chat speech bubble in SATIM brand crimson */}
      <g
        stroke={accentColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M 211 60 A 45 45 0 0 1 256 15 H 452 A 45 45 0 0 1 497 60 V 181 A 45 45 0 0 1 452 226 H 271 L 211 256 Z" />
        <line x1="271" y1="91" x2="437" y2="91" />
        <line x1="271" y1="151" x2="437" y2="151" />
      </g>
    </svg>
  );
}

/**
 * Compact geometric bot icon used inside chat messages and inline AI actions.
 * Matched to Heroicons 20px solid optical weight and proportions.
 */
export function AiBotIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      {...props}
    >
      {/* Top antenna stem & node */}
      <path d="M10 2a1.25 1.25 0 0 1 1.25 1.25c0 .44-.23.83-.57 1.05v1.2h-1.36V4.3a1.25 1.25 0 0 1-.57-1.05A1.25 1.25 0 0 1 10 2Z" />
      {/* Left & right subtle side receivers */}
      <rect x="1.5" y="9" width="1.75" height="4" rx="0.875" />
      <rect x="16.75" y="9" width="1.75" height="4" rx="0.875" />
      {/* Main rounded bot chassis with eye cutouts & subtle visor mouth */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M6.25 5.5A2.75 2.75 0 0 0 3.5 8.25v5.5a2.75 2.75 0 0 0 2.75 2.75h7.5a2.75 2.75 0 0 0 2.75-2.75v-5.5a2.75 2.75 0 0 0-2.75-2.75h-7.5ZM7.75 11.25a1.15 1.15 0 1 0 0-2.3 1.15 1.15 0 0 0 0 2.3Zm5.65-1.15a1.15 1.15 0 1 1-2.3 0 1.15 1.15 0 0 1 2.3 0ZM8 13.4a.65.65 0 0 1 .65-.65h2.7a.65.65 0 0 1 0 1.3h-2.7a.65.65 0 0 1-.65-.65Z"
      />
    </svg>
  );
}
