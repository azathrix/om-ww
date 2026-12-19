import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const MAX_OMPKG_BYTES = 96 * 1024 * 1024

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes) {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function buildZip(entries) {
  const sorted = [...entries]
    .map(({ name, data }) => ({
      name: name.replace(/\\/g, '/').replace(/^\/+/, ''),
      data: Buffer.isBuffer(data) ? data : Buffer.from(data),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  const localParts = []
  const centralParts = []
  let offset = 0

  for (const item of sorted) {
    const nameBytes = Buffer.from(item.name, 'utf8')
    const raw = item.data
    const deflated = deflateRawSync(raw, { level: 9 })
    const useDeflate = deflated.length < raw.length
    const method = useDeflate ? 8 : 0
    const body = useDeflate ? deflated : raw
    const checksum = crc32(raw)
    const flags = 0x0800

    const local = Buffer.alloc(30 + nameBytes.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    nameBytes.copy(local, 30)
    localParts.push(local, body)

    const central = Buffer.alloc(46 + nameBytes.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBytes.copy(central, 46)
    centralParts.push(central)
    offset += local.length + body.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(sorted.length, 8)
  eocd.writeUInt16LE(sorted.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, centralDir, eocd])
}

function collectFiles(rootDir, rel = '') {
  const full = rel ? join(rootDir, rel) : rootDir
  const out = []
  for (const dirent of readdirSync(full, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const childRel = rel ? `${rel}/${dirent.name}` : dirent.name
    if (dirent.isDirectory()) {
      out.push(...collectFiles(rootDir, childRel))
    } else if (dirent.isFile()) {
      out.push({ name: childRel, data: readFileSync(join(rootDir, childRel)) })
    }
  }
  return out
}

const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)

const outDir = process.argv.find(a => a.startsWith('--out-dir='))?.slice('--out-dir='.length) ?? 'dist'
const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'))
if (!manifest.gameId || !manifest.version || !manifest.name) {
  throw new Error('manifest.json 缺少 gameId/name/version')
}
const releaseBase = process.argv.find(a => a.startsWith('--release-base-url='))?.slice('--release-base-url='.length).replace(/\/+$/, '')
  ?? `https://github.com/azathrix/om-ww/releases/download/v${manifest.version}`

const files = [
  { name: 'manifest.json', data: readFileSync('manifest.json') },
  ...collectFiles('scripts').map(f => ({ name: `scripts/${f.name}`, data: f.data })),
  ...(existsSync('assets') ? collectFiles('assets').map(f => ({ name: `assets/${f.name}`, data: f.data })) : []),
]
const bytes = buildZip(files)
if (bytes.length > MAX_OMPKG_BYTES) throw new Error('插件包超过 96 MiB 上限')

const sha256 = createHash('sha256').update(bytes).digest('hex')
const filename = `${manifest.gameId}-${manifest.version}.ompkg`
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, filename), bytes)

const registryDir = 'registry'
mkdirSync(registryDir, { recursive: true })
const prev = existsSync(join(registryDir, 'index.json')) ? JSON.parse(readFileSync(join(registryDir, 'index.json'), 'utf8')) : null
const prevEntry = prev?.plugins?.find(p => p.id === manifest.gameId)
const coverSha = process.argv.find(a => a.startsWith('--cover-sha256='))?.slice('--cover-sha256='.length) ?? prevEntry?.coverSha256
const iconSha = process.argv.find(a => a.startsWith('--icon-sha256='))?.slice('--icon-sha256='.length) ?? prevEntry?.iconSha256

const index = {
  protocol: 2,
  plugins: [
    {
      id: manifest.gameId,
      name: manifest.name,
      version: manifest.version,
      notes: manifest.releaseNotes || manifest.description || '',
      kind: 'lua-pack',
      minEngineVersion: manifest.minEngineVersion,
      taskId: manifest.taskId,
      sha256,
      assetUrl: `${releaseBase}/${filename}`,
      ...(Array.isArray(manifest.dependencies) && manifest.dependencies.length ? { dependencies: manifest.dependencies } : {}),
      ...(coverSha ? { coverSha256: coverSha } : {}),
      ...(iconSha ? { iconSha256: iconSha } : {}),
    },
  ],
}
writeFileSync(join(registryDir, 'index.json'), JSON.stringify(index, null, 2) + '\n')
console.log(JSON.stringify({ filename, bytes: bytes.length, sha256, assetUrl: index.plugins[0].assetUrl }))
