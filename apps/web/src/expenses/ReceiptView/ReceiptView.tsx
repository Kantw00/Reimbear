import { type KeyboardEvent, type ReactNode, useState } from 'react'
import { saveFile } from '../../api/download.ts'
import { codeOf, useErrorText } from '../../api/errors.ts'
import { classNames } from '../../components/classNames.ts'
import { Alert, Button, Spinner, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ExportIcon,
  RotateIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from '../../icons/index.ts'
import styles from './ReceiptView.module.css'
import { originalFile } from './receiptFiles.ts'
import { type PictureSource, usePicture } from './usePicture.ts'

type Size = { width: number; height: number }

/** A receipt as the API gives it. */
type StoredReceipt = {
  id: string
  name: string
  /** `pages` are those that can be shown. A long document has more: `pageCount`. */
  preview: { state: 'pending' | 'ready' | 'failed'; pages: readonly Size[]; pageCount: number | null }
}

type ReceiptViewProps = {
  /** The receipt on the server, once it is there. */
  receipt?: StoredReceipt | null
  /** The file on this device, for whoever has just chosen it. A photo is shown until the server has its pages. */
  file?: File | null
  className?: string | undefined
}

/** What a browser draws as a picture and nothing else. An SVG can hold addresses and scripts. */
const DRAWN = ['image/jpeg', 'image/png', 'image/webp']
const ZOOMS = [1, 1.5, 2, 3, 4]
const START = { page: 1, zoom: 0, turns: 0 }

/**
 * A receipt to read: its pages, closer, turned, and the original to download, all by buttons or by keys. The page never
 * holds the file itself, which comes from outside: only pictures that the server made, or a photo of this device.
 */
export function ReceiptView({ receipt = null, file = null, className }: ReceiptViewProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const [view, setView] = useState(START)
  const [isSaving, setSaving] = useState(false)
  /** The size of a photo of this device, which only the browser knows. */
  const [measured, setMeasured] = useState<Size | null>(null)
  /** A photo that turned out not to be one that this browser can open. */
  const [broken, setBroken] = useState<File | null>(null)

  const id = receipt?.id ?? null
  const [shownId, setShownId] = useState(id)
  if (id !== shownId) {
    setShownId(id)
    // The same photo keeps its place when it becomes a receipt of the server.
    if (shownId !== null) setView(START)
  }

  const isReady = receipt?.preview.state === 'ready'
  const pages = isReady ? receipt.preview.pages : []
  const total = Math.max(pages.length, 1)
  const page = Math.min(view.page, total)
  const zoom = ZOOMS[view.zoom] ?? 1
  const photo = file !== null && file !== broken && DRAWN.includes(file.type) ? file : null
  const source: PictureSource | null = receipt !== null && isReady ? { id: receipt.id, page } : photo
  const picture = usePicture(source)

  const turnTo = (next: number) => setView((now) => ({ ...now, page: Math.min(Math.max(next, 1), total) }))
  const zoomBy = (steps: number) =>
    setView((now) => ({ ...now, zoom: Math.min(Math.max(now.zoom + steps, 0), ZOOMS.length - 1) }))
  const rotate = () => setView((now) => ({ ...now, turns: (now.turns + 1) % 4 }))

  function onKeyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const { key } = event
    if (key === '+' || key === '=') zoomBy(1)
    else if (key === '-') zoomBy(-1)
    else if (key === '0') setView((now) => ({ ...now, zoom: 0 }))
    else if (key === 'r' || key === 'R') rotate()
    // Closer, the arrows move over the page.
    else if (key === 'ArrowLeft' && view.zoom === 0) turnTo(page - 1)
    else if (key === 'ArrowRight' && view.zoom === 0) turnTo(page + 1)
    else return
    event.preventDefault()
  }

  async function download(stored: StoredReceipt) {
    setSaving(true)
    const answer = await originalFile(stored.id)
    // The connection can still break while the file arrives.
    const code = typeof answer === 'string' ? answer : await saveFile(answer, stored.name).then(() => null, codeOf)
    if (code !== null) toast.show({ kind: 'danger', message: errorText(code) })
    setSaving(false)
  }

  const name = receipt?.name ?? file?.name ?? ''
  const label = t('expenses.parts.receipt.name', { name })
  const size = pages[page - 1] ?? measured

  function stage(): ReactNode {
    if (source === null) {
      return (
        <p role="status" className={styles.words}>
          {t(
            receipt?.preview.state === 'failed' ? 'expenses.parts.receipt.failed' : 'expenses.parts.receipt.preparing',
          )}
        </p>
      )
    }
    if (picture.code !== null) {
      return (
        <Alert kind="danger">
          <p>{errorText(picture.code)}</p>
          <Button variant="quiet" onClick={picture.retry}>
            {t('expenses.parts.receipt.retry')}
          </Button>
        </Alert>
      )
    }
    if (picture.url === null) return <Spinner />
    return (
      <Paper size={size} zoom={zoom} turns={view.turns}>
        {(style) => (
          <img
            src={picture.url ?? undefined}
            alt={total > 1 ? t('expenses.parts.receipt.namePage', { name, page, total }) : label}
            style={style}
            draggable={false}
            onLoad={({ currentTarget }) =>
              setMeasured({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })
            }
            onError={() => setBroken(photo)}
          />
        )}
      </Paper>
    )
  }

  return (
    // The keys are those of what holds the focus in here: the receipt, which can hold it, and the buttons.
    // biome-ignore lint/a11y/noStaticElementInteractions: see above
    <div className={classNames(styles.view, className)} onKeyDown={onKeyDown}>
      <section
        aria-label={label}
        aria-description={t('expenses.parts.receipt.keys')}
        // A part of the page that scrolls has to be reached by the keyboard.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
        tabIndex={0}
        className={styles.stage}
      >
        {stage()}
      </section>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for the fields of a form */}
      <div role="group" aria-label={t('expenses.parts.receipt.tools')} className={styles.tools}>
        {source !== null && (
          <>
            {total > 1 && (
              <>
                <Tool
                  label={t('expenses.parts.receipt.previous')}
                  isOff={page === 1}
                  onPress={() => turnTo(page - 1)}
                  icon={<ChevronLeftIcon />}
                />
                <span aria-live="polite">{t('expenses.parts.receipt.page', { page, total })}</span>
                <Tool
                  label={t('expenses.parts.receipt.next')}
                  isOff={page === total}
                  onPress={() => turnTo(page + 1)}
                  icon={<ChevronRightIcon />}
                />
              </>
            )}
            <Tool
              label={t('expenses.parts.receipt.zoomOut')}
              isOff={view.zoom === 0}
              onPress={() => zoomBy(-1)}
              icon={<ZoomOutIcon />}
            />
            <Tool
              label={t('expenses.parts.receipt.zoomIn')}
              isOff={view.zoom === ZOOMS.length - 1}
              onPress={() => zoomBy(1)}
              icon={<ZoomInIcon />}
            />
            <Tool label={t('expenses.parts.receipt.rotate')} onPress={rotate} icon={<RotateIcon />} />
          </>
        )}
        {receipt && (
          <Tool
            label={t('expenses.parts.receipt.download')}
            isOff={isSaving}
            onPress={() => void download(receipt)}
            icon={<ExportIcon />}
          />
        )}
      </div>
      {isReady && receipt.preview.pageCount !== null && receipt.preview.pageCount > pages.length && (
        <p className={styles.note}>
          {t('expenses.parts.receipt.someOf', { shown: pages.length, total: receipt.preview.pageCount })}
        </p>
      )}
    </div>
  )
}

