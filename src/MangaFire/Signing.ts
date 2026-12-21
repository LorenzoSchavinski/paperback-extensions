/**
 * SPDX-License-Identifier: Apache-2.0
 * Adapted from keiyoushi/extensions-source VrfSigner.kt.
 * Changed: portable TypeScript with bundled cryptography.
 * Attribution and license: src/MangaFire/includes/licenses/.
 */
import { gcm } from '@noble/ciphers/aes'
import { hmac } from '@noble/hashes/hmac'
import { sha256 } from '@noble/hashes/sha2'
import { inflateSync, strFromU8, strToU8 } from 'fflate'
import { base64Url } from '../shared/Base64'
import { SiteKeys } from './SiteKeys'

const periodSeconds = 600
const signatureBytes = 12
const ivBytes = 12

export function mangaFireApiUrl(path: string, parameters: Record<string, string | number>, keys: SiteKeys): string {
  if (!/^\/(?:titles(?:\/[a-z0-9]+(?:\/chapters)?)?|chapters\/[a-z0-9]+|filter-options)$/i.test(path)) throw new Error('Invalid MangaFire API path')
  const query = Object.entries(parameters).map(([key, value]) => `${encoded(key)}=${encoded(value)}`).join('&')
  const target = `/api/v2${path}${query ? '?' + query : ''}`
  const period = Math.floor(Date.now() / 1000 / periodSeconds).toString(36)
  const signature = hmac(sha256, keys.sign, strToU8(`${period}\n${target}`)).subarray(0, signatureBytes)
  return `https://mangafire.to${target}${query ? '&' : '?'}vrf=${keys.prefix}.${period}.${base64Url(signature)}`
}

/** The signature covers the exact sent text, so nothing may be left for the network layer to escape. */
function encoded(value: string | number): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, character => '%' + character.charCodeAt(0).toString(16).toUpperCase())
}

/** Encrypted bodies are an initialization vector followed by AES-GCM over raw deflate. */
export function mangaFireDecrypted(body: Uint8Array, keys: SiteKeys): string {
  return strFromU8(inflateSync(gcm(keys.data, body.subarray(0, ivBytes)).decrypt(body.subarray(ivBytes))))
}
