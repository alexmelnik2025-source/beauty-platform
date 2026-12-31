import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// A build moves tags, but running containers still use their original image IDs.
// A failed up may already have replaced the API, leaving a mixed deployment.
const docker = `
case " $* " in
  *" ps -q "*) [[ -f "$last.live" ]] && echo "$last" || true ;;
  *" ps "*)
    echo 'postgres running healthy'
    echo 'api running healthy'
    if [[ $FAIL == unhealthy ]]; then echo 'web running unhealthy'
    elif [[ $FAIL == warming && ! -f warmed ]]; then touch warmed; echo 'web running starting'
    else echo 'web running healthy'; fi ;;
  *" inspect "*) echo "$(cat "$last.live") beauty-$last" ;;
  *" tag "*) echo "$3" > "\${4#beauty-}.tag" ;;
  *" build "*)
    echo new-api > api.tag
    [[ $FAIL != build ]] || exit 1
    echo new-web > web.tag ;;
  *" exec -T postgres "*)
    [[ $FAIL != backup ]] || exit 1
    echo dump ;;
  *" run "*" migrate ") [[ $FAIL != migration ]] ;;
  *" up "*" postgres ") : ;;
  *" up "*" api web ")
    if [[ $* == *" -f - "* ]]; then cat > restored; fi
    if [[ $FAIL == rollback ]]; then exit 1; fi
    cp api.tag api.live
    if [[ $FAIL == launch && $(cat api.live) == new-api ]]; then exit 1; fi
    cp web.tag web.live ;;
  *) exit 99 ;;
esac`;

function server(dir: string, running = true) {
  const write = (name: string, data: string) =>
    writeFileSync(join(dir, name), data, { mode: 0o755 });
  const read = (name: string) => readFileSync(join(dir, name), 'utf8').trim();
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  for (const script of ['update', 'start', 'check', 'backup']) {
    const file = `scripts/${script}.sh`;
    copyFileSync(join(__dirname, '../../..', file), join(dir, file));
  }
  write('.env', 'APP_WEB_URL=https://salon.test\nWEB_PORT=3456\n');
  write('compose.production.yml', 'services: {}\n');
  if (running) {
    for (const service of ['api', 'web']) {
      write(service + '.live', 'old-' + service);
      write(service + '.tag', 'old-' + service);
    }
  }
  function stub(name: string, body: string) {
    write(
      name,
      `#!/bin/bash
set -eu
echo "${name} $*" >> calls
last=\${!#}
${body}\n`,
    );
  }
  stub('docker', docker);
  stub('git', 'if [[ $1 == merge ]]; then echo "services: {new: {}}" > compose.production.yml; fi');
  stub('sleep', ':');
  stub(
    'df',
    `echo 'Filesystem 1024-blocks Used Available Capacity Mounted on'
if [[ $FAIL == disk ]]; then echo 'disk 100 100 0 100% /'
else echo 'disk 9000000 1 8999999 1% /'; fi`,
  );
  stub(
    'curl',
    `if [[ $FAIL == transient && ! -f tried ]]; then touch tried; exit 1; fi
if [[ $FAIL == check && $last == */pl/salons && $(cat web.live) == new-web ]]; then exit 1; fi`,
  );
  return {
    run(script: string, fail = '') {
      write('calls', '');
      const result = spawnSync(`./scripts/${script}.sh`, [], {
        cwd: dir,
        env: { NODE_ENV: 'test', PATH: dir + ':/usr/bin:/bin', FAIL: fail },
        encoding: 'utf8',
        timeout: 5000,
      });
      if (result.error) throw result.error;
      return { status: result.status, output: result.stdout + result.stderr, calls: read('calls') };
    },
    read,
    live: () => [read('api.live'), read('web.live')],
  };
}

for (const stage of ['disk', 'build', 'backup', 'migration', 'launch', 'check']) {
  test(`I008: ${stage} failure keeps both old images and allows a retry`, () => {
    const app = server(test.info().outputPath('server'));
    const failed = app.run('update', stage);
    expect(failed.status, failed.output).toBe(1);
    expect(app.live()).toEqual(['old-api', 'old-web']);
    expect(failed.output).toMatch(
      new RegExp(`(failed|error).*${stage}|${stage}.*(failed|error)`, 'i'),
    );
    expect(failed.calls).not.toMatch(/ down | stop | volume |pg_restore/);
    if (['launch', 'check'].includes(stage)) {
      expect(failed.output).toContain('Previous version restored and checked');
      expect(failed.calls.match(/ run .* migrate/g)).toHaveLength(1);
      expect(failed.calls.match(/ up .*--no-deps .*--no-build .*api web/g)).toHaveLength(2);
    }
    if (stage === 'disk') expect(failed.calls).not.toMatch(/git | build /);
    if (['disk', 'build', 'backup'].includes(stage)) expect(failed.calls).not.toContain(' migrate');
    if (!['launch', 'check'].includes(stage)) expect(failed.calls).not.toContain(' up ');
    const retry = app.run('update');
    expect(retry.status, retry.output).toBe(0);
    expect(retry.calls).toMatch(
      /--profile maintenance build .*\n[^]*exec -T postgres [^]*run .* migrate\n[^]*up .*--wait .*api web/,
    );
    expect(app.live()).toEqual(['new-api', 'new-web']);
  });
}

test('I008: first launch is executable and waits for health', () => {
  const app = server(test.info().outputPath('server'), false);
  const started = app.run('start', 'warming');
  expect(started.status, started.output).toBe(0);
  expect(started.calls).toMatch(
    /up .*--wait .*postgres\n[^]*run .* migrate\n[^]*up .*--wait .*api web/,
  );
  expect(app.live()).toEqual(['new-api', 'new-web']);
});

test('I008: an unhealthy running web container fails even if HTTP answers', () => {
  const result = server(test.info().outputPath('server')).run('check', 'unhealthy');
  expect(result.status, result.output).toBe(1);
  expect(result.output).toContain('web running unhealthy');
});

test('I008: a second failure still restores the original Compose file and images', () => {
  const app = server(test.info().outputPath('server'));
  expect(app.run('update', 'migration').status).toBe(1);
  const retry = app.run('update', 'launch');
  expect(retry.status).toBe(1);
  expect(retry.output).toContain('Previous version restored and checked');
  expect(app.live()).toEqual(['old-api', 'old-web']);
  expect(app.read('restored')).toBe('services: {}');
});

test('I008: an unsuccessful rollback is reported separately', () => {
  const failed = server(test.info().outputPath('server')).run('update', 'rollback');
  expect(failed.status).toBe(1);
  expect(failed.output).toMatch(/Rollback failed/);
  expect(failed.output).not.toContain('Previous version restored');
  expect(failed.calls.match(/ run .* migrate/g)).toHaveLength(1);
});

test('I008: repeating the first launch does not replace a running installation', () => {
  const app = server(test.info().outputPath('server'));
  const repeat = app.run('start');
  expect(app.live()).toEqual(['old-api', 'old-web']);
  expect(repeat.calls).not.toMatch(/ build | up | migrate/);
  expect(repeat.output).toContain('update.sh');
});

test('I008: a transient API connection failure does not trigger a rollback', () => {
  const result = server(test.info().outputPath('server')).run('update', 'transient');
  expect(result.status, result.output).toBe(0);
  expect(result.calls).not.toContain(' tag ');
});