type PaperProps = {
  size: Size | null
  zoom: number
  /** Quarter turns to the right. */
  turns: number
  children: (style: { width: string; transform: string }) => ReactNode
}

/** The place that the picture takes, in the shape in which it is seen: a page on its side is wide, not tall. */
function Paper({ size, zoom, turns, children }: PaperProps) {
  const { width, height } = size ?? { width: 1, height: 1 }
  const isOnSide = turns % 2 === 1
  return (
    <div
      className={styles.paper}
      data-measured={size !== null || undefined}
      style={{ width: `${zoom * 100}%`, aspectRatio: isOnSide ? `${height} / ${width}` : `${width} / ${height}` }}
    >
      {children({
        // Before it is turned, the picture is as wide as its place is high.
        width: `${isOnSide ? (width / height) * 100 : 100}%`,
        transform: `translate(-50%, -50%) rotate(${turns * 90}deg)`,
      })}
    </div>
  )
}

type ToolProps = { label: string; icon: ReactNode; onPress: () => void; isOff?: boolean }

/** A button with a picture. When it can do no more it says so, and keeps the focus. */
function Tool({ label, icon, onPress, isOff = false }: ToolProps) {
  return (
    <button
      type="button"
      className={styles.tool}
      aria-label={label}
      title={label}
      aria-disabled={isOff || undefined}
      onClick={() => {
        if (!isOff) onPress()
      }}
    >
      {icon}
    </button>
  )
}
