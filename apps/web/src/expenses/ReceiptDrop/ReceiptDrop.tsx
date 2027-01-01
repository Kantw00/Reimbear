import { type ChangeEvent, type DragEvent, useId, useRef, useState } from 'react'
import { useErrorText } from '../../api/errors.ts'
import { mediaTypeOf } from '../../api/upload.ts'
import { classNames } from '../../components/classNames.ts'
import { Alert, Button } from '../../components/index.ts'
import { useMedia } from '../../components/useMedia.ts'
import { useTranslation } from '../../i18n/index.ts'
import { PhotoIcon } from '../../icons/index.ts'
import styles from './ReceiptDrop.module.css'

/** Named one by one: a phone that is asked for any image sends HEIC, and converts it when HEIC is not in the list. */
const IMAGES = ['image/jpeg', 'image/png', 'image/webp']
const ACCEPTED = [...IMAGES, 'application/pdf']
const MAX_SIZE = 20 * 1024 * 1024

/** The code with which the server would refuse a file, or null. The server decides: this only spares the wait. */
function refusalOf(file: File): string | null {
  const type = mediaTypeOf(file)
  if (type === 'image/heic' || type === 'image/heif') return 'HEIC_NOT_SUPPORTED'
  if (!ACCEPTED.includes(type)) return 'UNSUPPORTED_MEDIA_TYPE'
  if (file.size === 0) return 'FILE_EMPTY'
  return file.size > MAX_SIZE ? 'BODY_TOO_LARGE' : null
}

type ReceiptDropProps = {
  /** Called with the files that can be a receipt. `uploadReceipt` sends each. */
  onFiles: (files: File[]) => void
  /** Takes several receipts at once. */
  multiple?: boolean
  className?: string | undefined
}

/**
 * The place to drop, choose or photograph a receipt. A file that cannot be one is refused here, with what to do. Where
 * the first pointer is a finger, as on a phone, the camera comes first, and nothing is said of dropping a file.
 */
export function ReceiptDrop({ onFiles, multiple = false, className }: ReceiptDropProps) {
  const { t } = useTranslation()
  const errorText = useErrorText('receipt')
  const id = useId()
  const isTouched = useMedia('(pointer: coarse)')
  const file = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const [isOver, setOver] = useState(false)
  const [refused, setRefused] = useState<{ name: string; code: string }[]>([])
  const [isTooMany, setTooMany] = useState(false)

  function take(files: File[]) {
    if (files.length === 0) return
    const tooMany = !multiple && files.length > 1
    setTooMany(tooMany)
    const checked = tooMany ? [] : files.map((one) => ({ one, code: refusalOf(one) }))
    setRefused(checked.flatMap(({ one, code }) => (code === null ? [] : [{ name: one.name, code }])))
    const good = checked.filter(({ code }) => code === null).map(({ one }) => one)
    if (good.length > 0) onFiles(good)
  }

  function choose({ target }: ChangeEvent<HTMLInputElement>) {
    const files = [...(target.files ?? [])]
    // Choosing the same file again would otherwise change nothing, and the browser would not say so.
    target.value = ''
    take(files)
  }

  function drop(event: DragEvent) {
    event.preventDefault()
    setOver(false)
    take([...event.dataTransfer.files])
  }

  const choosing = (
    <Button key="choose" variant={isTouched ? 'secondary' : 'primary'} onClick={() => file.current?.click()}>
      {t('expenses.parts.drop.choose')}
    </Button>
  )
  const photographing = (
    <Button
      key="photograph"
      variant={isTouched ? 'primary' : 'secondary'}
      icon={<PhotoIcon />}
      onClick={() => camera.current?.click()}
    >
      {t('expenses.parts.drop.photograph')}
    </Button>
  )
  const title = isTouched
    ? t(multiple ? 'expenses.parts.drop.addSeveral' : 'expenses.parts.drop.addOne')
    : t(multiple ? 'expenses.parts.drop.several' : 'expenses.parts.drop.one')

  return (
    <section
      aria-labelledby={id}
      className={classNames(styles.zone, className)}
      data-over={isOver || undefined}
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={drop}
    >
      <h2 id={id}>{title}</h2>
      <p>{t('expenses.parts.drop.help')}</p>
      <div className={styles.actions}>{isTouched ? [photographing, choosing] : [choosing, photographing]}</div>
      <input ref={file} type="file" accept={ACCEPTED.join(',')} multiple={multiple} hidden onChange={choose} />
      <input ref={camera} type="file" accept={IMAGES.join(',')} capture="environment" hidden onChange={choose} />
      {(isTooMany || refused.length > 0) && (
        <Alert kind="danger" className={styles.refused}>
          {isTooMany && <p>{t('expenses.parts.drop.oneAtATime')}</p>}
          {refused.map(({ name, code }) => (
            <p key={`${name} ${code}`}>
              <strong>{name}</strong>: {errorText(code)}
            </p>
          ))}
        </Alert>
      )}
    </section>
  )
}
