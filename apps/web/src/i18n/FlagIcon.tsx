import type { ReactNode } from 'react'
import type { Language } from './index.ts'
import styles from './LanguageSwitch.module.css'

// The colours of a flag are those of its country, not of the theme.
const FLAGS: Record<Language, ReactNode> = {
  en: (
    <>
      <path fill="#012169" d="M0 0h20v15H0z" />
      <path stroke="#FFFFFF" strokeWidth="3" d="M0 0l20 15M20 0L0 15" />
      {/* The red diagonals lie to one side of the white ones, and turn round the centre. */}
      <path stroke="#C8102E" d="M-1.1-.2l10.8 8.1M21.1 15.2l-10.8-8.1M-.5 16l10.8-8.1M20.5-1L9.7 7.1" />
      <path stroke="#FFFFFF" strokeWidth="5" d="M10 0v15M0 7.5h20" />
      <path stroke="#C8102E" strokeWidth="3" d="M10 0v15M0 7.5h20" />
    </>
  ),
  fr: (
    <>
      <path fill="#FFFFFF" d="M0 0h20v15H0z" />
      <path fill="#000091" d="M0 0h6.67v15H0z" />
      <path fill="#E1000F" d="M13.33 0H20v15h-6.67z" />
    </>
  ),
  de: (
    <>
      <path fill="#000000" d="M0 0h20v5H0z" />
      <path fill="#DD0000" d="M0 5h20v5H0z" />
      <path fill="#FFCC00" d="M0 10h20v5H0z" />
    </>
  ),
  it: (
    <>
      <path fill="#F4F5F0" d="M0 0h20v15H0z" />
      <path fill="#008C45" d="M0 0h6.67v15H0z" />
      <path fill="#CD212A" d="M13.33 0H20v15h-6.67z" />
    </>
  ),
}

/**
 * The flag that stands for a language: the United Kingdom, France, Germany or Italy. It is only a picture, hidden from
 * screen readers, and never stands alone: put the name of the language beside it. The flags are drawn because the
 * emoji of a flag shows as two letters on Windows.
 */
export function FlagIcon({ language }: { language: Language }) {
  return (
    <svg
      className={styles.flag}
      width="20"
      height="15"
      viewBox="0 0 20 15"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {FLAGS[language]}
      {/* A hairline, so that the white parts keep their edge on a white ground. */}
      <rect x=".5" y=".5" width="19" height="14" rx="1.5" stroke="currentColor" strokeOpacity=".2" />
    </svg>
  )
}
