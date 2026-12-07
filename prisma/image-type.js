// 图片魔数识别: 不信任客户端给的 mimetype/扩展名, 只看文件头
// 上传与 Markdown 导入共用, 保证"能不能存成图片"只有一套判断

const IMAGE_SIGNATURES = [
  { ext: '.png', mime: 'image/png', test: b => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a },
  { ext: '.jpg', mime: 'image/jpeg', test: b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: '.gif', mime: 'image/gif', test: b => b.length >= 6 && (b.toString('ascii', 0, 6) === 'GIF87a' || b.toString('ascii', 0, 6) === 'GIF89a') },
  { ext: '.webp', mime: 'image/webp', test: b => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  { ext: '.bmp', mime: 'image/bmp', test: b => b.length >= 2 && b.toString('ascii', 0, 2) === 'BM' },
  { ext: '.ico', mime: 'image/x-icon', test: b => b.length >= 4 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00 }
];

function detectImageExt(buffer) {
  if (!buffer || buffer.length < 12) return null;
  const hit = IMAGE_SIGNATURES.find(sig => sig.test(buffer));
  return hit ? hit.ext : null;
}

function detectImageMeta(buffer) {
  const ext = detectImageExt(buffer);
  if (!ext) return null;
  const sig = IMAGE_SIGNATURES.find(s => s.ext === ext);
  return { ext, mime: sig.mime };
}

module.exports = { IMAGE_SIGNATURES, detectImageExt, detectImageMeta };
