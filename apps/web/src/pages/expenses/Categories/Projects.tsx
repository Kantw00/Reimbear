import { type FormEvent, useId, useRef, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, Table, type TableColumn, TextField, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ArchivedList, Clip } from '../configure/ArchivedList.tsx'
import { focusSection, Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { orNull } from '../configure/format.ts'
import { TextButton } from '../configure/TextButton.tsx'
import type { Project } from '../configure/types.ts'

type ProjectsProps = {
  projects: Project[]
  /** Others read the list. */
  isAdmin: boolean
  /** Reads the projects again. */
  onChanged: () => Promise<void>
}

/** What people can put an expense down to. */
export function Projects({ projects, isAdmin, onChanged }: ProjectsProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const [opened, setOpened] = useState<Project | 'new' | null>(null)
  const inUse = projects.filter(({ archived }) => !archived)

  async function archive({ id, name }: Project, archived: boolean) {
    const { error } = await api.PATCH('/api/projects/{id}', { params: { path: { id } }, body: { archived } })
    if (error) return toast.show({ kind: 'danger', message: `${name}: ${errorText(codeOf(error))}` })
    await onChanged()
    focusSection('projects')
    toast.show({
      kind: 'success',
      message: t(archived ? 'configure.parts.archivedNow' : 'configure.parts.usedAgain', { name }),
    })
  }

  const columns: TableColumn<Project>[] = [
    { id: 'name', header: t('configure.categories.projects.column'), cell: ({ name }) => <Clip>{name}</Clip> },
    { id: 'code', header: t('configure.categories.projects.code'), cell: ({ code }) => code },
  ]
  if (isAdmin) {
    columns.push({
      id: 'action',
      header: t('configure.categories.columns.action'),
      align: 'end',
      cell: (project) => (
        <span className={listStyles.actions}>
          <TextButton
            aria-label={t('configure.parts.changeOf', { name: project.name })}
            onClick={() => setOpened(project)}
          >
            {t('configure.parts.change')}
          </TextButton>
          <TextButton
            aria-label={t('configure.parts.archiveOf', { name: project.name })}
            onClick={() => void archive(project, true)}
          >
            {t('configure.parts.archive')}
          </TextButton>
        </span>
      ),
    })
  }

  return (
    <Section
      id="projects"
      title={t('configure.categories.projects.title')}
      text={t(isAdmin ? 'configure.categories.projects.intro' : 'configure.categories.projects.introReadOnly')}
      action={
        isAdmin && (
          <Button variant="secondary" onClick={() => setOpened('new')}>
            {t('configure.categories.projects.add')}
          </Button>
        )
      }
    >
      {inUse.length === 0 ? (
        <p>{t('configure.categories.projects.empty')}</p>
      ) : (
        <Table
          className={listStyles.list}
          caption={t('configure.categories.projects.title')}
          hideCaption
          rows={inUse}
          rowKey={({ id }) => id}
          columns={columns}
        />
      )}
      <ArchivedList
        caption={t('configure.categories.projects.title')}
        header={t('configure.categories.projects.column')}
        rows={projects.filter(({ archived }) => archived)}
        onUseAgain={isAdmin ? (project) => void archive(project, false) : undefined}
      />
      {opened && (
        <ProjectDialog
          project={opened === 'new' ? undefined : opened}
          onClose={() => setOpened(null)}
          onChanged={onChanged}
        />
      )}
    </Section>
  )
}

type ProjectDialogProps = {
  /** Absent for a new one. */
  project: Project | undefined
  onClose: () => void
  onChanged: () => Promise<void>
}

function ProjectDialog({ project, onClose, onChanged }: ProjectDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const formId = useId()
  const nameField = useRef<HTMLInputElement>(null)
  // A second try carries the same id, so that a lost answer never makes two projects.
  const [id] = useState(() => project?.id ?? crypto.randomUUID())
  const [name, setName] = useState(project?.name ?? '')
  const [code, setCode] = useState(project?.code ?? '')
  const [nameError, setNameError] = useState<string>()
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)

  async function write(body: { name: string; code: string | null }): Promise<string | null> {
    if (project === undefined) {
      const { error, response } = await api.POST('/api/projects', { body: { id, ...body } })
      if (error) return codeOf(error)
      if (response.status !== 200) return null
      // 200 instead of 201: the answer to an earlier try was lost, and the server kept what that one said.
    }
    const { error } = await api.PATCH('/api/projects/{id}', { params: { path: { id } }, body })
    return error ? codeOf(error) : null
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    setRefusal(null)
    if (name.trim() === '') return setNameError(t('configure.categories.projects.nameMissing'))
    setNameError(undefined)
    setSaving(true)
    const refused = await write({ name: name.trim(), code: orNull(code) })
    if (refused === null) {
      await onChanged()
      onClose()
      return toast.show({
        kind: 'success',
        message: t('configure.categories.projects.saved', { name: name.trim() }),
      })
    }
    setSaving(false)
    if (refused !== 'NAME_TAKEN') return setRefusal(errorText(refused))
    setNameError(errorText(refused))
    nameField.current?.focus()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={project ? t('configure.parts.changeOf', { name: project.name }) : t('configure.categories.projects.add')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {t('configure.parts.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className={listStyles.form} onSubmit={(event) => void save(event)} noValidate>
        {refusal && <Alert kind="danger">{refusal}</Alert>}
        <TextField
          ref={nameField}
          label={t('configure.categories.form.name')}
          maxLength={100}
          value={name}
          error={nameError}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={t('configure.categories.projects.code')}
          hint={t('configure.categories.projects.codeHint')}
          optional
          maxLength={30}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </form>
    </Dialog>
  )
}
