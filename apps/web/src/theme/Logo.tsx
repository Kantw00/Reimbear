import { useLayoutEffect, useState } from 'react'
import { useTheme } from './ThemeProvider.tsx'

/**
 * The address of an SVG picture that is held as markup. The picture is shown through an `<img>`, which runs nothing
 * that the markup may contain: a company can replace the logo of its theme with its own.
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
 * The logo of the theme with its name, in the version for the mode on screen. Give it a height of at least 34 px in
 * the style sheet, and keep a quarter of the bear's width free around it.
 */
export function Logo({ alt, className }: LogoProps) {
  const { theme, mode } = useTheme()
  const address = useSvgAddress(theme.logo[mode])
  if (address === undefined) return null
  return <img className={className} src={address} alt={alt ?? theme.name} />
}
