import { Fragment, useRef, useState } from 'react'
import { Button, Dialog, Select, VisuallyHidden } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { countryName } from '../configure/format.ts'
import { TextButton } from '../configure/TextButton.tsx'
import { countriesIn } from '../NewExpense/places.ts'
import { EVERYWHERE, MEAL_GAPS, mealGap, twoIn } from './draft.ts'
import { useEditing } from './editing.ts'
import styles from './Meals.module.css'
import { Gap, GapQuestion, WrongText } from './Rule.tsx'

/** From this many signs on, four amounts do not stand side by side on a phone. */
const LONG = 7

/** The amounts of the meals, one line for each place, with room for as many countries as a company needs. */
export function Meals() {
  const { t } = useTranslation()
  const locale = useLocale()
  const { draft, change, isReadOnly, context, wrong, errorId } = useEditing()
  const [isAdding, setAdding] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const places = [EVERYWHERE, ...draft.countries]
  const nameOf = (place: string) => (place === EVERYWHERE ? t('policySettings.everywhere') : countryName(place, locale))
  const isLong = places.some((place) =>
    MEAL_GAPS.some((meal) => (draft.gaps[mealGap(place, meal)] ?? '').length >= LONG),
  )
  return (
    <div className={styles.meals} data-long={isLong || undefined} data-read={isReadOnly || undefined}>
      <table>
        <caption>
          <VisuallyHidden>{t('policySettings.meals.caption', { currency: context.currency })}</VisuallyHidden>
        </caption>
        <thead>
          <tr>
            <th scope="col" className={styles.unnamed}>
              <VisuallyHidden>{t('policySettings.meals.place')}</VisuallyHidden>
            </th>
            {MEAL_GAPS.map((meal) => (
              <th key={meal} scope="col">
                {t(`policySettings.subjects.${meal}`)}
              </th>
            ))}
            {!isReadOnly && (
              <th scope="col" className={styles.unnamed}>
                <VisuallyHidden>{t('policySettings.remove')}</VisuallyHidden>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {places.map((place) => {
            const gaps = MEAL_GAPS.map((meal) => mealGap(place, meal))
            const asked = isReadOnly ? [] : MEAL_GAPS.filter((meal) => twoIn(draft, mealGap(place, meal), context))
            const wrongGaps = gaps.filter(
              (gap, index) =>
                wrong[gap] !== undefined && gaps.findIndex((each) => errorId(each) === errorId(gap)) === index,
            )
            const isFollowed = wrongGaps.length > 0 || asked.length > 0
            return (
              <Fragment key={place}>
                <tr data-followed={isFollowed || undefined}>
                  <th scope="row" className={styles.place}>
                    {nameOf(place)}
                  </th>
                  {MEAL_GAPS.map((meal) => (
                    <td key={meal}>
                      <span className={styles.meal} aria-hidden="true">
                        {t(`policySettings.subjects.${meal}`)}
                      </span>
                      <Gap
                        id={mealGap(place, meal)}
                        label={t('policySettings.meals.gap', {
                          place: nameOf(place),
                          meal: t(`policySettings.subjects.${meal}`),
                          currency: context.currency,
                        })}
                      />
                    </td>
                  ))}
                  {!isReadOnly && (
                    <td className={styles.remove}>
                      {place !== EVERYWHERE && (
                        <TextButton
                          aria-label={t('policySettings.removeOf', { name: nameOf(place) })}
                          onClick={() => {
                            change({ countries: draft.countries.filter((one) => one !== place) })
                            // This button goes with its line.
                            addButton.current?.focus()
                          }}
                        >
                          {t('policySettings.remove')}
                        </TextButton>
                      )}
                    </td>
                  )}
                </tr>
                {isFollowed && (
                  <tr className={styles.below}>
                    <td colSpan={MEAL_GAPS.length + 2}>
                      {asked.map((meal) => (
                        <div key={meal} className={styles.asked}>
                          <span>{t(`policySettings.subjects.${meal}`)}</span>
                          <GapQuestion gap={mealGap(place, meal)} />
                        </div>
                      ))}
                      {wrongGaps.map((gap) => (
                        <WrongText key={gap} gap={gap} />
                      ))}
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
      {/* A question that comes with its line is not read aloud by itself. */}
      <VisuallyHidden>
        <span role="status">
          {(isReadOnly ? [] : places.flatMap((place) => MEAL_GAPS.map((meal) => mealGap(place, meal))))
            .filter((gap) => twoIn(draft, gap, context))
            .map((gap) => t('expenses.parts.amount.unanswered', { text: (draft.gaps[gap] ?? '').trim() }))
            .join(' ')}
        </span>
      </VisuallyHidden>
      {!isReadOnly && (
        <TextButton ref={addButton} onClick={() => setAdding(true)}>
          {t('policySettings.meals.addCountry')}
        </TextButton>
      )}
      {isAdding && (
        <CountryDialog
          taken={draft.countries}
          onClose={() => setAdding(false)}
          onAdd={(country) => {
            // What was typed for a country that was removed before does not come back with it.
            const empty = Object.fromEntries(MEAL_GAPS.map((meal) => [mealGap(country, meal), '']))
            change({ countries: [...draft.countries, country], gaps: { ...draft.gaps, ...empty } })
            setAdding(false)
          }}
        />
      )}
    </div>
  )
}

type CountryDialogProps = { taken: readonly string[]; onClose: () => void; onAdd: (country: string) => void }

function CountryDialog({ taken, onClose, onAdd }: CountryDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const [country, setCountry] = useState('')
  const free = countriesIn(locale).filter(({ code }) => !taken.includes(code))
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('policySettings.meals.addCountry')}
      description={t('policySettings.meals.addText')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button disabled={country === ''} onClick={() => onAdd(country)}>
            {t('policySettings.meals.add')}
          </Button>
        </>
      }
    >
      <Select label={t('policySettings.country')} value={country} onChange={(event) => setCountry(event.target.value)}>
        <option value="">{t('policySettings.chooseCountry')}</option>
        {free.map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </Select>
    </Dialog>
  )
}
