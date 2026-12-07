// 生成测试用的 .docx 样本 (不依赖 Word / LibreOffice)
// 用法: node test/fixtures/build-docx.js
//
// docx = zip + OOXML, 最小可用结构需要:
//   [Content_Types].xml / _rels/.rels / word/document.xml
//   + word/styles.xml (标题样式) / word/numbering.xml (列表) / word/media (图片)
// 这份样本刻意覆盖: 标题 1/2、加粗、无序列表两级、表格、图片
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';

const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`;

const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="${R}/styles" Target="styles.xml"/>
  <Relationship Id="rIdNum" Type="${R}/numbering" Target="numbering.xml"/>
  <Relationship Id="rIdImg1" Type="${R}/image" Target="media/image1.png"/>
</Relationships>`;

const stylesXml = (id, name) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W}">
  <w:style w:type="paragraph" w:styleId="${id}">
    <w:name w:val="${name}"/>
    <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="32"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:pPr><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="26"/></w:rPr>
  </w:style>
</w:styles>`;

const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="${W}">
  <w:abstractNum w:abstractNumId="0">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`;

const para = (text, { style, bold, numLevel } = {}) => {
  const pPr = [];
  if (style) pPr.push(`<w:pStyle w:val="${style}"/>`);
  if (numLevel !== undefined) {
    pPr.push(`<w:numPr><w:ilvl w:val="${numLevel}"/><w:numId w:val="1"/></w:numPr>`);
  }
  const rPr = bold ? '<w:rPr><w:b/></w:rPr>' : '';
  return `<w:p>${pPr.length ? `<w:pPr>${pPr.join('')}</w:pPr>` : ''}<w:r>${rPr}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
};

const cell = (text) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
const row = (...cells) => `<w:tr>${cells.map(cell).join('')}</w:tr>`;

const imagePara = `<w:p><w:r><w:drawing>
  <wp:inline>
    <wp:extent cx="952500" cy="952500"/>
    <wp:docPr id="1" name="图片 1"/>
    <a:graphic xmlns:a="${A}">
      <a:graphicData uri="${PIC}">
        <pic:pic xmlns:pic="${PIC}">
          <pic:nvPicPr><pic:cNvPr id="1" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr>
          <pic:blipFill><a:blip r:embed="rIdImg1"/></pic:blipFill>
          <pic:spPr><a:xfrm/><a:prstGeom prst="rect"/></pic:spPr>
        </pic:pic>
      </a:graphicData>
    </a:graphic>
  </wp:inline>
</w:drawing></w:r></w:p>`;

const documentXml = (headingId) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${WP}">
  <w:body>
    ${para('技术方案设计', { style: headingId })}
    ${para('这是一段普通正文，其中包含', {})}
    ${para('加粗的关键结论', { bold: true })}
    ${para('第一项', { numLevel: 0 })}
    ${para('第一项的子项', { numLevel: 1 })}
    ${para('第二项', { numLevel: 0 })}
    ${para('接口约定', { style: 'Heading2' })}
    <w:tbl>
      ${row('字段', '类型')}
      ${row('id', 'integer')}
      ${row('title', 'string')}
    </w:tbl>
    ${imagePara}
    ${para('结尾一段。')}
  </w:body>
</w:document>`;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function buildZip(items) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const item of items) {
    const name = Buffer.from(item.name, 'utf8');
    const raw = Buffer.isBuffer(item.data) ? item.data : Buffer.from(item.data, 'utf8');
    const body = zlib.deflateRawSync(raw);
    const crc = zlib.crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + body.length;
  }
  const localPart = Buffer.concat(locals);
  const centralPart = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(items.length, 8);
  eocd.writeUInt16LE(items.length, 10);
  eocd.writeUInt32LE(centralPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  return Buffer.concat([localPart, centralPart, eocd]);
}

function makeDocx(headingStyleId, headingStyleName) {
  return buildZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: documentXml(headingStyleId) },
    { name: 'word/_rels/document.xml.rels', data: docRels },
    { name: 'word/styles.xml', data: stylesXml(headingStyleId, headingStyleName) },
    { name: 'word/numbering.xml', data: numbering },
    { name: 'word/media/image1.png', data: PNG }
  ]);
}

// 英文样式 id: 常规 Word / mammoth 默认映射
const docx = makeDocx('Heading1', 'heading 1');
const out = path.join(__dirname, 'sample.docx');
fs.writeFileSync(out, docx);

// 中文 Word: styleId 常常是 "1", 样式名是「标题 1」, 用来验证自定义 styleMap
const cnDocx = makeDocx('1', '标题 1');
const cnOut = path.join(__dirname, 'sample-cn.docx');
fs.writeFileSync(cnOut, cnDocx);
console.log('已生成', out, docx.length, 'bytes');
console.log('已生成', cnOut, cnDocx.length, 'bytes');
