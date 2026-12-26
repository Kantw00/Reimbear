import { Icon, type IconProps } from '../../../icons/Icon.tsx'

/** A speech bubble, on the grid and with the line of the icon set. */
export function CommentIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 5h16v11h-9l-4 4v-4H4zM8 9h8M8 12h5" />
    </Icon>
  )
}
