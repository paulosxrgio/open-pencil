// Writes wrangler.jsonc and openpencil-cloud.toml beside this file from their templates and the
// deployment's settings in the environment. Run by the Deploy self-hosted Cloud workflow; locally,
// export the same variables first. Prints nothing secret.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { compact } from 'es-toolkit'

const here = import.meta.dirname

function need(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Set ${name}`)
  return value
}

const workerName = process.env.WORKER_NAME?.trim() || 'openpencil-cloud'
const workerHost = `${workerName}.${need('WORKERS_SUBDOMAIN')}.workers.dev`
const enrollment = process.env.ENROLLMENT_MODE?.trim() || 'approval'
if (!['approval', 'closed'].includes(enrollment)) {
  throw new Error('ENROLLMENT_MODE is "approval" or "closed"; this deployment never opens sign-up')
}
const emailFrom = process.env.EMAIL_FROM?.trim()
const githubClientId = process.env.GITHUB_OAUTH_CLIENT_ID?.trim()
const googleClientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim()
if (!emailFrom && !githubClientId && !googleClientId) {
  throw new Error(
    'Choose a sign-in: EMAIL_FROM (email and password, mail sent by Cloudflare), ' +
      'GITHUB_OAUTH_CLIENT_ID, or GOOGLE_OAUTH_CLIENT_ID'
  )
}
const providers = [
  githubClientId ? `[authentication.providers.github]\nclient_id = "${githubClientId}"` : '',
  googleClientId ? `[authentication.providers.google]\nclient_id = "${googleClientId}"` : ''
].filter((table) => table !== '')

const values: Record<string, string> = {
  WORKER_NAME: workerName,
  PRODUCT_NAME: process.env.PRODUCT_NAME?.trim() || 'OpenPencil',
  WORKER_HOST: workerHost,
  HYPERDRIVE_ID: need('HYPERDRIVE_ID'),
  CLOUDFLARE_ACCOUNT_ID: need('CLOUDFLARE_ACCOUNT_ID'),
  R2_BUCKET: process.env.R2_BUCKET?.trim() || 'openpencil',
  PUBLIC_URL: (process.env.PUBLIC_URL?.trim() || `https://${workerHost}`).replace(/\/+$/, ''),
  ENROLLMENT_MODE: enrollment,
  SIGN_UP: enrollment === 'closed' ? 'false' : 'true',
  EMAIL_PASSWORD: emailFrom ? 'true' : 'false',
  PROVIDERS: providers.join('\n\n'),
  // GitHub sign-in needs editors that know it; the only editor here is the one this Worker serves.
  EDITOR_MINIMUM: githubClientId ? 'minimum_editor_version = "0.17.0"' : '',
  REQUIRED_SECRETS: [
    'BETTER_AUTH_SECRET',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    ...(githubClientId ? ['GITHUB_CLIENT_SECRET'] : []),
    ...(googleClientId ? ['GOOGLE_CLIENT_SECRET'] : [])
  ]
    .map((name) => `"${name}"`)
    .join(', '),
  EMAIL_BINDING: emailFrom ? '"send_email": [{ "name": "EMAIL" }],' : '',
  EMAIL_TABLE: emailFrom
    ? `[email]\ntransport = "cloudflare"\nfrom = "${emailFrom}"`
    : '[email]\ntransport = "none"'
}

function render(template: string, output: string) {
  const text = readFileSync(join(here, template), 'utf8').replace(/\$\{([A-Z_]+)\}/g, (_, key) => {
    const value = values[key]
    if (value === undefined) throw new Error(`${template} names unknown setting ${key}`)
    return value
  })
  writeFileSync(join(here, output), text)
}

render('wrangler.template.jsonc', 'wrangler.jsonc')
// Browsers upload to and download from the bucket directly, from the editor's address.
writeFileSync(
  join(here, 'r2-cors.json'),
  `${JSON.stringify(
    {
      rules: [
        {
          allowed: {
            origins: [new URL(values.PUBLIC_URL).origin],
            methods: ['GET', 'PUT', 'HEAD'],
            headers: ['*']
          },
          exposeHeaders: ['ETag', 'Content-Range'],
          maxAgeSeconds: 3600
        }
      ]
    },
    null,
    2
  )}\n`
)
render('openpencil-cloud.template.toml', 'openpencil-cloud.toml')
process.stdout.write(
  `Rendered for ${values.PUBLIC_URL} (Worker ${workerHost}, enrollment ${enrollment}, ` +
    `sign-in: ${compact([emailFrom && 'email', githubClientId && 'github', googleClientId && 'google']).join(', ')})\n`
)
