import { BARK, HONEY, PAPER } from './colours.ts'
import { EYES, HEAD, MOUTH, MUZZLE } from './shapes.ts'

const MOUTHS = {
  sleeping: MOUTH,
  awake: MOUTH,
  happy: 'M60 73V77M49 77Q60 91 71 77',
  worried: 'M60 73V78M51 84Q60 77 69 84',
}

type BearProps = {
  mood: keyof typeof MOUTHS
  /** Where the bear stands in the scene, and how much larger than the logo's grid it is drawn. */
  x: number
  y: number
  scale: number
  /** The bear, its face and the inside of its ears. On a dark ground the bear is honey: never bark. */
  colour?: string
  face?: string
  ear?: string
}

/** The bear of the logo with a mood, for a scene. The torn lower edge is part of the head and is never cut. */
export function Bear({ mood, x, y, scale, colour = BARK, face = PAPER, ear = HONEY }: BearProps) {
  const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  // Closed eyes are drawn on the face, so the head keeps no holes for them.
  const eyes = mood === 'sleeping' || mood === 'happy' ? '' : EYES
  return (
    <g data-bear transform={`translate(${x} ${y}) scale(${scale})`}>
      <rect x="30" y="46" width="60" height="46" fill={face} />
      <circle cx="27" cy="29" r="17.5" fill={colour} />
      <circle cx="93" cy="29" r="17.5" fill={colour} />
      <circle cx="22.5" cy="25" r="7" fill={ear} />
      <circle cx="97.5" cy="25" r="7" fill={ear} />
      <path fill={colour} fillRule="evenodd" d={HEAD + eyes + MUZZLE} />
      <ellipse cx="60" cy="69" rx="8.5" ry="5.8" fill={colour} />
      {mood === 'sleeping' && (
        <path {...line} stroke={face} strokeWidth="3.4" d="M32 56Q39 62 46 56M74 56Q81 62 88 56" />
      )}
      {mood === 'happy' && <path {...line} stroke={face} strokeWidth="4" d="M32 60Q39 51 46 60M74 60Q81 51 88 60" />}
      {mood === 'worried' && <path {...line} stroke={face} strokeWidth="3.4" d="M31 47L43 42M89 47L77 42" />}
      <path {...line} stroke={colour} strokeWidth="3.2" d={MOUTHS[mood]} />
    </g>
  )
}
