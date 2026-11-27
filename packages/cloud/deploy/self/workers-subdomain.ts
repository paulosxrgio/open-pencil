// Prints the Cloudflare account's workers.dev subdomain, which the relay's address is under.
// Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID; prints nothing else.
import * as v from 'valibot'

import { DEADLINE_MS } from '@open-pencil/std/timing'

const answerSchema = v.object({
  result: v.object({ subdomain: v.pipe(v.string(), v.minLength(1)) })
})

const token = process.env.CLOUDFLARE_API_TOKEN
const account = process.env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID')
const response = await fetch(
  `https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`,
  {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(DEADLINE_MS.request)
  }
)
if (!response.ok)
  throw new Error(`Cloudflare answered ${response.status} for the workers.dev subdomain`)
const answer = v.safeParse(answerSchema, await response.json())
if (!answer.success)
  throw new Error('The account has no workers.dev subdomain; open Workers once in the dashboard')
process.stdout.write(`subdomain=${answer.output.result.subdomain}\n`)
