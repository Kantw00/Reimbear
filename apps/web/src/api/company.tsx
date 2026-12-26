import type { Role } from '@reimbear/core'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useToast } from '../components/Toast/Toast.tsx'
import { Unreachable } from '../pages/Unreachable.tsx'
import { api, currentCompanyId, onRefusal, setCompanyId } from './client.ts'
import { codeOf, useErrorText } from './errors.ts'
import { useSession } from './session.tsx'

type Company = { id: string; name: string; roles: Role[]; ssoRequired: boolean }

type CompanyState = {
  /** Whether the companies are still on their way. */
  loading: boolean
  companies: Company[]
  /** The company that this tab works in, or null for a person who has none. */
  current: Company | null
  choose: (id: string) => void
  /**
   * Asks which companies the person has now, and what they are in them. A refusal of a request does it by itself. When
   * there is no answer, the companies stay as they are.
   */
  review: () => Promise<void>
}

/** What a member who was removed, or who lost a role, is answered. Each also has other causes: only the list tells. */
const DOUBTS = ['NOT_FOUND', 'FORBIDDEN']
const LIST = '/api/companies'

const CompanyContext = createContext<CompanyState | undefined>(undefined)

/**
 * Knows the companies that the session opens, and which one this tab works in: the one that was chosen in it, or the
 * first one. They are asked for again each time the session is, and when a request in the current company is refused in
 * a way that a removal or a lost role explains.
 */
export function CompanyProvider({ children }: { children: ReactNode }) {
  const { status, user } = useSession()
  const owner = status === 'signed-in' ? user : null
  const [companies, setCompanies] = useState<Company[] | 'failed' | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)

  const toast = useToast()
  const errorText = useErrorText()
  const sayRemoved = useEffectEvent((title: string) =>
    toast.show({ kind: 'warning', title, message: errorText('MEMBERSHIP_REMOVED') }),
  )

  const choose = useCallback((id: string | null) => {
    // Before the screens hear of it, so that their first request is for this company.
    setCompanyId(id)
    setChosen(id)
  }, [])

  const lastTurn = useRef(0)
  /** The companies of the last answer. */
  const known = useRef<Company[]>([])
  const load = useCallback(
    async ({ keep = false } = {}) => {
      lastTurn.current += 1
      const turn = lastTurn.current
      const { data, error } = await api.GET(LIST)
      // The answer is out of date: another question was asked since, or the person has left.
      if (turn !== lastTurn.current) return
      if (error) {
        // The session has ended, which is not a failure: the guard leads to sign-in.
        if (codeOf(error) !== 'UNAUTHENTICATED') setCompanies((now) => (keep && now !== null ? now : 'failed'))
        return
      }
      const isCurrent = ({ id }: Company) => id === currentCompanyId()
      const kept = data.companies.find(isCurrent)
      const lost = kept ? undefined : known.current.find(isCurrent)
      if (lost) sayRemoved(lost.name)
      choose((kept ?? data.companies[0])?.id ?? null)
      known.current = data.companies
      // The same companies as before are not news: a page that asks again when they change would never stop.
      setCompanies((now) => (JSON.stringify(now) === JSON.stringify(data.companies) ? now : data.companies))
    },
    [choose],
  )

  const reviewing = useRef<Promise<void> | null>(null)
  const review = useCallback(() => {
    // A page that opens can have several requests refused at once: one question answers for all.
    reviewing.current ??= load({ keep: true }).finally(() => {
      reviewing.current = null
    })
    return reviewing.current
  }, [load])

  useEffect(() => {
    if (owner) void load()
    else {
      known.current = []
      setCompanies(null)
    }
    // Whatever is still on its way was asked for the session as it was.
    return () => {
      lastTurn.current += 1
    }
  }, [owner, load])

  const isOpen = owner !== null
  useEffect(() => {
    if (!isOpen) return
    return onRefusal(({ code, path, companyId }) => {
      if (DOUBTS.includes(code) && path !== LIST && companyId !== null && companyId === currentCompanyId()) {
        void review()
      }
    })
  }, [isOpen, review])

  const state = useMemo(() => {
    const known = Array.isArray(companies) ? companies : []
    return {
      loading: companies === null,
      companies: known,
      current: known.find((company) => company.id === chosen) ?? null,
      choose,
      review,
    }
  }, [companies, chosen, choose, review])
  if (companies === 'failed') return <Unreachable onRetry={load} />
  return <CompanyContext value={state}>{children}</CompanyContext>
}

export function useCompany(): CompanyState {
  const state = useContext(CompanyContext)
  if (state === undefined) throw new Error('useCompany needs a CompanyProvider above it')
  return state
}
