import { useState } from 'react'
import { Checkbox, RadioGroup, Switch } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { Example, Section } from './Section.tsx'

export function ChoiceSections() {
  const { t } = useTranslation()
  const [answer, setAnswer] = useState<'no' | 'yes'>('no')
  return (
    <>
      <Section name="Checkbox">
        <Example label={t('gallery.state.unticked')} stretch>
          <Checkbox label={t('gallery.sample.emailCopy')} />
        </Example>
        <Example label={t('gallery.state.ticked')} stretch>
          <Checkbox label={t('gallery.sample.emailCopy')} hint={t('gallery.sample.emailCopyHint')} defaultChecked />
        </Example>
        <Example label={t('gallery.state.error')} stretch>
          <Checkbox label={t('gallery.sample.codesSaved')} error={t('gallery.sample.codesSavedError')} />
        </Example>
        <Example label={t('gallery.state.disabled')} stretch>
          <Checkbox label={t('gallery.sample.emailCopy')} disabled />
          <Checkbox label={t('gallery.sample.codesSaved')} disabled defaultChecked />
        </Example>
      </Section>

      <Section name="RadioGroup">
        <Example label={t('gallery.state.ticked')} stretch>
          <RadioGroup
            label={t('auth.setup.taxes.question')}
            choices={[
              { value: 'no', label: t('auth.setup.taxes.no'), hint: t('auth.setup.taxes.noHint') },
              { value: 'yes', label: t('auth.setup.taxes.yes'), hint: t('auth.setup.taxes.yesHint') },
            ]}
            value={answer}
            onChange={setAnswer}
          />
        </Example>
      </Section>

      <Section name="Switch">
        <Example label={t('gallery.state.off')} stretch>
          <Switch label={t('gallery.sample.secondFactor')} />
        </Example>
        <Example label={t('gallery.state.on')} stretch>
          <Switch label={t('gallery.sample.secondFactor')} hint={t('gallery.sample.secondFactorHint')} defaultChecked />
        </Example>
        <Example label={t('gallery.state.disabled')} stretch>
          <Switch label={t('gallery.sample.secondFactor')} disabled />
          <Switch label={t('gallery.sample.secondFactor')} disabled defaultChecked />
        </Example>
      </Section>
    </>
  )
}
