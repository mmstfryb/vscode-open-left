'use strict';

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const {
  CHECKSUM_KEY,
  isPatched,
  sha256Base64,
  buildPatchedFiles
} = require('./patch');

const STATE_KEY = 'vscodeOpenLeft.patch';
const CONFIG_SECTION = 'vscodeOpenLeft';
const DIRECTION_SETTING = 'workbench.editor.openSideBySideDirection';
const RELOAD_COMMAND = 'workbench.action.reloadWindow';

function paths() {
  const appRoot = vscode.env.appRoot;
  return {
    appRoot,
    bundle: path.join(appRoot, 'out', 'vs', 'workbench', 'workbench.desktop.main.js'),
    product: path.join(appRoot, 'product.json')
  };
}

function log(out, message) {
  out.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
}

function ensureWritable(file) {
  const fd = fs.openSync(file, 'r+');
  fs.closeSync(fd);
}

function inspectedDirection() {
  return vscode.workspace.getConfiguration().inspect(DIRECTION_SETTING) || {};
}

function currentDirectionValue() {
  return vscode.workspace.getConfiguration().get(DIRECTION_SETTING);
}

function previousDirectionToRestore() {
  const info = inspectedDirection();
  let current;
  if (info.globalValue !== undefined) {
    current = info.globalValue;
  } else if (info.workspaceValue !== undefined) {
    current = info.workspaceValue;
  } else if (info.workspaceFolderValue !== undefined) {
    current = info.workspaceFolderValue;
  }
  if (current === 'right' || current === 'down') {
    return current;
  }
  return 'right';
}

async function setDirection(value) {
  await vscode.workspace
    .getConfiguration()
    .update(DIRECTION_SETTING, value, vscode.ConfigurationTarget.Global);
}

function friendlyWriteError(err) {
  if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
    return new Error(
      '没有写入 VS Code 安装目录的权限。请以管理员身份运行 VS Code（右键 → 以管理员身份运行），' +
      '或把 VS Code 安装到用户可写目录后再试。'
    );
  }
  return err;
}

function discoverBackups(bundlePath, productPath) {
  // 1) 扩展自己维护的固定备份
  const managedBundle = `${bundlePath}.open-left-backup`;
  const managedProduct = `${productPath}.open-left-backup`;
  if (fs.existsSync(managedBundle) && fs.existsSync(managedProduct)) {
    return { bundle: managedBundle, product: managedProduct, source: '扩展备份' };
  }

  // 2) 手工/旧版本留下的时间戳备份：xxx.bak-<stamp> 成对存在
  const bundleDir = path.dirname(bundlePath);
  const productDir = path.dirname(productPath);
  const bundleName = path.basename(bundlePath);
  const productName = path.basename(productPath);
  const prefix = `${bundleName}.bak-`;

  let candidates = [];
  try {
    candidates = fs
      .readdirSync(bundleDir)
      .filter((name) => name.startsWith(prefix))
      .map((name) => {
        const stamp = name.slice(prefix.length);
        const candidateBundle = path.join(bundleDir, name);
        const candidateProduct = path.join(productDir, `${productName}.bak-${stamp}`);
        if (!fs.existsSync(candidateProduct)) {
          return null;
        }
        let mtime = 0;
        try {
          mtime = fs.statSync(candidateBundle).mtimeMs;
        } catch (e) {
          // ignore
        }
        return { bundle: candidateBundle, product: candidateProduct, source: `时间戳备份 ${stamp}`, mtime };
      })
      .filter(Boolean);
  } catch (e) {
    return null;
  }

  candidates.sort((a, b) => b.mtime - a.mtime);
  return candidates[0] || null;
}

