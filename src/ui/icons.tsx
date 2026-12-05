import type { ReactNode } from 'react'

// Outline icons that fill in when set. Colours come from CSS (see rating.css), never from here.

interface IconProps {
  size: number
  filled: boolean
  className: string
}

function Svg({ size, filled, className, strokeWidth, children }: IconProps & { strokeWidth: number; children: ReactNode }) {
  return (
    <svg
      className={className}
      data-filled={filled ? 'true' : undefined}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      strokeWidth={strokeWidth}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function HeartIcon({ size, filled }: { size: number; filled: boolean }) {
  return (
    <Svg size={size} filled={filled} className="kd-icon-heart" strokeWidth={2}>
      <path d="M12 20.5C5.5 15.5 3 12.3 3 8.8 3 6.1 5.1 4 7.7 4c1.7 0 3.3.9 4.3 2.4C13 4.9 14.6 4 16.3 4 18.9 4 21 6.1 21 8.8c0 3.5-2.5 6.7-9 11.7z" />
    </Svg>
  )
}

export function StarIcon({ size, filled }: { size: number; filled: boolean }) {
  return (
    <Svg size={size} filled={filled} className="kd-icon-rating" strokeWidth={1.8}>
      <path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 17.1 6.6 20l1.1-6.1L3.2 9.6l6.1-.8z" />
    </Svg>
  )
}

export function ThumbIcon({ size, filled }: { size: number; filled: boolean }) {
  return (
    <Svg size={size} filled={filled} className="kd-icon-rating" strokeWidth={1.6}>
      <path d="M4 11h3v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z" />
      <path d="M7 11a4 4 0 0 0 4-4V6a2 2 0 0 1 4 0v5h3a2 2 0 0 1 2 2l-1 5a2 3 0 0 1-2 2h-7a3 3 0 0 1-3-3z" />
    </Svg>
  )
}
