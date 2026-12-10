// Test-only normalized-message source. Use the reviewed QFCA build's real
// endpoint, validation, event bus and acknowledgement path across Node IPC.
const { dirname, join } = require('node:path');
const { QqProtocolEndpoint } = require(join(dirname(process.argv[2]), 'endpoint.js'));
let session;
let delivery;
const endpoint = new QqProtocolEndpoint(message => process.send(message), options => {
  session = options;
  return {
    start: async () => ({ phase: 'running', selfId: '10000', connectionEpoch: 1 }),
    stop: async () => { await delivery; },
    quiesce: () => {},
    send: () => { throw new Error('Unexpected fixture send'); },
  };
});
process.on('message', message => {
  if (message.kind === 'fixture-inbound') {
    delivery = Promise.resolve().then(() => session.onInbound(message.payload)).then(() => {
      // Independent proof that the real delivery settled, not merely an ACK response.
      process.send({ kind: 'fixture-completed', eventId: message.payload.eventId });
    });
    delivery.catch(() => process.exit(1));
  } else {
    endpoint.receive(message).catch(() => process.exit(1));
  }
});
process.on('disconnect', () => process.exit(0));
