import Fastify, { type FastifyInstance } from 'fastify'

type ValidatorCompiler = NonNullable<FastifyInstance['validatorCompiler']>

/**
 * Makes the checks of what a client sends. A path and a query hold nothing but texts, so theirs are read as the numbers
 * and the flags that the schema asks for. A body says itself what each value is, and is taken as it was sent: converted,
 * an empty text would become null, and null a zero.
 */
export async function createValidatorCompiler(): Promise<ValidatorCompiler> {
  const [converting, exact] = await Promise.all([compilerOf('array'), compilerOf(false)])
  return (route) => (route.httpPart === 'body' ? exact(route) : converting(route))
}

/**
 * The compiler that Fastify makes with these options. It has one for a whole server and gives it once the server is
 * ready, so each of the two comes from a server that never listens.
 */
async function compilerOf(coerceTypes: 'array' | false): Promise<ValidatorCompiler> {
  // An undeclared property is refused. By default it is dropped in silence, and with a schema of alternatives the first
  // one could drop the fields of the second.
  const app = Fastify({ ajv: { customOptions: { removeAdditional: false, coerceTypes } } })
  app.post('/', { schema: { body: { type: 'object' } } }, async () => null)
  await app.ready()
  const compiler = app.validatorCompiler
  await app.close()
  if (!compiler) throw new Error('Fastify made no validator')
  return compiler
}
