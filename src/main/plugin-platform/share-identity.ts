import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SHARED_PLUGIN_FORMAT } from '@shared/plugin-sharing'

export interface ShareProof { publicKey: string; signature: string }

function payload(revisionId: string): Buffer {
  // The immutable revision covers the manifest (including its ID), code, views and assets.
  return Buffer.from(SHARED_PLUGIN_FORMAT + '\n' + revisionId)
}

/** Private keys belong to individual local definitions, never to imported manifests or backups. */
export function signSharedRevision(root: string, definition: { id: string; createdAt: string }, revisionId: string): ShareProof {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (!lstatSync(root).isDirectory()) throw new Error('插件分享密钥目录无效。')
  const file = createHash('sha256').update(JSON.stringify([definition.id, definition.createdAt])).digest('hex')
  const path = join(root, file + '.key')
  if (!existsSync(path)) {
    const pair = generateKeyPairSync('ed25519')
    writeFileSync(path, pair.privateKey.export({ format: 'der', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 })
  }
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > 256) throw new Error('插件分享密钥无效。')
  const key = createPrivateKey({ key: readFileSync(path), format: 'der', type: 'pkcs8' })
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('插件分享密钥类型无效。')
  return {
    publicKey: createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64'),
    signature: sign(null, payload(revisionId), key).toString('base64')
  }
}

export function verifyShareProof(raw: unknown, revisionId: string): string {
  const invalid = new Error('分享包来源校验失败，请让原作者重新导出。')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 2 ||
      !('publicKey' in raw) || !('signature' in raw) || typeof raw.publicKey !== 'string' || typeof raw.signature !== 'string' ||
      raw.publicKey.length !== 60 || raw.signature.length !== 88) throw invalid
  try {
    const publicKey = createPublicKey({ key: Buffer.from(raw.publicKey, 'base64'), format: 'der', type: 'spki' })
    const signature = Buffer.from(raw.signature, 'base64')
    if (publicKey.asymmetricKeyType !== 'ed25519' ||
        publicKey.export({ format: 'der', type: 'spki' }).toString('base64') !== raw.publicKey ||
        signature.toString('base64') !== raw.signature || !verify(null, payload(revisionId), publicKey, signature)) throw invalid
    return createHash('sha256').update(raw.publicKey).digest('hex')
  } catch { throw invalid }
}
