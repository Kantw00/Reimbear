import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, Spinner } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Names } from './ExpenseFacts.tsx'
import { ExpenseLine, Lines } from './ExpenseLine.tsx'
import { newExpensePath, newTripPath } from './links.ts'
import type { LooseExpense } from './reportData.ts'

type AddExpensesProps = {
  reportId: string
  names: Names
  currency: string
  onClose: () => void
  /** Puts them in the report. Gives the code of a refusal, or null when they are in. */
  onAdd: (ids: string[]) => Promise<string | null>
}

/** The expenses of the person that are in no report yet, to tick, and the way to a new one. */
export function AddExpenses({ reportId, names, currency, onClose, onAdd }: AddExpensesProps) {
  const { t } = useTranslation()
  const errorText = useErrorText('readAgain')
  const navigate = useNavigate()
  const [loose, setLoose] = useState<LooseExpense[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [ticked, setTicked] = useState<readonly string[]>([])
  const [code, setCode] = useState<string | null>(null)
  const [isAdding, setAdding] = useState(false)

  const load = useCallback(async (before?: string) => {
    const { data, error } = await api.GET('/api/expenses', {
      params: { query: { report: 'none', limit: 100, ...(before !== undefined && { before }) } },
    })
    setCode(error ? codeOf(error) : null)
    if (!data) return
    setLoose((shown) => [...(before === undefined ? [] : (shown ?? [])), ...data.expenses])
    setNext(data.next)
  }, [])
  useEffect(() => void load(), [load])

  async function add() {
    setAdding(true)
    const refused = await onAdd([...ticked])
    if (refused === null) return
    // One of them is probably no longer free: the list says which are.
    setTicked([])
    await load()
    setCode(refused)
    setAdding(false)
  }

  const hasSome = loose !== null && loose.length > 0
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('reports.dialogs.add.title')}
      {...(loose !== null && { description: t(`reports.dialogs.add.${hasSome ? 'text' : 'none'}`) })}
      actions={
        <>
          <Button variant="secondary" onClick={() => void navigate(newExpensePath(reportId))}>
            {t('reports.dialogs.add.new')}
          </Button>
          <Button variant="secondary" onClick={() => void navigate(newTripPath(reportId))}>
            {t('reports.dialogs.add.newTrip')}
          </Button>
          {hasSome && (
            <Button disabled={ticked.length === 0} loading={isAdding} onClick={() => void add()}>
              {t('reports.dialogs.add.confirm')}
            </Button>
          )}
        </>
      }
    >
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      {loose === null && code === null && <Spinner />}
      {hasSome && (
        <Lines label={t('reports.dialogs.add.list')}>
          {loose.map((expense) => (
            <ExpenseLine
              key={expense.id}
              expense={expense}
              names={names}
              currency={currency}
              isTicked={ticked.includes(expense.id)}
              onTick={(on) => setTicked(on ? [...ticked, expense.id] : ticked.filter((id) => id !== expense.id))}
            />
          ))}
        </Lines>
      )}
      {next !== null && (
        <Button variant="quiet" onClick={() => void load(next)}>
          {t('reports.dialogs.add.more')}
        </Button>
      )}
    </Dialog>
  )
}
