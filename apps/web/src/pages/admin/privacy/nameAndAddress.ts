import type { Leaver } from '../types.ts'

/** Someone who has left, as nobody else can be meant: two people can have the same name. */
export const nameAndAddress = ({ name, email }: Pick<Leaver, 'name' | 'email'>): string => `${name} (${email})`
