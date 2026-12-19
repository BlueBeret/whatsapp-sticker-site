import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cfg from '../tailwind.config.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, '..');
const css = readFileSync(join(WEB, 'src', 'base.css'), 'utf8');

test('colors match the theme', () => {
  assert.equal(cfg.theme.extend.colors.purple[40], '#5A2966');
  assert.equal(cfg.theme.extend.colors.yellow[40], '#7a7012');
});

test('all color scales match the theme', () => {
  assert.deepEqual(cfg.theme.extend.colors.neutral, {
    10: '#FFFFFF',
    20: '#E9E9E9',
    30: '#5A5A5A',
    40: '#414141',
    50: '#121212',
  });
  assert.deepEqual(cfg.theme.extend.colors.purple, {
    10: '#FCF0FF',
    20: '#EFB3FF',
    30: '#E168FF',
    40: '#5A2966',
    50: '#2D1533',
  });
  assert.deepEqual(cfg.theme.extend.colors.orange, {
    10: '#FFF7EE',
    20: '#FFD6A6',
    30: '#FF8B28',
    40: '#66461F',
    50: '#332310',
  });
  assert.deepEqual(cfg.theme.extend.colors.yellow, {
    10: '#FFFDEA',
    20: '#FCF291',
    30: '#FBE525',
    40: '#7a7012',
    50: '#47410A',
  });
  assert.deepEqual(cfg.theme.extend.colors.green, {
    10: '#EEFFF1',
    20: '#A6FFB4',
    30: '#2A9D8E',
    40: '#1F662A',
    50: '#103315',
  });
  assert.deepEqual(cfg.theme.extend.colors.blue, {
    10: '#EEFEFF',
    20: '#A6F9FF',
    30: '#4EF4FF',
    40: '#1F6266',
    50: '#103133',
  });
});

test('gradients match the theme', () => {
  assert.equal(
    cfg.theme.extend.backgroundImage['grad-poy'],
    'linear-gradient(135deg, #EFB3FF 0%, #FFD6A6 50%, #FCF291 100%)',
  );
  assert.equal(
    cfg.theme.extend.backgroundImage['grad-oyb'],
    'linear-gradient(135deg, #FFD6A6 0%, #FCF291 50%, #A6F9FF 100%)',
  );
  assert.equal(
    cfg.theme.extend.backgroundImage['grad-oyb-lin'],
    'linear-gradient(90deg, #FFD6A6 0%, #FCF291 50%, #A6F9FF 100%)',
  );
  assert.equal(
    cfg.theme.extend.backgroundImage['grad-poy-page'],
    'linear-gradient(0deg, #EFB3FF 0%, #FFD6A6 50%, #FCF291 100%)',
  );
});

test('type scale matches the theme', () => {
  const scale = cfg.theme.extend.fontSize;
  assert.deepEqual(scale['heading-l'], ['3rem', { lineHeight: '3.5rem', fontWeight: '700' }]);
  assert.deepEqual(scale['heading-m'], ['2.5rem', { lineHeight: '3rem', fontWeight: '700' }]);
  assert.deepEqual(scale['heading-s'], ['2rem', { lineHeight: '2.5rem', fontWeight: '700' }]);
  assert.deepEqual(scale['xl-medium'], ['1.5rem', { lineHeight: '2rem', fontWeight: '700' }]);
  assert.deepEqual(scale['xl-regular'], ['1.5rem', { lineHeight: '2rem', fontWeight: '400' }]);
  assert.deepEqual(scale['l-medium'], ['1.25rem', { lineHeight: '1.75rem', fontWeight: '700' }]);
  assert.deepEqual(scale['l-regular'], ['1.25rem', { lineHeight: '1.75rem', fontWeight: '400' }]);
  assert.deepEqual(scale['m-medium'], ['1rem', { lineHeight: '1.25rem', fontWeight: '700' }]);
  assert.deepEqual(scale['m-regular'], ['1rem', { lineHeight: '1.25rem', fontWeight: '400' }]);
  assert.deepEqual(scale['s-medium'], ['0.875rem', { lineHeight: '1rem', fontWeight: '700' }]);
  assert.deepEqual(scale['s-regular'], ['0.875rem', { lineHeight: '1rem', fontWeight: '400' }]);
  assert.deepEqual(scale['xs-medium'], ['0.75rem', { lineHeight: '0.875rem', fontWeight: '700' }]);
  assert.deepEqual(scale['xs-regular'], ['0.75rem', { lineHeight: '0.875rem', fontWeight: '400' }]);
});

test('breakpoints', () => assert.deepEqual(cfg.theme.extend.screens, { tablet: '768px', desktop: '1440px' }));

test('no transition all and reduced motion kept', () => {
  assert.ok(!css.includes('transition: all 1000ms'));
  assert.ok(css.includes('prefers-reduced-motion'));
});

test('web has no Dockerfile', () => {
  assert.equal(existsSync(join(WEB, 'Dockerfile')), false);
});
