// Container images used by tests, pinned by digest so that a tag moved upstream cannot change what the tests run.
// Each digest is the one of the multi-architecture index, valid on arm64 and amd64.

export const POSTGRES_IMAGE =
  'postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5'

// testcontainers starts this helper next to the first container of a run. It removes the containers of a run that
// stopped without cleaning up. See `useLocalDockerSocket`, which makes testcontainers use this exact image.
export const RYUK_IMAGE =
  'testcontainers/ryuk:0.14.0@sha256:7c1a8a9a47c780ed0f983770a662f80deb115d95cce3e2daa3d12115b8cd28f0'
