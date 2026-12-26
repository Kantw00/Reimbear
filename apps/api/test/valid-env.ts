/** The 32-byte key that `valid.SECRET_KEY` encodes. */
export const key = Buffer.from(Array.from({ length: 32 }, (_, index) => index))

/** Every required variable, with values that `loadConfig` accepts. Tests spread it and change one variable. */
export const valid = {
  PUBLIC_URL: 'https://reimbear.example',
  DATABASE_URL: 'postgres://reimbear_app:app-password@db.internal:5432/reimbear',
  AUTH_DATABASE_URL: 'postgres://reimbear_auth:auth-password@db.internal:5432/reimbear',
  OWNER_DATABASE_URL: 'postgres://reimbear_owner:owner-password@db.internal:5432/reimbear',
  JOBS_DATABASE_URL: 'postgres://reimbear_jobs:jobs-password@db.internal:5432/reimbear',
  SECRET_KEY: key.toString('base64'),
  // Exactly 32 characters, the shortest setup token that is accepted.
  SETUP_TOKEN: 'setup-token-for-tests-0123456789',
  SMTP_URL: 'smtp://mailer:smtp-password@mail.internal:587',
  MAIL_FROM: 'Reimbear <expenses@reimbear.example>',
}

/** `valid` with logging turned off, for tests that build a server and do not read its log. */
export const quiet = { ...valid, LOG_LEVEL: 'silent' }
