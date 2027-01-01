import { formatAmount } from '@reimbear/core'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Badge, Button, Table, type TableColumn, useToast } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { ArchivedList, Clip } from '../configure/ArchivedList.tsx'
import { lacksAccount, lacksVatAccount, notValidIn } from '../configure/accounts.ts'
import { ConfigurePage, focusSection, Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { LevelWord } from '../configure/LevelWord.tsx'
import { TextButton } from '../configure/TextButton.tsx'
import type { AccountingSettings, Category } from '../configure/types.ts'
import { usePermission } from '../configure/usePermission.ts'
import type { Limit } from '../PolicySettings/policyTypes.ts'
import styles from './Categories.module.css'
import { CategoryDialog } from './CategoryDialog.tsx'
import { Projects } from './Projects.tsx'

/** What people can spend on, and the projects they spend for. */
export function Categories() {
  const { t } = useTranslation()
  const isAdmin = usePermission('settings.manage')
  const categories = useApi(() => api.GET('/api/categories'), [])
  const policy = useApi(() => api.GET('/api/policy'), [])
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])
  const projects = useApi(() => api.GET('/api/projects'), [])
  const [isAdding, setAdding] = useState(false)
  return (
    <ConfigurePage
      title={t('shell.pages.categories')}
      intro={t(isAdmin ? 'configure.categories.intro' : 'configure.categories.introAccountant')}
      action={isAdmin && <Button onClick={() => setAdding(true)}>{t('configure.categories.add')}</Button>}
      asked={[categories, policy, settings, projects]}
    >
      {categories.data && policy.data && settings.data && projects.data && (
        <>
          <CategoryList
            categories={categories.data.categories}
            limits={policy.data.rules.limits}
            settings={settings.data}
            isAdmin={isAdmin}
            isAdding={isAdding}
            onAdded={() => setAdding(false)}
            onChanged={categories.reload}
          />
          <Projects projects={projects.data.projects} isAdmin={isAdmin} onChanged={projects.reload} />
        </>
      )}
    </ConfigurePage>
  )
}

type CategoryListProps = {
  categories: Category[]
  /** Those of the policy, which has them all on one page. */
  limits: Limit[]
  settings: AccountingSettings
  isAdmin: boolean
  /** The dialog for a new one is open. */
  isAdding: boolean
  onAdded: () => void
  /** Reads the categories again. */
  onChanged: () => Promise<void>
}

function CategoryList({ categories, limits, settings, isAdmin, isAdding, onAdded, onChanged }: CategoryListProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { country, currency, taxMode, vatRegistered } = settings
  const toast = useToast()
  const errorText = useErrorText()
  const [changedId, setChangedId] = useState<string | null>(null)
  const inUse = categories.filter(({ archived }) => !archived)
  const archived = categories.filter((category) => category.archived)
  // An archived one counts too: an expense that was sent before can still have to be booked.
  const missing = categories.filter(lacksAccount)
  const changed = categories.find(({ id }) => id === changedId)

  async function archive({ id, name }: Category, archived: boolean) {
    const { error } = await api.PATCH('/api/categories/{id}', { params: { path: { id } }, body: { archived } })
    if (error) return toast.show({ kind: 'danger', message: `${name}: ${errorText(codeOf(error))}` })
    await onChanged()
    focusSection('categories')
    toast.show({
      kind: 'success',
      message: t(archived ? 'configure.parts.archivedNow' : 'configure.parts.usedAgain', { name }),
    })
  }

  /** What stops the review at an expense of a category, although it has an account. */
  function warningsOf(category: Category): string[] {
    const isInvalid = notValidIn(country, [category.account, category.vatAccount]).length > 0
    const claims = vatRegistered && taxMode !== 'printed'
    const lacksVat = lacksVatAccount(category, category.vatRecoveryPercent ?? 100, claims)
    return [
      ...(isInvalid ? [t('configure.accounting.accounts.french')] : []),
      ...(lacksVat ? [t('configure.accounting.accounts.vatMissing')] : []),
    ]
  }

  const accountColumn: TableColumn<Category> = {
    id: 'account',
    header: t('configure.categories.columns.account'),
    cell: (category) =>
      lacksAccount(category) ? (
        <Badge tone="warning">{t('configure.categories.noAccount')}</Badge>
      ) : (
        <span className={styles.warned}>
          <Clip>{`${category.account} ${category.accountName}`}</Clip>
          {warningsOf(category).map((warning) => (
            <Badge key={warning} tone="warning">
              {warning}
            </Badge>
          ))}
        </span>
      ),
  }
  const columns: TableColumn<Category>[] = [
    { id: 'name', header: t('configure.categories.columns.name'), cell: ({ name }) => <Clip>{name}</Clip> },
    accountColumn,
    {
      id: 'limit',
      header: t('configure.categories.columns.limit'),
      cell: ({ id }) => {
        const own = limits.filter(({ categoryId }) => categoryId === id)
        if (own.length === 0) return <span className={listStyles.muted}>{t('configure.categories.noLimit')}</span>
        return own.map(({ unit, amount, level }) => (
          <span key={unit} className={styles.beside}>
            {t(`configure.categories.limit.${unit}`, { amount: formatAmount(amount, currency, locale) })}{' '}
            <LevelWord level={level ?? 'off'} />
          </span>
        ))
      },
    },
    {
      id: 'action',
      header: t('configure.categories.columns.action'),
      align: 'end',
      cell: (category) => (
        <span className={listStyles.actions}>
          <TextButton
            aria-label={t('configure.parts.changeOf', { name: category.name })}
            onClick={() => setChangedId(category.id)}
          >
            {t('configure.parts.change')}
          </TextButton>
          {isAdmin && (
            <TextButton
              aria-label={t('configure.parts.archiveOf', { name: category.name })}
              onClick={() => void archive(category, true)}
            >
              {t('configure.parts.archive')}
            </TextButton>
          )}
        </span>
      ),
    },
  ]

  return (
    <Section id="categories" title={t('shell.pages.categories')} hideTitle>
      {missing.length > 0 && (
        <Alert title={t('configure.categories.missing', { count: missing.length })}>
          {t('configure.categories.missingText')}
        </Alert>
      )}
      {inUse.length === 0 ? (
        <p>{t('configure.categories.empty')}</p>
      ) : (
        <Table
          className={listStyles.list}
          caption={t('shell.pages.categories')}
          hideCaption
          rows={inUse}
          rowKey={({ id }) => id}
          columns={columns}
        />
      )}
      <p className={listStyles.muted}>
        {t('configure.categories.limitWhere')}{' '}
        <Link to={EXPENSE_PATHS.rules}>{t('configure.categories.limitLink')}</Link>
      </p>
      <ArchivedList
        caption={t('shell.pages.categories')}
        header={t('configure.categories.columns.name')}
        rows={archived}
        columns={[accountColumn]}
        open={archived.some((category) => lacksAccount(category) || warningsOf(category).length > 0)}
        onChange={({ id }) => setChangedId(id)}
        onUseAgain={isAdmin ? (category) => void archive(category, false) : undefined}
      />
      {(isAdding || changed) && (
        <CategoryDialog
          category={isAdding ? undefined : changed}
          settings={settings}
          // Of an archived one, only the accounts still matter.
          accountsOnly={!isAdmin || changed?.archived === true}
          onClose={() => {
            onAdded()
            setChangedId(null)
          }}
          onChanged={onChanged}
        />
      )}
    </Section>
  )
}
