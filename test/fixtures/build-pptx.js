// 生成测试用的 .pptx 样本 (不依赖 PowerPoint / LibreOffice)
// 用法: node test/fixtures/build-pptx.js
//
// 刻意覆盖: 页序与文件名不一致 (sldIdLst 先引用 slide2)、标题占位符、两级项目符号、
// 表格、图片、演讲者备注、图表 (应给 warning)、空白页 (应跳过)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';

const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
</Types>`;

const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="${R}/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;

// 注意顺序: 封面 → 空白页 → 正文页; 若按文件名排, 正文页会变成第 2 页, 以此验证按 sldIdLst 排页
const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="${P}" xmlns:r="${R}">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId4"/>
    <p:sldId id="257" r:id="rId3"/>
    <p:sldId id="258" r:id="rId2"/>
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`;

const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId2" Type="${R}/slide" Target="slides/slide2.xml"/>
  <Relationship Id="rId3" Type="${R}/slide" Target="slides/slide3.xml"/>
  <Relationship Id="rId4" Type="${R}/slide" Target="slides/slide1.xml"/>
</Relationships>`;

const titleShape = (text, ph = 'ctrTitle') => `
  <p:sp>
    <p:nvSpPr><p:cNvPr id="2" name="标题"/><p:cNvSpPr/><p:nvPr><p:ph type="${ph}"/></p:nvPr></p:nvSpPr>
    <p:spPr/>
    <p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="zh-CN"/><a:t>${text}</a:t></a:r></a:p></p:txBody>
  </p:sp>`;

const bulletPara = (text, lvl) => `
      <a:p><a:pPr lvl="${lvl}"/>${lvl === 0 ? '<a:buChar char="•"/>' : '<a:buChar char="◦"/>'}<a:r><a:t>${text}</a:t></a:r></a:p>`;

const bodyShape = (paras) => `
  <p:sp>
    <p:nvSpPr><p:cNvPr id="3" name="正文"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
    <p:spPr/>
    <p:txBody><a:bodyPr/>${paras.join('')}</p:txBody>
  </p:sp>`;

const cell = (text) => `<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody></a:tc>`;

const tableFrame = `<p:graphicFrame>
    <p:nvGraphicFramePr><p:cNvPr id="4" name="表格"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm/>
    <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
      <a:tbl>
        <a:tblPr/>
        <a:tblGrid><a:gridCol w="3000000"/><a:gridCol w="3000000"/></a:tblGrid>
        <a:tr h="370840">${cell('阶段')}${cell('时间')}</a:tr>
        <a:tr h="370840">${cell('一期')}${cell('Q1')}</a:tr>
        <a:tr h="370840">${cell('二期')}${cell('Q2 / Q3')}</a:tr>
      </a:tbl>
    </a:graphicData></a:graphic>
  </p:graphicFrame>`;

const picFrame = `<p:pic>
    <p:nvPicPr><p:cNvPr id="5" name="图片 1"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
    <p:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
    <p:spPr/>
  </p:pic>`;

const chartFrame = `<p:graphicFrame>
    <p:nvGraphicFramePr><p:cNvPr id="6" name="图表"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm/>
    <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
      <c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/>
    </a:graphicData></a:graphic>
  </p:graphicFrame>`;

const slide = (shapes) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      ${shapes.join('\n')}
    </p:spTree>
  </p:cSld>
</p:sld>`;

// slide1: 封面页 (带备注)
const slide1 = slide([titleShape('产品规划')]);
const slide1Rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdNotes" Type="${R}/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`;

const notes1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="${A}" xmlns:p="${P}">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="备注"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/>
        <a:p><a:r><a:t>开场先讲整体节奏</a:t></a:r></a:p>
        <a:p><a:r><a:t>强调一期的交付边界</a:t></a:r></a:p>
      </p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="3" name="页码"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="2"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:p><a:fld id="{X}" type="slidenum"><a:t>1</a:t></a:fld></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:notes>`;

// slide2: 标题 + 两级列表 + 表格 + 图片 + 图表
const slide2 = slide([
  titleShape('路线图', 'title'),
  bodyShape([
    bulletPara('一期：Word 导入', 0),
    bulletPara('复用 zip 解包', 1),
    bulletPara('二期：PPT 导入', 0)
  ]),
  tableFrame,
  picFrame,
  chartFrame
]);

// slide3: 完全空白, 应被跳过
const slide3 = slide([]);

const slide2Rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg" Type="${R}/image" Target="../media/image1.png"/>
  <Relationship Id="rIdChart" Type="${R}/chart" Target="../charts/chart1.xml"/>
</Relationships>`;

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

const pptx = buildZip([
  { name: '[Content_Types].xml', data: contentTypes },
  { name: '_rels/.rels', data: rootRels },
  { name: 'ppt/presentation.xml', data: presentationXml },
  { name: 'ppt/_rels/presentation.xml.rels', data: presRels },
  { name: 'ppt/slides/slide1.xml', data: slide1 },
  { name: 'ppt/slides/_rels/slide1.xml.rels', data: slide1Rels },
  { name: 'ppt/slides/slide2.xml', data: slide2 },
  { name: 'ppt/slides/_rels/slide2.xml.rels', data: slide2Rels },
  { name: 'ppt/slides/slide3.xml', data: slide3 },
  { name: 'ppt/notesSlides/notesSlide1.xml', data: notes1 },
  { name: 'ppt/media/image1.png', data: PNG }
]);

const out = path.join(__dirname, 'sample.pptx');
fs.writeFileSync(out, pptx);
console.log('已生成', out, pptx.length, 'bytes');
