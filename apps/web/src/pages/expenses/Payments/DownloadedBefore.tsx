import { Alert } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useDates } from '../Exports/dates.ts'
import type { ReadyPerson } from './NewPayment.tsx'
import type { Payment } from './paymentFiles.ts'

/** A cancelled payment whose file was downloaded, and the people whose money was in it. */
export type EarlierFile = { number: number; downloadedAt: string; names: string[] }

/** The earlier files that hold money of these people, who are still to be paid. */
export function earlierFilesOf(people: readonly ReadyPerson[]): EarlierFile[] {
  const files = new Map<number, EarlierFile>()
  for (const { name, reports } of people) {
    for (const { downloadedBatch } of reports) {
      if (downloadedBatch === null) continue
      const file = files.get(downloadedBatch.number) ?? { ...downloadedBatch, names: [] }
      if (!file.names.includes(name)) file.names.push(name)
      files.set(file.number, file)
    }
  }
  return [...files.values()]
}

/** The earlier files that hold money of a payment that is prepared, among the payments given. */
export function earlierFilesIn({ payments }: Payment, all: readonly Payment[]): EarlierFile[] {
  return all.flatMap(({ state, number, firstDownloadedAt, payments: earlier }) => {
    if (state !== 'cancelled' || firstDownloadedAt === null) return []
    const before = new Set(earlier.flatMap(({ reports }) => reports.map(({ id }) => id)))
    const names = payments
      .filter(({ reports }) => reports.some(({ id }) => before.has(id)))
      .map(({ person }) => person.name)
    return names.length === 0 ? [] : [{ number, downloadedAt: firstDownloadedAt, names }]
  })
}

type DownloadedBeforeProps = {
  file: EarlierFile
  /** Whether the files of the company are lists, whose payments someone enters by hand. */
  isList: boolean
}

/** Warns that the bank may hold a file for the same money. It belongs beside the button that makes or takes a new one. */
export function DownloadedBefore({ file: { number, downloadedAt, names }, isList }: DownloadedBeforeProps) {
  const { t } = useTranslation()
  const dates = useDates()
  return (
    <Alert kind="warning" title={t('accounting.payment.ready.downloaded', { number })}>
      {t(`accounting.payment.ready.${isList ? 'downloadedTextList' : 'downloadedText'}`, {
        date: dates.day(downloadedAt),
        names: names.join(', '),
      })}
    </Alert>
  )
}
