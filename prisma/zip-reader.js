/**
 * 极简 zip 读取器（导入与 Office 转换共用）
 *
 * 只做一件事: 从 Buffer 里按中央目录读出 [{ name, data }]。
 * 不引入 zip 依赖的原因: 需要的能力只有 store/deflate 两种方法 + 文件名编码兜底,
 * 顺便能自己处理 Windows 资源管理器压出来的 GBK 文件名（中文文件夹名很常见）。
 */
const zlib = require('zlib');
const { badRequest } = require('./errors');

const MAX_ENTRIES = 5000;
const MAX_UNCOMPRESSED = 80 * 1024 * 1024;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;

function findEocd(buf) {
  const start = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= start; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

/**
 * zip 里的文件名编码: 规范说"不标 UTF-8 就是 CP437", 但实际上 Windows 资源管理器
 * 压缩中文名时用的是本地代码页 (GBK) 且不置 UTF-8 标志位, 所以这里按
 * "声明 UTF-8 → 试 UTF-8 → 退回 GBK" 三层来, 中文文件夹名才不会变乱码
 */
function decodeZipName(bytes, flags) {
  if (flags & 0x800) return bytes.toString('utf8');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    try {
      return new TextDecoder('gbk').decode(bytes);
    } catch (e2) {
      return bytes.toString('latin1');
    }
  }
}

function isZipBuffer(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 4
    && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05);
}

/** 读 zip 中央目录, 返回 [{ name, data }]; 目录项/不支持项直接跳过 */
function readZipEntries(buffer) {
  if (!isZipBuffer(buffer) || buffer.length < 22) throw badRequest('不是有效的 zip 文件');
  const eocd = findEocd(buffer);
  if (eocd < 0) throw badRequest('zip 文件已损坏或使用了不支持的 zip64 格式');

  const total = buffer.readUInt16LE(eocd + 10);
  let p = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  let totalBytes = 0;

  for (let i = 0; i < total; i += 1) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) break;

    const flags = buffer.readUInt16LE(p + 8);
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const uncompSize = buffer.readUInt32LE(p + 24);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const localOffset = buffer.readUInt32LE(p + 42);
    const name = decodeZipName(buffer.slice(p + 46, p + 46 + nameLen), flags);
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    // zip64 的三个字段都是 0xFFFFFFFF, 这里不支持 (单个文件 >4GB 的场景)
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) continue;
    if (uncompSize > MAX_ENTRY_BYTES || compSize > MAX_ENTRY_BYTES) continue;
    if (localOffset + 30 > buffer.length) continue;

    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buffer.length) continue;

    const raw = buffer.slice(dataStart, dataEnd);
    let data = null;
    if (method === 0) {
      data = raw;
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES });
      } catch (e) {
        continue;
      }
    } else {
      continue; // bzip2/lzma 等格式不支持, 静默跳过
    }

    totalBytes += data.length;
    if (totalBytes > MAX_UNCOMPRESSED) throw badRequest('压缩包解压后体积过大, 请分批导入');
    entries.push({ name: name.replace(/\\/g, '/'), data });
    if (entries.length >= MAX_ENTRIES) break;
  }
  return entries;
}

/** 把 entries 变成 name → data 的 Map, Office 转换器按固定路径取部件 */
function entriesToMap(entries) {
  const map = new Map();
  for (const entry of entries) map.set(entry.name, entry.data);
  return map;
}

module.exports = {
  MAX_ENTRIES,
  MAX_UNCOMPRESSED,
  MAX_ENTRY_BYTES,
  findEocd,
  decodeZipName,
  isZipBuffer,
  readZipEntries,
  entriesToMap
};
