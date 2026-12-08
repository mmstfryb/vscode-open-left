'use strict';

const crypto = require('crypto');

const CHECKSUM_KEY = 'vs/workbench/workbench.desktop.main.js';
const CS_PATCH_MARKER = 'v==="left"?2:3';
const OLD_CS_PREFIX = 'function CS(s){return s.getValue(';

// 每条规则：old 必须出现 count 次，否则视为 VS Code 版本不匹配并中止。
const REPLACEMENTS = [
  {
    label: 'direction helper',
    old: 'function CS(s){return s.getValue("workbench.editor.openSideBySideDirection")==="down"?1:3}',
    next: 'function CS(s){let v=s.getValue("workbench.editor.openSideBySideDirection");return v==="down"?1:v==="left"?2:3}',
    count: 1
  },
  {
    label: 'part options validation',
    old: 'openSideBySideDirection:new mM(Jd.openSideBySideDirection,["right","down"])',
    next: 'openSideBySideDirection:new mM(Jd.openSideBySideDirection,["right","down","left"])',
    count: 1
  },
  {
    label: 'settings schema',
    old: '"workbench.editor.openSideBySideDirection":{type:"string",enum:["right","down"],default:"right"',
    next: '"workbench.editor.openSideBySideDirection":{type:"string",enum:["right","down","left"],default:"right"',
    count: 1
  },
  {
    label: 'merge direction',
    old: 'this.partOptions.openSideBySideDirection==="right"?3:1',
    next: 'this.partOptions.openSideBySideDirection==="right"?3:this.partOptions.openSideBySideDirection==="left"?2:1',
    count: 1
  },
  {
    label: 'orthogonal split',
    old: 'getDirection(o){return CS(o)===3?1:3}',
    next: 'getDirection(o){return CS(o)===1?3:1}',
    count: 1
  },
  {
    label: 'drag overlay',
    old: 'this.groupView.groupsView.partOptions.openSideBySideDirection==="right"',
    next: 'this.groupView.groupsView.partOptions.openSideBySideDirection!=="down"',
    count: 1
  },
  {
    label: 'quick open icons',
    old: 'this.configuration.openSideBySideDirection==="right"',
    next: 'this.configuration.openSideBySideDirection!=="down"',
    count: 2
  },
  {
    label: 'symbol quick open icons',
    old: 'g==="right"',
    next: 'g!=="down"',
    count: 2
  },
  {
    label: 'quick open icons 2',
    old: 'S==="right"',
    next: 'S!=="down"',
    count: 2
  }
];

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

function sha256Base64(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('base64').replace(/=+$/, '');
}

function isPatched(bundleText) {
  return bundleText.includes(CS_PATCH_MARKER) && !bundleText.includes(OLD_CS_PREFIX);
}

function buildPatchedFiles({ bundleText, productText, originalBundleBuffer }) {
  let patchedText = bundleText;

  for (const r of REPLACEMENTS) {
    const found = countOccurrences(patchedText, r.old);
    if (found !== r.count) {
      const err = new Error(
        `当前 VS Code 版本与补丁规则不匹配（${r.label}）：期望 ${r.count} 处，实际 ${found} 处。`
      );
      err.code = 'PATCH_PATTERN_MISMATCH';
      throw err;
    }
    patchedText = patchedText.split(r.old).join(r.next);
  }

  if (!patchedText.includes(CS_PATCH_MARKER)) {
    throw new Error('补丁自检失败：CS 标记缺失。');
  }
  if (patchedText.includes(OLD_CS_PREFIX)) {
    throw new Error('补丁自检失败：旧 CS 函数仍存在。');
  }
  const remainingDirectionChecks = countOccurrences(patchedText, 'openSideBySideDirection==="right"');
  if (remainingDirectionChecks !== 1) {
    throw new Error(`补丁自检失败：方向检查数量异常（${remainingDirectionChecks}）。`);
  }

  let productJson;
  try {
    productJson = JSON.parse(productText);
  } catch (e) {
    throw new Error('product.json 不是合法 JSON：' + e.message);
  }

  const storedChecksum = productJson.checksums && productJson.checksums[CHECKSUM_KEY];
  if (!storedChecksum) {
    throw new Error(`product.json 中缺少 ${CHECKSUM_KEY} 的校验和。`);
  }

  const originalBuffer = originalBundleBuffer || Buffer.from(bundleText, 'utf8');
  const currentChecksum = sha256Base64(originalBuffer);
  if (storedChecksum !== currentChecksum) {
    const err = new Error(
      'product.json 校验和与当前文件不一致，可能已被其他工具修改。\n' +
      `期望: ${storedChecksum}\n实际: ${currentChecksum}`
    );
    err.code = 'CHECKSUM_MISMATCH';
    throw err;
  }

  const patchedBundleBuffer = Buffer.from(patchedText, 'utf8');
  const newChecksum = sha256Base64(patchedBundleBuffer);

  if (countOccurrences(productText, storedChecksum) !== 1) {
    throw new Error('product.json 中校验和字符串出现次数异常。');
  }
  const patchedProductText = productText.replace(storedChecksum, newChecksum);
  try {
    JSON.parse(patchedProductText);
  } catch (e) {
    throw new Error('修改后的 product.json 不是合法 JSON：' + e.message);
  }

  return { patchedBundleBuffer, patchedProductText, newChecksum, storedChecksum };
}

module.exports = {
  CHECKSUM_KEY,
  CS_PATCH_MARKER,
  REPLACEMENTS,
  countOccurrences,
  sha256Base64,
  isPatched,
  buildPatchedFiles
};
