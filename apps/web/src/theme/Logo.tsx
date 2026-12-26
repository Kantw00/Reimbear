import { reimbearTheme } from '@reimbear/theme'
import { useLayoutEffect, useState } from 'react'
import { classNames } from '../components/classNames.ts'
import styles from './Logo.module.css'
import { useTheme } from './ThemeProvider.tsx'

/**
 * The address of an SVG picture that is held as markup. The picture is shown through an `<img>`, which runs nothing
 * that the markup may contain.
 */
function useSvgAddress(svg: string): string | undefined {
  const [address, setAddress] = useState<string>()
  // Before the paint, so that the picture is there with the rest of the screen.
  useLayoutEffect(() => {
    const created = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    setAddress(created)
    return () => URL.revokeObjectURL(created)
  }, [svg])
  return address
}

type LogoProps = {
  /** What a screen reader says. Leave it empty where a link or a heading around the logo already names it. */
  alt?: string
  className?: string | undefined
}

/**
 * The logo of the company or that of Reimbear, in the version for the mode on screen. Give it a height of at least
 * 34 px in the style sheet, and keep a quarter of the bear's width free around it.
 */
export function Logo(props: LogoProps) {
  const { theme, images, mode } = useTheme()
  return <LogoOf {...props} name={theme.name} address={images.logo?.[mode] ?? null} mode={mode} />
}

type LogoOfProps = LogoProps & {
  name: string
  /** The logo of the company, or null when it has none: then its name stands in the place of a logo. */
  address: string | null
  mode: 'light' | 'dark'
}

/** The logo of any look on any ground, for a preview. */
export function LogoOf({ name, address, mode, alt = name, className }: LogoOfProps) {
  const own = useSvgAddress(reimbearTheme.logo[mode])
  if (address === null && name !== reimbearTheme.name) {
    // Where something else already names the logo, the name would be read twice.
    return (
      <span className={classNames(styles.name, className)} aria-hidden={alt === '' || undefined}>
        {name}
      </span>
    )
  }
  const source = address ?? own
  return source && <img className={classNames(styles.logo, className)} src={source} alt={alt} />
}
