import { expect, test } from 'vitest'
import { useLocalDockerSocket } from './support/docker.ts'
import * as images from './support/images.ts'

test('every container image of the tests is pinned by digest', () => {
  expect(Object.keys(images)).toEqual(['POSTGRES_IMAGE', 'RYUK_IMAGE', 'MAILPIT_IMAGE', 'KEYCLOAK_IMAGE'])
  for (const image of Object.values(images)) {
    expect(image).toMatch(/^[a-z0-9.]+(\/[a-z0-9]+)*:[a-z0-9.-]+@sha256:[0-9a-f]{64}$/)
  }
})

test('testcontainers is told to start its helper container from the pinned image', () => {
  const before = process.env.RYUK_CONTAINER_IMAGE
  try {
    process.env.RYUK_CONTAINER_IMAGE = 'testcontainers/ryuk:latest'
    useLocalDockerSocket()
    expect(process.env.RYUK_CONTAINER_IMAGE).toBe(images.RYUK_IMAGE)
  } finally {
    if (before === undefined) delete process.env.RYUK_CONTAINER_IMAGE
    else process.env.RYUK_CONTAINER_IMAGE = before
  }
})
