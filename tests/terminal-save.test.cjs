const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('保存 exports the complete active buffer after pending writes, joining wrapped lines', () => {
  const listeners = {};
  const messages = [];
  let flush;
  const lines = [
    { isWrapped: false, translateToString: trim => trim ? 'first' : 'first ' },
    { isWrapped: true, translateToString: () => 'continued' },
    { isWrapped: false, translateToString: () => '' },
    { isWrapped: false, translateToString: () => 'last' },
  ];
  class Terminal {
    constructor() { this.buffer = { active: { length: lines.length, getLine: i => lines[i] } }; }
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    onData() {}
    write(data, callback) { flush = callback; }
  }
  const elements = {};
  for (const id of ['terminal', 'connect', 'disconnect', 'clear', 'save', 'status']) {
    elements[id] = { addEventListener: (event, callback) => { listeners[id] = callback; } };
  }
  const context = {
    Terminal, FitAddon: { FitAddon: class { fit() {} } },
    acquireVsCodeApi: () => ({ postMessage: message => messages.push(message) }),
    document: { getElementById: id => elements[id] },
    ResizeObserver: class { observe() {} }, window: { addEventListener() {} },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../media/terminal.js'), 'utf8'), context);
  listeners.save();
  assert.equal(messages.length, 1); // Only the initial ready message is sent before the flush.
  flush();
  assert.equal(messages[1].type, 'save');
  assert.equal(messages[1].data, 'first continued\n\nlast');
});
