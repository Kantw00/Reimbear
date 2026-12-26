import { useErrorText } from '../../../api/errors.ts'
import { useTranslation } from '../../../i18n/index.ts'

/** Why a team cannot have this name, or nothing. */
export function useNameProblem(name: string, isTaken: boolean): string | undefined {
  const { t } = useTranslation()
  const errorText = useErrorText()
  if (name.trim() === '') return t('notices.people.missing.name')
  return isTaken ? errorText('NAME_TAKEN') : undefined
}
