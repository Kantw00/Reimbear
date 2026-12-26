import { Bear } from './Bear.tsx'
import { BARK, HONEY, PAPER } from './colours.ts'
import { Scene, type SceneProps } from './Scene.tsx'

/** The honey bear above an unplugged cable, on bark: there is no network. */
export function OfflineBear(props: SceneProps) {
  return (
    <Scene ground={BARK} {...props}>
      <Bear mood="awake" x={86} y={20} scale={1.25} colour={HONEY} face={BARK} ear={BARK} />
      <path d="M0 208H92" stroke={PAPER} strokeWidth="7" />
      <rect x="90" y="192" width="34" height="32" rx="7" fill={PAPER} />
      <path d="M124 201h12M124 215h12" stroke={PAPER} strokeWidth="6" strokeLinecap="round" />
      <path d="M228 208H320" stroke={PAPER} strokeWidth="7" />
      <rect x="192" y="190" width="38" height="36" rx="7" fill={PAPER} />
      <path d="M200 201h10M200 215h10" stroke={BARK} strokeWidth="6" strokeLinecap="round" />
    </Scene>
  )
}
