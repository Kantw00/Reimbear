import { Bear } from './Bear.tsx'
import { BARK, BILBERRY, COMB, DARK_HONEY } from './colours.ts'
import { Scene, type SceneProps } from './Scene.tsx'

/** A sleeping bear above an empty tray, on comb: a list has nothing in it yet. */
export function EmptyBear(props: SceneProps) {
  return (
    <Scene ground={COMB} {...props}>
      <Bear mood="sleeping" x={85} y={22} scale={1.25} />
      <text x="232" y="62" fontSize="30" fontWeight="700" fill={BILBERRY}>
        z
      </text>
      <text x="252" y="40" fontSize="42" fontWeight="700" fill={BILBERRY}>
        z
      </text>
      <path d="M70 188h180l-14 34H84z" fill={DARK_HONEY} />
      <rect x="62" y="180" width="196" height="12" rx="6" fill={BARK} />
    </Scene>
  )
}
