import { type ReactNode, useId } from 'react'
import { BARK, DARK_HONEY, HONEY, PAPER } from './colours.ts'
import styles from './PrintedBear.module.css'
import { EYES, ellipse, HEAD, MOUTH, MUZZLE } from './shapes.ts'

type PrintedBearProps = {
  /** The ground: honey with the bark bear, or bark with the honey bear. */
  tone: 'honey' | 'bark'
  /** Plays the print: the bear comes out of the slot like a receipt, once. Without it, the bear is already out. */
  printing?: boolean
  /** Called when the bear is all the way out. */
  onPrinted?: (() => void) | undefined
  /** What lands beside the bear, such as a stamp. It never covers the torn edge. */
  children?: ReactNode
}

const ear = (x: number, side: 1 | -1) => ellipse(x, 29, 17.5, 17.5) + ellipse(x - side * 4.5, 25, 6.5, 6.5)

/**
 * The bear below the slot of a till, on a ground that fills the place it is given. It is the picture of the screens
 * that open the app. The ground belongs to the picture, as in the four scenes.
 */
export function PrintedBear({ tone, printing = false, onPrinted, children }: PrintedBearProps) {
  const clip = useId()
  const onHoney = tone === 'honey'
  const colour = onHoney ? BARK : HONEY
  return (
    <div className={styles.ground} data-tone={tone}>
      <div className={styles.frame}>
        <svg className={styles.picture} viewBox="0 0 290 232" aria-hidden="true" focusable="false">
          <clipPath id={clip}>
            {/* Paper shows from the middle of the slot down. */}
            <rect x="0" y="8" width="290" height="224" />
          </clipPath>
          <g clipPath={`url(#${clip})`}>
            <g
              className={printing ? styles.printing : undefined}
              data-printing={printing || undefined}
              onAnimationEnd={onPrinted}
            >
              <svg data-bear aria-hidden="true" x="30" y="8" width="230" height="221.8" viewBox="4 6 112 108">
                {onHoney && (
                  <>
                    <rect x="30" y="46" width="60" height="46" fill={PAPER} />
                    <circle cx="22.5" cy="25" r="7" fill={DARK_HONEY} />
                    <circle cx="97.5" cy="25" r="7" fill={DARK_HONEY} />
                  </>
                )}
                {/* On bark the eyes, the muzzle and the ears let the ground show through. */}
                <path fill={colour} fillRule="evenodd" d={ear(27, 1)} />
                <path fill={colour} fillRule="evenodd" d={ear(93, -1)} />
                <path fill={colour} fillRule="evenodd" d={HEAD + EYES + MUZZLE} />
                <ellipse cx="60" cy="69" rx="8.5" ry="5.8" fill={colour} />
                <path
                  d={MOUTH}
                  fill="none"
                  stroke={colour}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </g>
          </g>
          {/* The slot is drawn last: the paper comes out from under its lip. */}
          <rect x="0" y="0" width="290" height="16" rx="8" fill={onHoney ? BARK : PAPER} />
        </svg>
        {children}
      </div>
    </div>
  )
}
