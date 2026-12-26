import { reimbearTheme } from '@reimbear/theme'
import { encode } from 'uqr'
import styles from './QrCode.module.css'

/** The empty modules that a scanner needs around a code. */
const QUIET_ZONE = 4

type QrCodeProps = {
  /** What a scanner reads. */
  value: string
  /** What the code is for, for a person who does not see it. */
  label: string
}

/** A QR code. It is dark on light in both modes and in every theme, because that is what scanners expect. */
export function QrCode({ value, label }: QrCodeProps) {
  const { text, background } = reimbearTheme.colors.light
  const { data } = encode(value, { border: 0 })
  const size = data.length + 2 * QUIET_ZONE
  const dark = data
    .flatMap((row, y) => row.map((isDark, x) => (isDark ? `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z` : '')))
    .join('')
  return (
    <svg
      role="img"
      aria-label={label}
      className={styles.code}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill={background} />
      <path d={dark} fill={text} />
    </svg>
  )
}
