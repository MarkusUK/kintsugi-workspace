'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const MAX_VIDEO_BYTES = 50 * 1024 * 1024
const MAX_ATTACHMENT_BYTES = Math.max(MAX_IMAGE_BYTES, MAX_VIDEO_BYTES)
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const MIME_TO_INFO = {
  'image/png': { kind: 'image', ext: '.png', maxBytes: MAX_IMAGE_BYTES },
  'image/jpeg': { kind: 'image', ext: '.jpg', maxBytes: MAX_IMAGE_BYTES },
  'image/jpg': { kind: 'image', ext: '.jpg', maxBytes: MAX_IMAGE_BYTES },
  'image/webp': { kind: 'image', ext: '.webp', maxBytes: MAX_IMAGE_BYTES },
  'image/gif': { kind: 'image', ext: '.gif', maxBytes: MAX_IMAGE_BYTES },
  'video/mp4': { kind: 'video', ext: '.mp4', maxBytes: MAX_VIDEO_BYTES },
  'video/x-m4v': { kind: 'video', ext: '.mp4', maxBytes: MAX_VIDEO_BYTES },
  'video/quicktime': { kind: 'video', ext: '.mov', maxBytes: MAX_VIDEO_BYTES },
  'video/webm': { kind: 'video', ext: '.webm', maxBytes: MAX_VIDEO_BYTES }
}
const QUICKTIME_ATOMS = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'])

function cleanMimeType(mimeType = '') {
  return String(mimeType || '').split(';')[0].trim().toLowerCase()
}

function attachmentLimitForMime(mimeType = '') {
  const clean = cleanMimeType(mimeType)
  if (MIME_TO_INFO[clean]) return MIME_TO_INFO[clean].maxBytes
  return clean.startsWith('video/') ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES
}

function attachmentsDir(dataDir = null) {
  const base = dataDir || process.env.KINTSUGI_DATA_DIR || path.join(os.homedir(), '.kintsugi-log')
  return path.join(base, 'attachments')
}

let lastPruneAt = 0
function pruneOldAttachments(dir, now = Date.now()) {
  if (now - lastPruneAt < 60 * 60 * 1000) return
  lastPruneAt = now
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

function detectAttachmentMedia(buf, cleanMime = '') {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { kind: 'image', ext: '.png' }
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { kind: 'image', ext: '.jpg' }
  }
  if (buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a')) {
    return { kind: 'image', ext: '.gif' }
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { kind: 'image', ext: '.webp' }
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii')
    return { kind: 'video', ext: brand === 'qt  ' ? '.mov' : '.mp4' }
  }
  if (cleanMime === 'video/quicktime' && buf.length >= 8) {
    const atomSize = buf.readUInt32BE(0)
    const atomType = buf.subarray(4, 8).toString('ascii')
    if ((atomSize === 0 || atomSize === 1 || atomSize >= 8) && QUICKTIME_ATOMS.has(atomType)) {
      return { kind: 'video', ext: '.mov' }
    }
  }
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { kind: 'video', ext: '.webm' }
  }
  return null
}

function saveAttachment(buffer, { mimeType = 'image/png', filename = '', dataDir = null } = {}) {
  const cleanMime = cleanMimeType(mimeType)
  const isVideoHint = cleanMime.startsWith('video/')
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw Error(isVideoHint ? 'Empty video upload.' : 'Empty image upload.')
  }
  const mimeInfo = MIME_TO_INFO[cleanMime]
  if (!mimeInfo) {
    throw Error('Unsupported file type. Use PNG, JPEG, WebP, GIF, MP4, MOV, or WebM.')
  }
  if (buffer.length > mimeInfo.maxBytes) {
    const maxMb = Math.round(mimeInfo.maxBytes / (1024 * 1024))
    throw Error(`${mimeInfo.kind === 'video' ? 'Video' : 'Image'} is too large (max ${maxMb} MB).`)
  }
  const detected = detectAttachmentMedia(buffer, cleanMime)
  if (!detected || detected.kind !== mimeInfo.kind) {
    throw Error(mimeInfo.kind === 'video'
      ? 'Invalid video file content. Upload a valid MP4, MOV, or WebM video.'
      : 'Invalid image file content. Upload a valid PNG, JPEG, WebP, or GIF.')
  }
  const ext = detected.ext
  const defaultStem = mimeInfo.kind === 'video' ? 'clip' : 'screenshot'

  const dir = attachmentsDir(dataDir)
  fs.mkdirSync(dir, { recursive: true })
  pruneOldAttachments(dir)

  const rawStem = path.basename(String(filename || defaultStem), path.extname(String(filename || '')))
  const safeStem = rawStem.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || defaultStem
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const rand = crypto.randomBytes(3).toString('hex')
  const finalName = `${stamp}-${safeStem}-${rand}${ext}`
  const fullPath = path.join(dir, finalName)
  fs.writeFileSync(fullPath, buffer)
  return { ok: true, kind: mimeInfo.kind, path: fullPath, name: finalName, size: buffer.length }
}

module.exports = {
  saveAttachment,
  saveImageAttachment: saveAttachment,
  attachmentsDir,
  attachmentLimitForMime,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MAX_ATTACHMENT_BYTES
}
