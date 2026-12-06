const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('Backspace, Ctrl+Backspace and Delete send their control codes', () => {
  let handler;
  const messages = [];
  class Terminal {
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler(callback) { handler = callback; }
    onData() {}
  }
  const element = { addEventListener() {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../media/terminal.js'), 'utf8'), {
    Terminal, FitAddon: { FitAddon: class { fit() {} } },
    acquireVsCodeApi: () => ({ postMessage: message => messages.push(message) }),
    document: { getElementById: () => element },
    ResizeObserver: class { observe() {} }, window: { addEventListener() {} },
  });
  for (const [key, ctrlKey, expected] of [['Backspace', false, '\x08'], ['Backspace', true, '\x08'], ['Delete', false, '\x7f']]) {
    let prevented = false;
    assert.equal(handler({ type: 'keydown', key, ctrlKey, preventDefault() { prevented = true; } }), false);
    assert.equal(prevented, true);
    assert.equal(messages.at(-1).type, 'input');
    assert.equal(messages.at(-1).data, expected);
  }
  assert.equal(handler({ type: 'keyup', key: 'Backspace' }), true);
  assert.equal(handler({ type: 'keydown', key: 'Delete', ctrlKey: true }), true);
  assert.equal(messages.length, 4); // ready plus three key presses
});
