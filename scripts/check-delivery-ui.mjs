#!/usr/bin/env node
// Real Pi tool calls, Git, configured checks and Web UI, with a local scripted model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { launchTestBrowser } from './test-browser.mjs';
import { withDirectFixture } from './test-direct-session.mjs';

const output = resolve('.forge-agent/web-audit');
await mkdir(output, { recursive: true });
const files = {
  'shipping.cjs': `const FREE_SHIPPING = 99;
const STANDARD_FEE = 8;

function shippingFee(total) {
  if (total > FREE_SHIPPING) return 0;
  return STANDARD_FEE;
}

module.exports = { shippingFee };
`,
  'shipping.test.cjs': `const test = require('node:test');
const assert = require('node:assert/strict');
const { shippingFee } = require('./shipping.cjs');
test('below threshold', () => assert.equal(shippingFee(98), 8));
test('exact threshold', () => assert.equal(shippingFee(99), 0));
test('above threshold', () => assert.equal(shippingFee(100), 0));
`,
  'format.test.cjs':
    "require('node:test')('currency', () => require('node:assert/strict').equal((99).toFixed(2), '99.00'));\n",
};
const run = 'node --test --test-reporter=tap shipping.test.cjs';
const edit = (newText) => ({
  name: 'edit',
  arguments: { path: 'shipping.cjs', edits: [{ oldText: 'total > FREE_SHIPPING', newText }] },
});
const verify = [{ name: '运费模块语法', command: 'node --check shipping.cjs' }];
const message = '修复满 99 元免运费的边界错误，再跑一遍运费测试。';
const failures = [];
const screenshots = [];

// The temporary project is removed on exit. Keep enough context to distinguish
// tool, verification and finalization failures without logging session content.
function assertDelivery({ snapshot, turns, sawNudge }, expected) {
  const { task, messages } = snapshot;
  assert.equal(task.result.deliveryState, expected, JSON.stringify({
    expected, actual: task.result.deliveryState, status: task.status, phase: task.phase,
    finalization: task.finalization, tests: task.directEvidence?.status,
    checks: task.result.checks, freshness: task.verification?.evidence?.freshness,
    verificationFailures: task.verification?.report?.results.filter((r) => !r.passed)
      .map((r) => r.failure ?? r.exitCode),
    tools: messages.filter((m) => m.role === 'toolResult')
      .map((m) => [m.toolName, m.isError ? 'error' : 'ok']),
    turns, sawNudge,
  }));
}

