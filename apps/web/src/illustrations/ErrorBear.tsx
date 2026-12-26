import { Bear } from './Bear.tsx'
import { BARK, PAPER, SOFT_RED } from './colours.ts'
import { Scene, type SceneProps } from './Scene.tsx'

/** A worried bear beside a receipt torn in two, on soft red: an action failed and the person has to do something. */
export function ErrorBear(props: SceneProps) {
  return (
    <Scene ground={SOFT_RED} {...props}>
      <Bear mood="worried" x={36} y={38} scale={1.3} />
      <path d="M206 84h72v44l-12-9-12 13-12-13-12 13-12-12-12 9z" fill={PAPER} />
      <path d="M206 206h72v-50l-12 9-12-11-12 13-12-13-12 12-12-10z" fill={PAPER} />
      <path d="M220 100h44M220 188h44M220 176h26" stroke={BARK} strokeWidth="5" strokeLinecap="round" />
    </Scene>
  )
}
