import { Bear } from './Bear.tsx'
import { BARK, BILBERRY, HONEY, PAPER } from './colours.ts'
import { Scene, type SceneProps } from './Scene.tsx'

/** A happy bear with a check mark, on honey: something the person was waiting for went well. */
export function ApprovedBear(props: SceneProps) {
  return (
    <Scene ground={HONEY} {...props}>
      <Bear mood="happy" x={62} y={34} scale={1.35} />
      <circle cx="258" cy="150" r="38" fill={BILBERRY} />
      <path
        d="M241 151l12 12 22-25"
        fill="none"
        stroke={PAPER}
        strokeWidth="8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="40" cy="60" r="7" fill={BILBERRY} />
      <circle cx="262" cy="52" r="8" fill={BARK} />
      <rect x="26" y="120" width="13" height="13" rx="3" fill={PAPER} transform="rotate(20 32 126)" />
      <rect x="292" y="88" width="12" height="12" rx="3" fill={PAPER} transform="rotate(-18 298 94)" />
    </Scene>
  )
}
