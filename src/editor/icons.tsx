import type { ReactNode } from 'react'

// Line icons of the rich-text toolbar. Stroke colour comes from CSS (currentColor).

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {children}
    </svg>
  )
}

export const ICONS = {
  bulletList: (
    <Icon>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <circle cx="4.5" cy="6" r="1" />
      <circle cx="4.5" cy="12" r="1" />
      <circle cx="4.5" cy="18" r="1" />
    </Icon>
  ),
  orderedList: (
    <Icon>
      <path d="M10 6h10M10 12h10M10 18h10M4 4.5l1.5-1v5M3.5 13.5c0-1 .8-1.5 1.5-1.5s1.5.5 1.5 1.3c0 1.2-3 2.2-3 3.7h3" />
    </Icon>
  ),
  taskList: (
    <Icon>
      <rect x="3" y="4" width="6" height="6" rx="1" />
      <path d="M4.5 7l1.2 1.2L8 5.6M3 15h6v6H3zM12 7h9M12 18h9" />
    </Icon>
  ),
  blockquote: (
    <Icon>
      <path d="M5 7h5v5c0 3-1.5 4.5-4 5M14 7h5v5c0 3-1.5 4.5-4 5" />
    </Icon>
  ),
  horizontalRule: (
    <Icon>
      <path d="M3 12h18M6 7h12M6 17h12" strokeOpacity="0.45" />
      <path d="M3 12h18" />
    </Icon>
  ),
  link: (
    <Icon>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </Icon>
  ),
  color: (
    <Icon>
      <path d="M6 17L12 4l6 13M8.3 12h7.4" />
      <path d="M4 21h16" strokeWidth="3" />
    </Icon>
  ),
  highlight: (
    <Icon>
      <path d="M14.5 4.5l5 5-8 8H6.5v-5zM4 21h16" />
    </Icon>
  ),
  emoji: (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5c1.8 2 5.2 2 7 0M9 9.5h.01M15 9.5h.01" />
    </Icon>
  ),
  undo: (
    <Icon>
      <path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </Icon>
  ),
  redo: (
    <Icon>
      <path d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </Icon>
  ),
} as const
