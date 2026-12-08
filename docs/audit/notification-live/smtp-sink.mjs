// Minimal local SMTP sink: accepts every message on 127.0.0.1:1025 and appends it to mail.log.
import { createServer } from 'node:net';
import { appendFileSync } from 'node:fs';
const out = process.env.SINK_OUT;
createServer((s) => {
  let buf = '';
  let data = false;
  let msg = '';
  s.write('220 sink ESMTP\r\n');
  s.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (data) {
        if (line === '.') {
          data = false;
          appendFileSync(out, '=====MSG ' + new Date().toISOString() + '\n' + msg + '\n');
          msg = '';
          s.write('250 OK\r\n');
        } else msg += line + '\n';
        continue;
      }
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === 'EHLO') s.write('250-sink\r\n250 OK\r\n');
      else if (cmd === 'DATA') {
        data = true;
        s.write('354 go\r\n');
      } else if (cmd === 'QUIT') s.end('221 bye\r\n');
      else s.write('250 OK\r\n');
    }
  });
  s.on('error', () => {});
}).listen(Number(process.env.SINK_PORT ?? 1201), '127.0.0.1');
