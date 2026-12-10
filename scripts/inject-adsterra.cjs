#!/usr/bin/env node
/**
 * Inject the Adsterra popunder snippet before </head> in the agreed page scope.
 *
 * Included:
 *   index.html, about.html, tools-directory.html, tools/**, guides/**
 *
 * Excluded:
 *   contact.html, privacy-policy.html, terms.html, 404.html, offline.html,
 *   verification files, docs/, templates/, design-reference/,
 *   design-templates/, .tmp/, output/
 *
 * Idempotent: a file that already references the ad unit is skipped.
 *
 * Usage:
 *   node scripts/inject-adsterra.cjs --dry-run
 *   node scripts/inject-adsterra.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const AD_URL = 'https://abscloud.org/1/1c7f6ef3c8b9b6309f7dc1c88c11b6db';
const MARKER = '<!-- Adsterra Popunder -->';
const DRY_RUN = process.argv.includes('--dry-run');

function toRel(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

function isTarget(rel) {
  if (rel === 'index.html' || rel === 'about.html' || rel === 'tools-directory.html') {
    return true;
  }
  return rel.startsWith('tools/') || rel.startsWith('guides/');
}

function collect(dir, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collect(full, files);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
      files.push(full);
    }
  }
}

/**
 * Return the index of the real closing </head>, ignoring comments and raw-text
 * elements (script/style/textarea/title) that may contain the literal text.
 */
function findHeadClose(html) {
  const open = /<head\b[^>]*>/i.exec(html);
  if (!open) return -1;

  let pos = open.index + open[0].length;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) return -1;
    const rest = html.slice(lt);

    if (rest.startsWith('<!--')) {
      const end = html.indexOf('-->', lt + 4);
      if (end === -1) return -1;
      pos = end + 3;
      continue;
    }

    if (/^<\/head\b/i.test(rest)) return lt;

    const raw = /^<(script|style|textarea|title)\b/i.exec(rest);
    if (raw) {
      const tag = raw[1].toLowerCase();
      const close = new RegExp(`</${tag}\\s*>`, 'i').exec(html.slice(lt));
      if (!close) return -1;
      pos = lt + close.index + close[0].length;
      continue;
    }

    pos = lt + 1;
  }
  return -1;
}

function adBlock(indent, eol) {
  return [
    `${indent}${MARKER}`,
    `${indent}<script`,
    `${indent}  data-cfasync="false"`,
    `${indent}  src="${AD_URL}"`,
    `${indent}></script>`
  ].join(eol);
}

/** Indent of the last non-empty line before the </head> line; null if none. */
function previousIndent(html, lineStart) {
  let end = lineStart - 1;
  while (end > 0) {
    const start = html.lastIndexOf('\n', end - 1) + 1;
    const line = html.slice(start, end).replace(/\r$/, '');
    if (line.trim()) {
      if (/^<head\b/i.test(line.trim())) return null;
      return /^[ \t]*/.exec(line)[0];
    }
    end = start - 1;
  }
  return null;
}

function inject(html) {
  if (html.includes(AD_URL)) return { status: 'already' };

  const close = findHeadClose(html);
  if (close === -1) return { status: 'no-head' };

  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const lineStart = html.lastIndexOf('\n', close - 1) + 1;
  const before = html.slice(lineStart, close);
  const wholeLine = /^[ \t]*$/.test(before);
  const closeIndent = wholeLine ? before : '';
  const prev = wholeLine ? previousIndent(html, lineStart) : null;
  const childIndent = wholeLine ? (prev === null ? `${closeIndent}  ` : prev) : '  ';
  const block = adBlock(childIndent, eol) + eol;

  const at = wholeLine ? lineStart : close;
  return { status: 'changed', html: html.slice(0, at) + block + html.slice(at) };
}

function main() {
  const all = [];
  collect(ROOT, all);
  const targets = all.map(toRel).filter(isTarget).sort();
  const counts = { changed: 0, already: 0, 'no-head': 0, error: 0 };
  const changed = [];
  const noHead = [];

  for (const rel of targets) {
    const file = path.join(ROOT, rel);
    let html;
    try {
      html = fs.readFileSync(file, 'utf8');
    } catch (err) {
      counts.error++;
      console.error(`[read-error] ${rel}: ${err.message}`);
      continue;
    }

    const result = inject(html);
    if (result.status === 'changed') {
      counts.changed++;
      changed.push(rel);
      if (!DRY_RUN) {
        try {
          fs.writeFileSync(file, result.html, 'utf8');
        } catch (err) {
          counts.error++;
          console.error(`[write-error] ${rel}: ${err.message}`);
          continue;
        }
      }
    } else {
      counts[result.status]++;
      if (result.status === 'no-head') noHead.push(rel);
    }
  }

  console.log(`Adsterra injector${DRY_RUN ? ' (dry-run)' : ''}`);
  console.log(`targets: ${targets.length}`);
  console.log(`changed: ${counts.changed}`);
  console.log(`already: ${counts.already}`);
  console.log(`no-head: ${counts['no-head']}`);
  if (counts.error) console.log(`errors: ${counts.error}`);
  if (changed.length) {
    console.log('changed files (first 10):');
    changed.slice(0, 10).forEach((f) => console.log(`  ${f}`));
    if (changed.length > 10) console.log(`  ... ${changed.length - 10} more`);
  }
  if (noHead.length) {
    console.log('no-head files:');
    noHead.forEach((f) => console.log(`  ${f}`));
  }

  if (counts.error) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { findHeadClose, inject, isTarget };