await withDirectFixture(async ({ execute, recheck, api, temp }) => {
  const fixed = await execute({
    name: 'checkout',
    files,
    verify,
    message,
    steps: [run, edit('total >= FREE_SHIPPING'), run],
    reply:
      '订单正好 **99 元** 时，原来会多收 8 元运费。我把 `shipping.cjs` 中的判断从 `>` 改成了 `>=`。\n\n**3 项运费测试通过**。98 元仍收 8 元，99 元和 100 元均免运费。',
  });
  assertDelivery(fixed, 'ready_for_user_acceptance');
  assert.deepEqual(fixed.snapshot.task.directEvidence.matchedTests, ['shipping.test.cjs']);
  assert.equal(fixed.sawNudge, false);
  const browser = await launchTestBrowser(temp, failures);
  const { cdp, waitFor, evaluate } = browser;
  const viewport = (width, height) =>
    cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const capture = async (name) => {
    await waitFor(
      "innerWidth > 660 || document.getElementById('sidebar').getBoundingClientRect().right <= 0",
    );
    await evaluate(
      'document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))',
    );
    assert.ok(
      !(await evaluate('document.body.innerText')).includes(temp),
      'Temporary path visible in ' + name,
    );
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, name + '.png'), Buffer.from(data, 'base64'));
    screenshots.push(name);
  };
  const click = async (selector) => {
    const point = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({block:'nearest'});
      const box = el.getBoundingClientRect();
      const x=box.left+box.width/2, y=box.top+box.height/2;
      return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
    })()`);
    assert.ok(point, 'Unreachable control: ' + selector);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
    }
  };
  const restore = async ({ snapshot, project }, label, checkName = '运费模块语法') => {
    const active = { id: snapshot.id, path: snapshot.sessionFile, project };
    await evaluate(
      `sessionStorage.setItem('pforge.activeSession', ${JSON.stringify(JSON.stringify(active))}); localStorage.setItem('forge.selectedProject.v1',${JSON.stringify(JSON.stringify(project))})`,
    );
    await cdp('Page.reload');
    await waitFor(
      `document.querySelector('#delivery-test-label')?.innerText === ${JSON.stringify(label)} && document.querySelector('#delivery-card').offsetHeight > 0`,
    );
    assert.equal(
      await evaluate("document.querySelector('#delivery-validation').innerText"),
      '配置检查通过 · ' + checkName,
    );
  };
  const checkHistory = async () => {
    await click('#delivery-record');
    await waitFor(
      "document.querySelector('[data-review-panel=execution]').offsetHeight > 0 && document.querySelectorAll('#execution-timeline .execution-node.tool').length === 3",
    );
    await click('#verification-summary');
    await waitFor(
      "document.querySelector('#delivery-history #verification-output').offsetHeight > 0 && document.querySelector('#verification-output').innerText.includes('node --check shipping.cjs')",
    );
    await click('#verification-summary');
    await click('#changes-close');
  };
  const layout = async () => {
    assert.ok(
      await evaluate(
        "document.documentElement.scrollWidth <= innerWidth && ['delivery-card','timeline','followup-form'].every(id => {const el=document.getElementById(id), r=el.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.height>0 && el.scrollWidth<=el.clientWidth+1})",
      ),
      'Overflow or hidden delivery, conversation or composer',
    );
  };
  try {
    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await viewport(1440, 1000);
    await cdp('Page.navigate', { url: fixed.url });
    await waitFor("document.getElementById('connection-label')?.textContent.includes('已连接')");
    // The bundled, read-only example is visible only before a model is configured.
    // Compare its excerpts in order to this run, omitting paths, timings and stack traces.
    const example = await evaluate(`(() => {
      const dialog = document.getElementById('delivery-example');
      return {
        command: dialog.querySelector('#example-command').textContent,
        check: dialog.querySelector('.example-check code').textContent,
        outputs: [...dialog.querySelectorAll('details pre')].map((el) => el.textContent),
        diff: [...dialog.querySelectorAll('.example-diff code')].map((el) => el.textContent),
        status: dialog.querySelector('.example-acceptance strong').textContent
      };
    })()`);
    assert.equal(example.command, run);
    const results = fixed.snapshot.messages.filter(
      (m) => m.role === 'toolResult' && ['bash', 'powershell'].includes(m.toolName),
    );
    assert.deepEqual(results.map((m) => m.isError), [true, false]);
    assert.equal(example.outputs.length, 2);
    for (const [i, excerpt] of example.outputs.entries()) {
      const lines = results[i].content.map((block) => block.text).join('\n').split(/\r?\n/);
      let offset = 0;
      for (const line of excerpt.split('\n')) {
        const index = lines.indexOf(line, offset);
        assert.ok(index >= 0, 'Unmatched shipping test excerpt: ' + line);
        offset = index + 1;
      }
    }
    const diff = execFileSync('git', ['diff', '--no-color', '--', 'shipping.cjs'], {
      cwd: fixed.project, encoding: 'utf8', windowsHide: true,
    });
    assert.deepEqual(example.diff, diff.split(/\r?\n/).filter((line) => /^[+-] /.test(line)));
    const [syntax] = fixed.snapshot.verification.report.results;
    assert.ok(syntax.passed);
    assert.equal(example.check, syntax.command);
    assert.equal(fixed.snapshot.task.result.acceptance, 'unverified');
    await restore(fixed, '相关测试通过');
    assert.equal(example.status, await evaluate("document.getElementById('delivery-title').innerText"));
    assert.equal(
      await evaluate("document.querySelector('#delivery-title').innerText"),
      '执行结束 · 需求未验收',
    );
    assert.equal(
      await evaluate("document.querySelector('#delivery-test-detail').innerText"),
      'shipping.test.cjs',
    );
    await click('#delivery-changes');
    await waitFor(
      "document.querySelector('#changes-diff').innerText.includes('total >= FREE_SHIPPING')",
    );
    assert.ok(
      await evaluate(
        "document.querySelector('#changes-diff').innerText.includes('total > FREE_SHIPPING')",
      ),
    );
    await layout();
    assert.equal(await evaluate("document.querySelector('#run-title').innerText"), message);
    assert.ok(
      !(await evaluate('document.body.innerText')).includes(temp),
      'Local path visible in public screenshot',
    );
    await capture('delivery');
    await click('[data-open-artifact="shipping.cjs"]');
    await waitFor(
      "document.querySelector('#review-file-content').innerText.includes('total >= FREE_SHIPPING')",
    );
    await checkHistory();
    await viewport(390, 844);
    await waitFor("document.querySelector('#sidebar').getBoundingClientRect().right <= 0");
    await layout();
    await evaluate(
      "document.getElementById('timeline').scrollTo(0, document.getElementById('timeline').scrollHeight)",
    );
    await capture('delivery-mobile');
    await click('#delivery-changes');
    await waitFor(
      "document.querySelector('#changes-panel').getAttribute('aria-modal') === 'true' && document.querySelector('#changes-diff').innerText.includes('total >= FREE_SHIPPING')",
    );
    await click('#changes-close');
    const blocked = await execute({
      name: 'checkout-regression',
      files,
      verify,
      message,
      steps: [
        edit('total >= FREE_SHIPPING + 1'),
        run,
        'node --test --test-reporter=tap format.test.cjs',
      ],
      reply: '运费测试仍然失败。金额格式测试已通过，无法说明免运费条件正确。',
    });
    assertDelivery(blocked, 'blocked');
    assert.equal(blocked.sawNudge, true);
    await restore(blocked, '仍有测试失败');
    assert.equal(
      await evaluate("document.querySelector('#delivery-title').innerText"),
      '交付受阻 · 任务尚未完成',
    );
    assert.ok(
      await evaluate(
        "document.querySelector('#delivery-test-detail').innerText.includes('shipping.test.cjs')",
      ),
    );
    await layout();
    assert.ok(await evaluate("document.querySelector('#composer-run-note').offsetHeight === 0"));
    await capture('delivery-blocked-mobile');
    await viewport(360, 640);
    await layout();
    assert.ok(await evaluate("document.querySelector('#timeline').clientHeight >= 160"));
    await capture('delivery-compact');
    await viewport(390, 844);
    await checkHistory();
    await viewport(1440, 1000);
    await layout();
    await click('#delivery-changes');
    await waitFor(
      "document.querySelector('#changes-diff').innerText.includes('FREE_SHIPPING + 1')",
    );
    assert.ok(!(await evaluate('document.body.innerText')).includes(temp));
    await capture('delivery-blocked');
    const retried = await recheck(
      blocked,
      ['node --test --test-reporter=tap format.test.cjs'],
      () => click('#delivery-recheck'),
    );
    assertDelivery(retried, 'blocked');
    assert.equal(retried.snapshot.task.directEvidence.lastFailedCommand, run);
    assert.equal(retried.sawNudge, true);
    const repaired = await recheck(retried, [
      {
        name: 'edit',
        arguments: {
          path: 'shipping.cjs',
          edits: [{ oldText: 'FREE_SHIPPING + 1', newText: 'FREE_SHIPPING' }],
        },
      },
      run,
    ]);
    assertDelivery(repaired, 'ready_for_user_acceptance');
    assert.equal(repaired.sawNudge, false);
    assert.equal(repaired.turns, 3);
    const partial = await execute({
      name: 'checkout-evidence',
      files,
      verify,
      message,
      steps: [edit('total >= FREE_SHIPPING'), 'node --test --test-reporter=tap format.test.cjs'],
    });
    assertDelivery(partial, 'needs_test_evidence');
    await restore(partial, '相关测试未确认');
    const confirmed = await recheck(partial, [run], () => click('#delivery-recheck'));
    assertDelivery(confirmed, 'ready_for_user_acceptance');
    await waitFor(
      "document.getElementById('delivery-test-label')?.textContent === '相关测试通过' && !document.getElementById('delivery-recheck').offsetHeight",
    );
    await assert.rejects(
      api('tasks/' + confirmed.snapshot.task.id + '/recheck', {}),
      /当前任务没有可重新检查/,
    );

    const configured = await execute({
      name: 'checkout-configured',
      files,
      verify: [{ name: '运费回归测试', command: run }],
      message,
      steps: [edit('total >= FREE_SHIPPING')],
      reply: '已调整运费边界，项目配置会运行运费测试。',
    });
    assertDelivery(configured, 'ready_for_user_acceptance');
    assert.equal(configured.sawNudge, false);
    assert.equal(configured.snapshot.task.directEvidence.testRunsAfterEdit, 0);
    await restore(configured, '配置中的相关测试通过', '运费回归测试');
    assert.ok(await evaluate("!document.querySelector('#delivery-recheck').offsetHeight"));
    await layout();

    const skipped = await execute({
      name: 'checkout-skipped',
      files: {
        ...files,
        'shipping.test.cjs': [
          "const test = require('node:test');",
          "const assert = require('node:assert/strict');",
          "const { shippingFee } = require('./shipping.cjs');",
          "test('exact threshold', { skip: shippingFee(98) === 7 }, () => assert.equal(shippingFee(99), 0));",
          "test('above threshold', () => assert.equal(shippingFee(100), 0));",
        ].join('\n'),
      },
      verify,
      message,
      steps: [
        edit('total >= FREE_SHIPPING + 1'),
        run,
        {
          name: 'edit',
          arguments: {
            path: 'shipping.cjs',
            edits: [{ oldText: 'STANDARD_FEE = 8', newText: 'STANDARD_FEE = 7' }],
          },
        },
        run,
      ],
      reply: '第二次运行跳过了原先失败的边界用例，仍需复测。',
    });
    assertDelivery(skipped, 'blocked');
    await restore(skipped, '原失败用例未确认通过');
    assert.ok(
      await evaluate(
        "document.querySelector('#delivery-recheck').offsetHeight > 0 && document.querySelector('#delivery-test-detail').innerText.includes('shipping.test.cjs')",
      ),
    );
    await layout();
    await click('#delivery-changes');
    await waitFor("document.querySelector('#changes-diff').innerText.includes('STANDARD_FEE = 7')");
    await capture('delivery-skipped');
    await click('#changes-close');

    const modules = await execute({
      name: 'checkout-modules',
      files: {
        ...files,
        'tax.cjs': 'module.exports = () => 0;\n',
        'tax.test.cjs':
          "require('node:test')('tax', () => require('node:assert/strict').equal(require('./tax.cjs')(), 6));\n",
      },
      verify,
      message: '修复满 99 元免运费的边界，将税金改为 6 元，运行两组测试。',
      steps: [
        edit('total >= FREE_SHIPPING'),
        {
          name: 'write',
          arguments: { path: 'tax.cjs', content: 'module.exports = () => 6;\n' },
        },
        run,
      ],
      reply: '运费测试通过，税金测试还没有运行。',
    });
    assertDelivery(modules, 'needs_test_evidence');
    await restore(modules, '部分改动待补测');
    const detail = await evaluate("document.querySelector('#delivery-test-detail').innerText");
    assert.ok(detail.includes('shipping.test.cjs') && detail.includes('tax.test.cjs'));
    await layout();
    await click('#delivery-changes');
    await waitFor(
      "document.querySelector('#changes-diff').innerText.includes('total >= FREE_SHIPPING')",
    );
    await capture('delivery-partial');
    await click('#changes-close');
    await viewport(390, 844);
    await waitFor("document.getElementById('sidebar').getBoundingClientRect().right <= 0");
    await layout();
    await capture('delivery-partial-mobile');
    const allChecked = await recheck(modules, [run, 'node --test tax.test.cjs'], () =>
      click('#delivery-recheck'),
    );
    assertDelivery(allChecked, 'ready_for_user_acceptance');
    await waitFor(
      "document.querySelector('#delivery-test-label')?.innerText === '相关测试通过' && !document.querySelector('#delivery-recheck').offsetHeight",
    );
    await viewport(1440, 1000);
    const standalone = await execute({
      name: 'checkout-unconfigured',
      files,
      message,
      steps: [edit('total >= FREE_SHIPPING'), run],
    });
    assert.ok(standalone.snapshot.task.directEvidence.workspaceDigest);
    assertDelivery(standalone, 'unconfigured_unverified');
    await writeFile(join(standalone.project, 'shipping.cjs'), files['shipping.cjs']);
    const taskPath = 'tasks/' + standalone.snapshot.task.id;
    const start = Date.now();
    let saved;
    do {
      await new Promise((resolve) => setTimeout(resolve, 250));
      saved = await api(taskPath);
    } while (!saved.directEvidence.staleAfterPass && Date.now() - start < 10000);
    assert.equal(saved.directEvidence.staleAfterPass, true);
    assert.equal(saved.result.deliveryState, 'needs_test_evidence');
    assert.equal(saved.result.checks, 'not_configured');
    await api('history', { path: standalone.snapshot.sessionFile, action: 'archive' });
    await assert.rejects(api(taskPath + '/recheck', {}), /恢复会话/);
    assert.deepEqual(failures, []);
    console.log(
      'Passed Direct delivery checks for diffs, files, history, failed and skipped cases, configured checks and multi-file rechecks at 1440px and 390px.',
    );
  } catch (error) {
    await capture('delivery-failure').catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
});
await writeFile(join(output, 'delivery.json'), JSON.stringify({
  passed: true,
  checks: [
    'shipping preview matches Pi commands, output excerpts, Git diff and acceptance state',
    'delivery card, changed files and execution history at desktop and narrow widths',
    'unrelated passes and skipped failing cases keep delivery blocked',
    'configured tests and explicit multi-file rechecks',
    'external edits invalidate test evidence and archived sessions reject rechecks',
  ],
  screenshots,
}, null, 2));
