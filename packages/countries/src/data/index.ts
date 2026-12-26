import type { Country } from '@reimbear/core'
import type { CountryRules } from '../types.ts'
import { AT } from './at.ts'
import { BE } from './be.ts'
import { BG } from './bg.ts'
import { CH } from './ch.ts'
import { CY } from './cy.ts'
import { CZ } from './cz.ts'
import { DE } from './de.ts'
import { DK } from './dk.ts'
import { EE } from './ee.ts'
import { ES } from './es.ts'
import { FI } from './fi.ts'
import { FR } from './fr.ts'
import { GR } from './gr.ts'
import { HR } from './hr.ts'
import { HU } from './hu.ts'
import { IE } from './ie.ts'
import { IT } from './it.ts'
import { LT } from './lt.ts'
import { LU } from './lu.ts'
import { LV } from './lv.ts'
import { MT } from './mt.ts'
import { NL } from './nl.ts'
import { PL } from './pl.ts'
import { PT } from './pt.ts'
import { RO } from './ro.ts'
import { SE } from './se.ts'
import { SI } from './si.ts'
import { SK } from './sk.ts'

export const RULES: Readonly<Record<Country, CountryRules>> = {
  AT,
  BE,
  BG,
  CH,
  CY,
  CZ,
  DE,
  DK,
  EE,
  ES,
  FI,
  FR,
  GR,
  HR,
  HU,
  IE,
  IT,
  LT,
  LU,
  LV,
  MT,
  NL,
  PL,
  PT,
  RO,
  SE,
  SI,
  SK,
}
