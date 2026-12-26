import { expect, inject, test } from 'vitest'
import { signInThroughKeycloak } from '../support/keycloak-sign-in.ts'

test('oidc creates an employee at first sign-in', async () => {
  expect(await signInThroughKeycloak(inject('keycloak'), 'oidc', 'new@acme.test')).toEqual({
    statusCode: 303,
    roles: ['employee'],
    verified: true,
  })
})
