/**
 * The schema of every id that a client sends or reads. The format alone also accepts `urn:uuid:` before the id, which
 * the database refuses: the length leaves no room for it.
 */
export const uuid = { type: 'string', format: 'uuid', maxLength: 36 } as const

/** The same for an id that can be absent, written null. */
export const nullableUuid = { ...uuid, type: ['string', 'null'] } as const
