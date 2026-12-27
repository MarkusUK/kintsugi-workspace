'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif'
}

function attachmentsDir(dataDir = null) {
  const base = dataDir || process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log')
  return path.join(base, 'attachments')
}

function pruneOldAttachments(dir, now = Date.now()) {
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      const full = path.join(dir, entry.name)
      try {
        const st = fs.statSync(full)
        if (now - st.mtimeMs > RETENTION_MS) fs.unlinkSync(full)
      } catch {}
    }
  } catch {}
}

function saveImageAttachment(buffer, { mimeType = 'image/png', filename = '', dataDir = null } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw Error('Empty image upload.')
  if (buffer.length > MAX_IMAGE_BYTES) throw Error('Image is too large (max 15 MB).')
  const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase()
  const ext = MIME_TO_EXT[cleanMime]
  if (!ext) throw Error('Unsupported image type. Use PNG, JPEG, WebP, or GIF.')

  const dir = attachmentsDir(dataDir)
  fs.mkdirSync(dir, { recursive: true })
  pruneOldAttachments(dir)

  const rawStem = path.basename(String(filename || 'screenshot'), path.extname(String(filename || '')))
  const safeStem = rawStem.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'screenshot'
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const rand = crypto.randomBytes(3).toString('hex')
  const finalName = `${stamp}-${safeStem}-${rand}${ext}`
  const fullPath = path.join(dir, finalName)
  fs.writeFileSync(fullPath, buffer)
  return { ok: true, path: fullPath, name: finalName, size: buffer.length }
}

module.exports = { saveImageAttachment, attachmentsDir, MAX_IMAGE_BYTES }
