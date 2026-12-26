import type { paths } from '@reimbear/api-types'
import { reimbearTheme, type Theme } from '@reimbear/theme'
import type { Client } from 'openapi-fetch'
import { api } from '../api/client.ts'

type Answer = paths['/api/look']['get']['responses'][200]['content']['application/json']

/** The id of the image of each kind, or null where the company has none. */
export type LookAssets = NonNullable<Answer['assets']>
export type AssetKind = keyof LookAssets

/** The images of a company, as `blob:` addresses. Null where it has none, or where one did not come. */
export type LookImages = {
  /** For each mode. A company that has one logo only has it for both. */
  logo: { light: string; dark: string } | null
  icon: string | null
}

/** Where the image of the sign-in page is found. It is large, and few pages show it, so it comes after the rest. */
export type WelcomeImage = { company: string | null; id: string }

/** What takes the place of the look of Reimbear, or that look itself. */
export type PublishedLook = {
  theme: Theme
  images: LookImages
  welcomeImage: WelcomeImage | null
  /** What the company says above the form of its sign-in page, or null when it wrote nothing. */
  welcome: string | null
  showBear: boolean
  /** Tells this look from any other, without its images, whose addresses are new each time. */
  mark: string
}

export const REIMBEAR_LOOK: PublishedLook = {
  theme: reimbearTheme,
  images: { logo: null, icon: null },
  welcomeImage: null,
  welcome: null,
  showBear: true,
  mark: '',
}

/** A generated type says nothing of the bytes, so the route that answers with an image is described here. */
type ImageRoute = {
  '/api/look/assets/{id}': {
    get: {
      parameters: { path: { id: string }; query: { company?: string } }
      responses: { 200: { content: { 'image/png': Blob } } }
    }
  }
}

const images = api as unknown as Client<ImageRoute>

const queryOf = (company: string | null) => (company === null ? {} : { company })

/** The address of a published image, or null when it does not come. Release it with `URL.revokeObjectURL`. */
export async function loadImage(company: string | null, id: string): Promise<string | null> {
  const { response } = await images.GET('/api/look/assets/{id}', {
    params: { path: { id }, query: queryOf(company) },
    // The body is read here: `api` answers for a request that fails, and not for a body that breaks off.
    parseAs: 'stream',
  })
  const image = response.ok ? await response.blob().catch(() => null) : null
  return image && URL.createObjectURL(image)
}

/**
 * Asks for the published look of a company, or of the only one of the installation, and brings its logo and its icon, so
 * that they appear together with its colours. Null when there is no answer. Gives back `shown` when it is still that one.
 */
export async function loadLook(company: string | null, shown: PublishedLook): Promise<PublishedLook | null> {
  const { data } = await api.GET('/api/look', { params: { query: queryOf(company) } })
  if (!data) return null
  const { name, colours, assets, welcome = null, showBear = true } = data
  // Nothing was published: the answer has a version and nothing else.
  if (!name || !colours || !assets) return REIMBEAR_LOOK
  const mark = JSON.stringify(data)
  if (mark === shown.mark) return shown

  const load = async (id: string | null) => id && (await loadImage(company, id))
  const [light, dark, icon] = await Promise.all([assets['logo-light'], assets['logo-dark'], assets.icon].map(load))
  const [forLight, forDark] = [light ?? dark, dark ?? light]
  return {
    theme: { ...reimbearTheme, name, colors: colours },
    images: {
      logo: forLight && forDark ? { light: forLight, dark: forDark } : null,
      icon: icon ?? null,
    },
    welcomeImage: assets.welcome === null ? null : { company, id: assets.welcome },
    welcome,
    showBear,
    mark,
  }
}

/** Frees the images of a look that is no longer on screen. */
export function releaseLook({ images: { logo, icon } }: PublishedLook): void {
  for (const address of new Set([logo?.light, logo?.dark, icon])) if (address) URL.revokeObjectURL(address)
}
