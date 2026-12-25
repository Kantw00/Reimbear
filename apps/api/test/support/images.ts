// Container images used by tests, pinned by digest so that a tag moved upstream cannot change what the tests run.
// Each digest is the one of the multi-architecture index, valid on arm64 and amd64.

export const POSTGRES_IMAGE =
  'postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5'
