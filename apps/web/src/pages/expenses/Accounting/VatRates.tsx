import { isCountry, parseAmount } from '@reimbear/core'
import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import type { useApi } from '../../../api/useApi.ts'
import { useAddressed } from '../../../app/useAddressed.ts'
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Skeleton,
  Table,
  type TableColumn,
  TextField,
  useToast,
} from '../../../components/index.ts'
import { highestRate } from '../../../expenses/highestRate.ts'
import { DateField } from '../../../expenses/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { Clip } from '../configure/ArchivedList.tsx'
import { focusSection, Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { SureDialog } from '../configure/SureDialog.tsx'
import { TextButton } from '../configure/TextButton.tsx'
import type { OwnVatRate, VatRates as Rates } from '../configure/types.ts'

type VatRatesProps = { asked: ReturnType<typeof useApi<Rates>>; country: string; readOnly: boolean }

type Line = { key: string; name: string; rate: number; own: OwnVatRate | null }

/** The VAT rates that a person can choose at home: the official ones of today, and those that the company adds. */
export function VatRates({ asked: { data, code, reload }, country, readOnly }: VatRatesProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText()
  const titleRef = useAddressed<HTMLHeadingElement>('vat-rates')
  const [isAdding, setAdding] = useState(false)
  const [removed, setRemoved] = useState<OwnVatRate | null>(null)

  const daysOf = ({ from, until }: OwnVatRate) =>
    until === null
      ? t('configure.accounting.vat.since', { from: writeDay(from, locale) })
      : t('configure.accounting.vat.between', {
          from: writeDay(from, locale),
          until: writeDay(until, locale),
        })

  const columns: TableColumn<Line>[] = [
    { id: 'name', header: t('configure.accounting.vat.columns.name'), cell: ({ name }) => <Clip>{name}</Clip> },
    {
      id: 'rate',
      header: t('configure.accounting.vat.columns.rate'),
      cell: ({ rate }) => writePercent(rate, locale),
    },
    {
      id: 'days',
      header: t('configure.accounting.vat.columns.days'),
      cell: ({ own }) => (own ? daysOf(own) : t('configure.accounting.vat.today')),
    },
    {
      id: 'by',
      header: t('configure.accounting.vat.columns.by'),
      cell: ({ own }) =>
        own ? <Badge tone="accent">{t('configure.accounting.vat.own')}</Badge> : t('configure.accounting.vat.official'),
    },
  ]
  const own = data ? [...data.own, ...data.ownOnOtherDays] : []
  if (!readOnly && own.length > 0) {
    columns.push({
      id: 'action',
      header: t('configure.accounting.vat.columns.action'),
      align: 'end',
      cell: ({ own: mine }) =>
        mine && (
          <TextButton
            aria-label={t('configure.accounting.vat.removeOf', { name: mine.label })}
            onClick={() => setRemoved(mine)}
          >
            {t('configure.accounting.vat.columns.action')}
          </TextButton>
        ),
    })
  }
  const official = data?.country ? [data.country.standard, ...data.country.reduced] : []
  const lines: Line[] = [
    ...official.map((rate, index) => ({
      key: `official ${rate}`,
      name: t(index === 0 ? 'configure.accounting.vat.standard' : 'configure.accounting.vat.reduced'),
      rate,
      own: null,
    })),
    ...own.map((rate) => ({ key: rate.id, name: rate.label, rate: rate.rate, own: rate })),
  ]

  return (
    <Section
      id="vat-rates"
      titleRef={titleRef}
      title={t('configure.accounting.vat.title')}
      text={t('configure.accounting.vat.text')}
      action={
        !readOnly && (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            {t('configure.accounting.vat.add')}
          </Button>
        )
      }
    >
      {code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <TextButton onClick={() => void reload()}>{t('configure.parts.retry')}</TextButton>
        </Alert>
      )}
      {data === null && code === null && <Skeleton lines={3} height="2.25rem" />}
      {/* Where we have no rules, the text above says so, and there are no official ones to miss. */}
      {data && data.country === null && isCountry(country) && <p>{t('configure.accounting.vat.unknown')}</p>}
      {lines.length > 0 && (
        <Table
          className={listStyles.list}
          caption={t('configure.accounting.vat.title')}
          hideCaption
          rows={lines}
          rowKey={({ key }) => key}
          columns={columns}
        />
      )}
      {isAdding && <RateDialog country={country} onClose={() => setAdding(false)} onChanged={reload} />}
      {removed && (
        <RemovalDialog
          rate={removed}
          onClose={() => setRemoved(null)}
          onRemoved={async () => {
            await reload()
            setRemoved(null)
            focusSection('vat-rates')
            toast.show({ kind: 'success', message: t('configure.accounting.vat.removed', { name: removed.label }) })
          }}
        />
      )}
    </Section>
  )
}

type RemovalDialogProps = { rate: OwnVatRate; onClose: () => void; onRemoved: () => Promise<void> }

