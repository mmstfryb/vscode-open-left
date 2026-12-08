'use strict';

// 用“手工补丁前的备份 + 手工补丁后的实际文件”验证扩展的补丁逻辑是否完全一致。
// 用法: node test/verify.js <backup-stamp>

const fs = require('fs');
const path = require('path');
const { buildPatchedFiles, isPatched } = require('../patch');

const APP = 'C:\\Program Files\\Microsoft VS Code\\fd90a6deb0\\resources\\app';
const bundle = path.join(APP, 'out', 'vs', 'workbench', 'workbench.desktop.main.js');
const product = path.join(APP, 'product.json');
const stamp = process.argv[2] || '20261208-155107';

const backupBundle = `${bundle}.bak-${stamp}`;
const backupProduct = `${product}.bak-${stamp}`;

const originalBundle = fs.readFileSync(backupBundle);
const originalProductText = fs.readFileSync(backupProduct, 'utf8');
const result = buildPatchedFiles({
  bundleText: originalBundle.toString('utf8'),
  productText: originalProductText,
  originalBundleBuffer: originalBundle
});

const liveBundle = fs.readFileSync(bundle);
const liveProductText = fs.readFileSync(product, 'utf8');

const bundleIdentical = result.patchedBundleBuffer.equals(liveBundle);
const productIdentical = result.patchedProductText === liveProductText;

console.log('patched bundle size:', result.patchedBundleBuffer.length);
console.log('live bundle size   :', liveBundle.length);
console.log('bundle identical   :', bundleIdentical);
console.log('product identical  :', productIdentical);
console.log('new checksum       :', result.newChecksum);
console.log('isPatched(live)    :', isPatched(liveBundle.toString('utf8')));

if (!bundleIdentical || !productIdentical) {
  process.exit(1);
}
console.log('VERIFY OK');
