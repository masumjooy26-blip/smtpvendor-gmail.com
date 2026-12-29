import assert from 'node:assert/strict';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { after, before, describe, it } from 'node:test';
import { probeSmtpPort } from '../server/smtp.ts';

function createMockSmtpServer(options: {
  mode: 'accept_auth' | 'reject_535' | 'transient_421' | 'silent_hang';
}): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      if (options.mode === 'silent_hang') {
        // Hold socket without banner to test socket/greeting behavior cleanly
        return;
      }

      if (options.mode === 'transient_421') {
        socket.write('421 4.3.2 Service temporarily unavailable\r\n');
        socket.end();
        return;
      }

      socket.write('220 mock.smtp.test ESMTP MockServer\r\n');
      let buf = '';
      let expectingAuthUser = false;
      let expectingAuthPass = false;
      let inData = false;

      socket.on('data', (chunk) => {
        buf += chunk.toString('utf-8');
        let idx = buf.indexOf('\r\n');
        while (idx !== -1) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          idx = buf.indexOf('\r\n');

          if (inData) {
            if (line === '.') {
              inData = false;
              socket.write('250 2.0.0 Ok: queued as mock-msg-1\r\n');
            }
            continue;
          }
          if (expectingAuthUser) {
            expectingAuthUser = false;
            expectingAuthPass = true;
            socket.write('334 UGFzc3dvcmQ6\r\n');
            continue;
          }
          if (expectingAuthPass) {
            expectingAuthPass = false;
            if (options.mode === 'reject_535') {
              socket.write('535 5.7.8 Authentication credentials invalid\r\n');
            } else {
              socket.write('235 2.7.0 Authentication successful\r\n');
            }
            continue;
          }

          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-mock.smtp.test\r\n250 AUTH LOGIN PLAIN\r\n');
          } else if (upper.startsWith('AUTH PLAIN')) {
            if (options.mode === 'reject_535') {
              socket.write('535 5.7.8 Authentication credentials invalid\r\n');
            } else {
              socket.write('235 2.7.0 Authentication successful\r\n');
            }
          } else if (upper.startsWith('AUTH LOGIN')) {
            expectingAuthUser = true;
            socket.write('334 VXNlcm5hbWU6\r\n');
          } else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) {
            socket.write('250 2.1.0 Ok\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 Ok\r\n');
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        close: () =>
          new Promise<void>((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

describe('Mock SMTP Protocol Handshake, Auth, Banner Probe & Failure Handling', () => {
  let acceptServer: { port: number; close: () => Promise<void> };
  let rejectServer: { port: number; close: () => Promise<void> };
  let transientServer: { port: number; close: () => Promise<void> };

  before(async () => {
    acceptServer = await createMockSmtpServer({ mode: 'accept_auth' });
    rejectServer = await createMockSmtpServer({ mode: 'reject_535' });
    transientServer = await createMockSmtpServer({ mode: 'transient_421' });
  });

  after(async () => {
    await acceptServer.close();
    await rejectServer.close();
    await transientServer.close();
  });

  it('probeSmtpPort captures ESMTP banner on non-TLS port and sets tlsVerified=false', async () => {
    const res = await probeSmtpPort('127.0.0.1', acceptServer.port);
    assert.equal(res.reachable, true);
    assert.equal(res.tlsVerified, false);
    assert.match(res.banner || '', /220 mock\.smtp\.test/i);
  });

  it('nodemailer authenticates and sends test payload against mock SMTP accepting 235', async () => {
    const tr = nodemailer.createTransport({
      host: '127.0.0.1',
      port: acceptServer.port,
      secure: false,
      ignoreTLS: true,
      auth: { user: 'tester@mock.local', pass: 'mock-secret' },
    });
    try {
      await tr.verify();
      const info = await tr.sendMail({
        from: 'tester@mock.local',
        to: 'dest@mock.local',
        subject: 'Mock Handshake Check',
        text: 'Hello Mock SMTP',
      });
      assert.match(info.response, /250 2\.0\.0 Ok/);
    } finally {
      tr.close();
    }
  });

  it('nodemailer surfaces 535 permanent auth rejection cleanly', async () => {
    const tr = nodemailer.createTransport({
      host: '127.0.0.1',
      port: rejectServer.port,
      secure: false,
      ignoreTLS: true,
      auth: { user: 'bad@mock.local', pass: 'wrong-pass' },
    });
    try {
      await assert.rejects(() => tr.verify(), /535|Invalid login/i);
    } finally {
      tr.close();
    }
  });

  it('nodemailer surfaces 421 transient service unavailability cleanly', async () => {
    const tr = nodemailer.createTransport({
      host: '127.0.0.1',
      port: transientServer.port,
      secure: false,
      ignoreTLS: true,
      auth: { user: 'user@mock.local', pass: 'pass' },
    });
    try {
      await assert.rejects(() => tr.verify(), /421|closed|greeting/i);
    } finally {
      tr.close();
    }
  });
});