async function applyPatch(context, out) {
  try {
    if (vscode.env.uiKind !== vscode.UIKind.Desktop) {
      throw new Error('此扩展只支持桌面版 VS Code。');
    }

    const { appRoot, bundle, product } = paths();
    log(out, `尝试打补丁。appRoot=${appRoot}`);
    if (!fs.existsSync(bundle) || !fs.existsSync(product)) {
      throw new Error(`找不到 VS Code 程序文件：\n${bundle}\n${product}`);
    }

    const originalBundle = fs.readFileSync(bundle);
    const originalProduct = fs.readFileSync(product);
    const bundleText = originalBundle.toString('utf8');
    const productText = originalProduct.toString('utf8');

    if (isPatched(bundleText)) {
      vscode.window.showInformationMessage('Open-Left 补丁已经应用，无需重复操作。');
      if (!context.globalState.get(STATE_KEY)) {
        await context.globalState.update(STATE_KEY, {
          applied: true,
          adopted: true,
          version: vscode.version,
          bundlePath: bundle,
          productPath: product,
          patchedAt: new Date().toISOString()
        });
      }
      return;
    }

    const confirm = await vscode.window.showWarningMessage(
      'Open-Left 将修改 VS Code 安装目录中的两个文件：\n' +
        `- ${bundle}\n- ${product}\n\n` +
        '修改前会自动备份；修改后需要重载窗口。继续？',
      { modal: true },
      '继续'
    );
    if (confirm !== '继续') {
      return;
    }

    ensureWritable(bundle);
    ensureWritable(product);

    const result = buildPatchedFiles({
      bundleText,
      productText,
      originalBundleBuffer: originalBundle
    });

    const backupBundle = `${bundle}.open-left-backup`;
    const backupProduct = `${product}.open-left-backup`;
    fs.writeFileSync(backupBundle, originalBundle);
    fs.writeFileSync(backupProduct, originalProduct);

    try {
      fs.writeFileSync(bundle, result.patchedBundleBuffer);
      fs.writeFileSync(product, Buffer.from(result.patchedProductText, 'utf8'));
    } catch (err) {
      try {
        fs.writeFileSync(bundle, originalBundle);
      } catch (rollbackErr) {
        log(out, '回滚 bundle 失败：' + rollbackErr.message);
      }
      try {
        fs.writeFileSync(product, originalProduct);
      } catch (rollbackErr) {
        log(out, '回滚 product.json 失败：' + rollbackErr.message);
      }
      throw err;
    }

    const previousSetting = previousDirectionToRestore();
    try {
      await setDirection('left');
    } catch (err) {
      log(out, '写入方向设置失败（可手动设置）：' + err.message);
    }

    await context.globalState.update(STATE_KEY, {
      applied: true,
      version: vscode.version,
      bundlePath: bundle,
      productPath: product,
      backupBundle,
      backupProduct,
      previousSetting,
      patchedAt: new Date().toISOString()
    });

    const effective = currentDirectionValue();
    if (effective !== 'left') {
      vscode.window.showWarningMessage(
        `补丁已应用，但当前生效的方向设置是 "${effective}"（可能被工作区设置覆盖）。` +
          `请把 ${DIRECTION_SETTING} 设为 left。`
      );
    }

    log(out, `补丁已应用。备份：${backupBundle} | ${backupProduct}`);
    const sel = await vscode.window.showInformationMessage(
      'Open-Left 补丁已应用，需要重载窗口后生效。',
      '立即重载',
      '稍后'
    );
    if (sel === '立即重载') {
      await vscode.commands.executeCommand(RELOAD_COMMAND);
    }
  } catch (err) {
    const friendly = friendlyWriteError(err);
    log(out, '打补丁失败：' + (friendly && friendly.stack ? friendly.stack : friendly));
    const sel = await vscode.window.showErrorMessage(`Open-Left 打补丁失败：${friendly.message}`, '查看日志');
    if (sel === '查看日志') {
      out.show();
    }
  }
}

async function restorePatch(context, out) {
  try {
    const { bundle, product } = paths();
    const state = context.globalState.get(STATE_KEY) || {};

    let backupBundle = state.backupBundle;
    let backupProduct = state.backupProduct;
    let source = '扩展记录';
    if (
      !backupBundle ||
      !backupProduct ||
      !fs.existsSync(backupBundle) ||
      !fs.existsSync(backupProduct)
    ) {
      const found = discoverBackups(bundle, product);
      if (!found) {
        vscode.window.showErrorMessage('Open-Left：没有找到可用的备份文件，无法还原。');
        return;
      }
      backupBundle = found.bundle;
      backupProduct = found.product;
      source = found.source;
    }

    const confirm = await vscode.window.showWarningMessage(
      `Open-Left 将用备份还原 VS Code 程序文件：\n- ${backupBundle}\n- ${backupProduct}\n\n` +
        '并恢复打补丁前的方向设置。继续？',
      { modal: true },
      '还原'
    );
    if (confirm !== '还原') {
      return;
    }

    const backupBundleBuffer = fs.readFileSync(backupBundle);
    const backupProductText = fs.readFileSync(backupProduct, 'utf8');
    let backupProductJson;
    try {
      backupProductJson = JSON.parse(backupProductText);
    } catch (err) {
      throw new Error('备份的 product.json 不是合法 JSON：' + err.message);
    }
    const stored = backupProductJson.checksums && backupProductJson.checksums[CHECKSUM_KEY];
    if (!stored || stored !== sha256Base64(backupBundleBuffer)) {
      throw new Error('备份文件与备份 product.json 的校验和不一致，已中止还原。');
    }

    ensureWritable(bundle);
    ensureWritable(product);

    const currentBundle = fs.readFileSync(bundle);
    const currentProduct = fs.readFileSync(product);
    try {
      fs.writeFileSync(bundle, backupBundleBuffer);
      fs.writeFileSync(product, Buffer.from(backupProductText, 'utf8'));
    } catch (err) {
      try {
        fs.writeFileSync(bundle, currentBundle);
      } catch (rollbackErr) {
        log(out, '回滚 bundle 失败：' + rollbackErr.message);
      }
      try {
        fs.writeFileSync(product, currentProduct);
      } catch (rollbackErr) {
        log(out, '回滚 product.json 失败：' + rollbackErr.message);
      }
      throw err;
    }

    const previous =
      state.previousSetting === 'down' || state.previousSetting === 'right'
        ? state.previousSetting
        : 'right';
    try {
      await setDirection(previous);
    } catch (err) {
      log(out, '恢复方向设置失败（可手动设置）：' + err.message);
    }

    await context.globalState.update(STATE_KEY, undefined);
    log(out, `已还原（${source}）：${backupBundle} | ${backupProduct}`);

    const sel = await vscode.window.showInformationMessage(
      'Open-Left 补丁已还原，需要重载窗口后生效。',
      '立即重载',
      '稍后'
    );
    if (sel === '立即重载') {
      await vscode.commands.executeCommand(RELOAD_COMMAND);
    }
  } catch (err) {
    const friendly = friendlyWriteError(err);
    log(out, '还原失败：' + (friendly && friendly.stack ? friendly.stack : friendly));
    const sel = await vscode.window.showErrorMessage(`Open-Left 还原失败：${friendly.message}`, '查看日志');
    if (sel === '查看日志') {
      out.show();
    }
  }
}

