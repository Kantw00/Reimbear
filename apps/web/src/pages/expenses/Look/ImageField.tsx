import { type CSSProperties, type ReactNode, useId, useRef } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Spinner } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './ImageField.module.css'
import type { Place } from './usePictures.ts'

const ACCEPTED = 'image/png,image/jpeg,image/webp'

type ImageFieldProps = {
  /** What the image is, as in "Tab icon". */
  title: string
  /** Leaves the title to screen readers, where the words of the button already say which image it is. */
  hideTitle?: boolean
  hint?: string
  place: Place
  /** What stands in the frame while the company has no image. Without it, there is no frame. */
  empty?: ReactNode
  /** The colours of the ground that the image is for. */
  ground?: CSSProperties
  /** The words of the button that chooses an image, without one and with one. */
  add: string
  replace: string
  onChoose: (file: File) => void
  onRemove: () => void
}

/** An image of the look: what is there now, and how to choose another or to take it away. */
export function ImageField({
  title,
  hideTitle = false,
  hint,
  place: { picture, sending, code },
  empty,
  ground,
  add,
  replace,
  onChoose,
  onRemove,
}: ImageFieldProps) {
  const { t } = useTranslation()
  const errorText = useErrorText('image')
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const choose = useRef<HTMLButtonElement>(null)

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would be a frame of its own around the picture
    <div role="group" aria-label={title} aria-describedby={hint && id} className={styles.field}>
      {!hideTitle && (
        <div aria-hidden="true" className={styles.title}>
          {title}
        </div>
      )}
      {hint && (
        <p id={id} className={styles.hint}>
          {hint}
        </p>
      )}
      {(picture || empty) && (
        <div style={ground}>
          <div className={styles.frame}>{picture ? <Shown address={picture.address} title={title} /> : empty}</div>
        </div>
      )}
      <div className={styles.actions}>
        <Button
          ref={choose}
          variant="quiet"
          className={styles.action}
          loading={sending}
          onClick={() => input.current?.click()}
        >
          {picture ? replace : add}
        </Button>
        {picture && !sending && (
          <Button
            variant="quiet"
            className={styles.action}
            onClick={() => {
              onRemove()
              // The button that was pressed is gone.
              choose.current?.focus()
            }}
          >
            {t('configure.look.remove')}
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPTED}
        hidden
        onChange={({ target }) => {
          const file = target.files?.[0]
          // Choosing the same file again would otherwise change nothing, and the browser would not say so.
          target.value = ''
          if (file) onChoose(file)
        }}
      />
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
    </div>
  )
}

function Shown({ address, title }: { address: string | null | undefined; title: string }) {
  const { t } = useTranslation()
  if (address === undefined) return <Spinner />
  if (address === null) return <span>{t('configure.look.notShown')}</span>
  return <img src={address} alt={title} />
}
