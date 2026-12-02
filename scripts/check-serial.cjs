// Read-only smoke test: node scripts/check-serial.cjs COM5 115200
const { SerialSession } = require('../out/serialSession');
const path = process.argv[2];
const baudRate = Number(process.argv[3]);
if (!path || !Number.isInteger(baudRate) || baudRate <= 0) {
  console.error('Usage: node scripts/check-serial.cjs <port> <baud-rate>');
  process.exit(1);
}
const session = new SerialSession();
let received = '';
let failed = false;
session.on('data', text => { received += text; });
session.on('serialError', error => { failed = true; console.error(error.message); });
(async () => {
  await session.connect({ path, baudRate, dataBits: 8, stopBits: 1, parity: 'none', rtscts: false, xon: false, xoff: false });
  await new Promise(resolve => setTimeout(resolve, 3500));
  await session.disconnect();
  console.log(JSON.stringify(received));
  if (!received || failed) { process.exitCode = 1; }
})().catch(error => { console.error(error); process.exitCode = 1; });