async function showStatus(context, out) {
  const { appRoot, bundle, product } = paths();
  let patched = false;
  let checksumOk = false;
  let stored = '(缺失)';

  try {
    if (fs.existsSync(bundle)) {
      const bundleBuffer = fs.readFileSync(bundle);
      patched = isPatched(bundleBuffer.toString('utf8'));
      const productJson = JSON.parse(fs.readFileSync(product, 'utf8'));
      stored = productJson.checksums && productJson.checksums[CHECKSUM_KEY];
      checksumOk = stored === sha256Base64(bundleBuffer);
    }
  } catch (err) {
    out.appendLine('读取状态失败：' + err.message);
  }

  const setting = currentDirectionValue();
  const backup = discoverBackups(bundle, product);
  const state = context.globalState.get(STATE_KEY);

  out.appendLine('==== Open Left 状态 ====');
  out.appendLine(`VS Code: ${vscode.version}`);
  out.appendLine(`appRoot: ${appRoot}`);
  out.appendLine(`bundle : ${bundle}`);
  out.appendLine(`product: ${product}`);
  out.appendLine(`补丁   : ${patched ? '已应用' : '未应用'}`);
  out.appendLine(`设置值 : ${String(setting)}`);
  out.appendLine(`校验和 : ${checksumOk ? '匹配' : '不匹配'} (${stored})`);
  out.appendLine(`备份   : ${backup ? `${backup.bundle} | ${backup.product} (${backup.source})` : '无'}`);
  out.appendLine(`状态   : ${JSON.stringify(state || {})}`);
  out.show(true);

  vscode.window.showInformationMessage(
    `Open-Left：补丁${patched ? '已应用' : '未应用'}，设置值 ${String(setting)}，校验和${checksumOk ? '匹配' : '不匹配'}。`
  );
}

function scheduleStartupCheck(context, out) {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  if (config.get('autoCheckOnStartup', true) === false) {
    return;
  }

  setTimeout(async () => {
    try {
      const { bundle } = paths();
      if (!fs.existsSync(bundle)) {
        return;
      }
      const patched = isPatched(fs.readFileSync(bundle, 'utf8'));
      const state = context.globalState.get(STATE_KEY);

      if (patched) {
        if (!state) {
          await context.globalState.update(STATE_KEY, {
            applied: true,
            adopted: true,
            version: vscode.version,
            patchedAt: new Date().toISOString()
          });
          log(out, '检测到补丁已存在（外部/手工应用），已接管状态。');
        } else if (state.version !== vscode.version) {
          await context.globalState.update(STATE_KEY, { ...state, version: vscode.version });
        }
        return;
      }

      if (state && state.applied) {
        const sel = await vscode.window.showWarningMessage(
          'VS Code 更新后 Open-Left 补丁已失效（程序文件被覆盖）。要重新应用吗？',
          '重新应用',
          '忽略'
        );
        if (sel === '重新应用') {
          await applyPatch(context, out);
        }
      }
    } catch (err) {
      log(out, '启动检查失败：' + (err && err.stack ? err.stack : err));
    }
  }, 4000);
}

function activate(context) {
  const out = vscode.window.createOutputChannel('Open Left');
  context.subscriptions.push(out);

  context.subscriptions.push(
    vscode.commands.registerCommand('vscodeOpenLeft.patch', () => applyPatch(context, out)),
    vscode.commands.registerCommand('vscodeOpenLeft.restore', () => restorePatch(context, out)),
    vscode.commands.registerCommand('vscodeOpenLeft.status', () => showStatus(context, out))
  );

  log(out, `Open Left 扩展已激活（VS Code ${vscode.version}）。`);
  scheduleStartupCheck(context, out);
}

function deactivate() {}

module.exports = { activate, deactivate };
