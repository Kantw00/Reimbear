// Container images used by tests, pinned by digest so that a tag moved upstream cannot change what the tests run.
// Each digest is the one of the multi-architecture index, valid on arm64 and amd64.

export const POSTGRES_IMAGE =
  'postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5'

// testcontainers starts this helper next to the first container of a run. It removes the containers of a run that
// stopped without cleaning up. See `useLocalDockerSocket`, which makes testcontainers use this exact image.
export const RYUK_IMAGE =
  'testcontainers/ryuk:0.14.0@sha256:7c1a8a9a47c780ed0f983770a662f80deb115d95cce3e2daa3d12115b8cd28f0'

// Receives the emails of the tests and shows them through an API.
export const MAILPIT_IMAGE =
  'axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721'

// The identity provider of the single sign-on tests.
export const KEYCLOAK_IMAGE =
  'quay.io/keycloak/keycloak:26.8.4@sha256:d6fa62cdbf02f731d58ecc23d26dc90d3696a7bd839d6452189ad19b454bb165'
