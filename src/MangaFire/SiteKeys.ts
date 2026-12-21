/**
 * SPDX-License-Identifier: Apache-2.0
 * Adapted from the readKeys method of keiyoushi/extensions-source VrfSigner.kt.
 * Changed: the website script runs with inert browser stand-ins instead of a WebView.
 * Attribution and license: src/MangaFire/includes/licenses/.
 */
import { base64Bytes } from '../shared/Base64'

export interface SiteKeys { prefix: string; sign: Uint8Array; data: Uint8Array }

export function mangaFireScriptUrl(html: string): string {
  const url = /https:\/\/[a-z0-9.-]+\.mfcdn\.nl\/[^"]+\/polyfill-[^"]+\.js/i.exec(html)?.[0]
  if (!url) throw new Error('MangaFire signing script was not found. The website layout has changed.')
  return url
}

/** The website rebuilds this script daily with new keys, so they are read as it hands them to the browser. */
export async function mangaFireSiteKeys(script: string): Promise<SiteKeys> {
  const keys: Record<string, Uint8Array> = {}
  const browser = browserStandIns((algorithm, key) => { keys[algorithm] = key })
  const helper = /^import\{[\w$]+ as ([\w$]+)\}from"[^"]+";/.exec(script)
  const exported = /export\{([^{}]+)\};?\s*$/.exec(script)
  if (!helper || !exported) throw new Error('Unsupported MangaFire signing script format')
  const names = exported[1].split(',').map(name => name.trim().split(' ')[0])
  const body = `"use strict";${script.slice(helper[0].length, exported.index)};return[${names.join(',')}]`
  const site: unknown[] = new Function(helper[1], ...Object.keys(browser), body)(() => ({}), ...Object.values(browser))
  const signer = site.find((value): value is Signer => typeof value === 'function' && value.length === 2)
  if (!signer) throw new Error('MangaFire signing function was not found')
  const { url } = await signer({ url: 'https://mangafire.to/api/v2/me', headers: {} }, config => config.url)
  const prefix = /[?&]vrf=([\w-]+)\./.exec(url)?.[1]
  const sign = keys.HMAC, data = keys['AES-GCM']
  if (!prefix || sign?.length !== 32 || data?.length !== 32) throw new Error('MangaFire signing keys were not found')
  return { prefix, sign, data }
}

interface SignedRequest { url: string; headers: Record<string, string> }
type Signer = (request: SignedRequest, resolveUrl: (request: SignedRequest) => string) => Promise<SignedRequest>

/** Only what the script touches. The signature it computes is discarded, so most results are placeholders. */
function browserStandIns(onKey: (algorithm: string, key: Uint8Array) => void): Record<string, unknown> {
  const location = { origin: 'https://mangafire.to', hostname: 'mangafire.to', href: 'https://mangafire.to/' }
  const browser: Record<string, unknown> = {
    location,
    document: { querySelector: () => null, addEventListener: () => undefined },
    // The script decodes its own strings with this value.
    navigator: { appCodeName: 'Mozilla' },
    URL: class { origin = location.origin; pathname = '/api/v2/me'; search = '' },
    TextEncoder: class { encode() { return new Uint8Array(1) } },
    atob: (value: string) => String.fromCharCode(...base64Bytes(value)),
    btoa: () => 'A'.repeat(44),
    crypto: { subtle: {
      importKey: async (_format: string, key: Uint8Array, algorithm: string | { name: string }) => {
        onKey(typeof algorithm === 'string' ? algorithm : algorithm.name, new Uint8Array(key))
        return {}
      },
      sign: async () => new ArrayBuffer(32)
    } },
    // Names the script mentions without using. Undeclared names would throw.
    URLSearchParams: undefined, FormData: undefined, Blob: undefined, XMLHttpRequest: undefined, fetch: undefined,
    // Hides the name only. This is not a sandbox.
    App: undefined
  }
  browser.globalThis = browser.window = browser.self = browser
  return browser
}