/** Asks before a rate of the company goes, and says what becomes of the expenses that have it. */
function RemovalDialog({ rate: { id, label, rate }, onClose, onRemoved }: RemovalDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const [code, setCode] = useState<string | null>(null)
  const [isRemoving, setRemoving] = useState(false)

  async function remove() {
    setRemoving(true)
    const { error } = await api.DELETE('/api/vat-rates/{id}', { params: { path: { id } } })
    // Gone already is what was asked for.
    if (error === undefined || codeOf(error) === 'NOT_FOUND') return onRemoved()
    setRemoving(false)
    setCode(codeOf(error))
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('configure.accounting.vat.removal.title')}
      description={t('configure.accounting.vat.removal.text', { name: label, rate: writePercent(rate, locale) })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button variant="danger" loading={isRemoving} onClick={() => void remove()}>
            {t('configure.accounting.vat.removal.confirm')}
          </Button>
        </>
      }
    >
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
    </Dialog>
  )
}

/** Reads a rate in percent, with two decimals at most, into hundredths of a percent. */
function readRate(text: string, highest: number): number | null {
  // The euro has the two decimals that a rate has.
  const rate = parseAmount(text.replace('%', ''), 'EUR')
  return typeof rate === 'number' && rate <= highest ? rate : null
}

/** Whether the country has this rate on a day. When that cannot be asked, nobody is held back. */
async function isOfficialOn(rate: number, day: string): Promise<boolean> {
  const { data } = await api.GET('/api/vat-rates', { params: { query: { day } } })
  return data?.country ? [data.country.standard, ...data.country.reduced].includes(rate) : false
}

type RateDialogProps = { country: string; onClose: () => void; onChanged: () => Promise<void> }

function RateDialog({ country, onClose, onChanged }: RateDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText()
  const formId = useId()
  // A second try carries the same id, so that a lost answer never makes two rates.
  const [id] = useState(() => crypto.randomUUID())
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [from, setFrom] = useState<string | null>(null)
  const [until, setUntil] = useState<string | null>(null)
  const [isAsked, setAsked] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  /** What a rate would do that is more likely a mistake. */
  const [doubt, setDoubt] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)

  // Beside official rates, one of the company needs a name to be told from them. Alone, it is the tax.
  const isNameNeeded = isCountry(country)
  const usualName = t('expenses.form.vat.legend')
  const label = name.trim() || (isNameNeeded ? '' : usualName)
  const highest = highestRate(country)
  const rate = readRate(text, highest)
  const isBackwards = from !== null && until !== null && until < from
  const isRateThere = refusal === 'RATE_EXISTS'

  async function save(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    setRefusal(null)
    if (label === '' || rate === null || from === null || isBackwards) return
    setSaving(true)
    if (!(await isOfficialOn(rate, from))) return write()
    setSaving(false)
    const words = { name: label, rate: writePercent(rate, locale), day: writeDay(from, locale) }
    setDoubt(t('configure.accounting.vat.twice', words))
  }

  async function write() {
    setDoubt(null)
    if (rate === null || from === null) return
    setSaving(true)
    const { error } = await api.POST('/api/vat-rates', {
      body: { id, rate, label, from, ...(until !== null && { until }) },
    })
    if (error) {
      setSaving(false)
      return setRefusal(codeOf(error))
    }
    await onChanged()
    onClose()
    toast.show({
      kind: 'success',
      message: t('configure.accounting.vat.added', { name: label, rate: writePercent(rate, locale) }),
    })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('configure.accounting.vat.add')}
      description={t('configure.accounting.vat.addText')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {t('configure.accounting.vat.add')}
          </Button>
        </>
      }
    >
      <form id={formId} className={listStyles.form} onSubmit={(event) => void save(event)} noValidate>
        {refusal !== null && !isRateThere && <Alert kind="danger">{errorText(refusal)}</Alert>}
        <TextField
          label={t('configure.accounting.vat.name')}
          hint={t('configure.accounting.vat.nameHint', { name: usualName })}
          optional={!isNameNeeded}
          maxLength={100}
          value={name}
          error={isAsked && label === '' ? t('configure.accounting.vat.nameMissing') : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={t('configure.accounting.vat.rate')}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          error={
            isAsked && rate === null
              ? t('configure.accounting.vat.rateWrong', { most: highest / 100 })
              : isRateThere
                ? errorText(refusal)
                : undefined
          }
          onChange={(event) => setText(event.target.value)}
        />
        <div className={listStyles.pair}>
          <DateField
            label={t('configure.accounting.vat.from')}
            value={from}
            error={isAsked && from === null ? t('configure.accounting.vat.fromMissing') : undefined}
            onChange={setFrom}
          />
          <DateField
            label={t('configure.accounting.vat.until')}
            optional
            value={until}
            error={isAsked && isBackwards ? t('configure.accounting.vat.untilWrong') : undefined}
            onChange={setUntil}
          />
        </div>
      </form>
      {doubt !== null && <SureDialog text={doubt} onConfirm={() => void write()} onClose={() => setDoubt(null)} />}
    </Dialog>
  )
}
