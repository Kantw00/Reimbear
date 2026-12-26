import reimbearIcon from '../../../../brand/logo/favicon.svg'
import { useTheme } from './ThemeProvider.tsx'

/** The icon of the browser tab: that of the company, or else that of Reimbear. React puts it in the head. */
export function TabIcon() {
  const { images } = useTheme()
  // The icon of Reimbear is a brand file. Named here, it is bundled like any other asset.
  if (images.icon === null) return <link key="reimbear" rel="icon" type="image/svg+xml" href={reimbearIcon} />
  return <link key="company" rel="icon" type="image/png" href={images.icon} />
}
