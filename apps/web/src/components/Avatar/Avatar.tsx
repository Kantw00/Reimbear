import { classNames } from '../classNames.ts'
import styles from './Avatar.module.css'

/** The first letter of the first and of the last name, in capitals. A single name gives one letter. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? [words[0], words.at(-1)] : words
  // The first letter of a word is its first code point, which is not always its first UTF-16 unit.
  return letters.map((word) => [...(word ?? '')][0]?.toLocaleUpperCase() ?? '').join('')
}

type AvatarProps = {
  /** The whole name of the person. */
  name: string
  size?: 'small' | 'medium' | 'large'
  /** For an avatar beside the name it stands for: it is then only a picture. */
  decorative?: boolean
  className?: string | undefined
}

/**
 * A person, shown by their initials in a circle. The initials are a picture of the person, not a text of the page:
 * the style sheet draws them. A button that holds an avatar is then named by its words alone, and what it shows
 * agrees with its name.
 */
export function Avatar({ name, size = 'medium', decorative = false, className }: AvatarProps) {
  return (
    <span
      className={classNames(styles.avatar, styles[size], className)}
      data-initials={initials(name)}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}
    />
  )
}
