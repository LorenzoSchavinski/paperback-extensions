const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Paperback does not guarantee atob. */
export function base64Bytes(value: string): Uint8Array {
  const encoded = value.replace(/[\t\n\f\r ]/g, '')
  const input = encoded.replace(/=+$/, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || input.length % 4 === 1 ||
    (encoded.length !== input.length && encoded.length % 4 !== 0)) throw new Error('Invalid base64 data')
  const bytes = new Uint8Array(Math.floor(input.length * 6 / 8))
  let bits = 0, count = 0, position = 0
  for (const character of input) {
    bits = (bits << 6) | alphabet.indexOf(character)
    count += 6
    if (count >= 8) { count -= 8; bytes[position++] = (bits >>> count) & 255 }
  }
  return bytes
}

/** Unpadded, URL safe output. */
export function base64Url(bytes: Uint8Array): string {
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const value = (bytes[index] << 16) | ((bytes[index + 1] || 0) << 8) | (bytes[index + 2] || 0)
    const length = Math.min(4, bytes.length - index + 1)
    for (let digit = 0; digit < length; digit++) output += alphabet[(value >>> (18 - digit * 6)) & 63]
  }
  return output.replace(/\+/g, '-').replace(/\//g, '_')
}
