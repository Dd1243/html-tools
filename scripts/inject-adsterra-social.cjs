#!/usr/bin/env node
/**
 * Inject the Adsterra Social Bar snippet immediately before </body>.
 *
 * Included:
 *   index.html, about.html, tools-directory.html, tools/**, guides/**
 *
 * Excluded:
 *   contact.html, privacy-policy.html, terms.html, 404.html, offline.html,
 *   verification files, docs/, templates/, design-reference/,
 *   design-templates/, .tmp/, output/
 *
 * Idempotent: a file that already references the Social Bar ad unit is skipped.
 *
 * Usage:
 *   node scripts/inject-adsterra-social.cjs --dry-run
 *   node scripts/inject-adsterra-social.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const AD_URL = 'https://bauval.org/14/56e68f9da602315a9c2e8be8f766399f';
const MARKER = '<!-- Adsterra Social Bar -->';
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

/** The real closing </body> is the last one in the document. */
function findBodyClose(html) {
  const matches = [...html.matchAll(/<\/body\s*>/gi)];
  if (!matches.length) return -1;
  return matches[matches.length - 1].index;
}

function socialBlock(indent, eol) {
  return [
    `${indent}${MARKER}`,
    `${indent}<script`,
    `${indent}  data-cfasync="false"`,
    `${indent}  src="${AD_URL}"`,
    `${indent}></script>`
  ].join(eol);
}

function inject(html) {
  if (html.includes(AD_URL)) return { status: 'already' };

  const close = findBodyClose(html);
  if (close === -1) return { status: 'no-body' };

  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const lineStart = html.lastIndexOf('\n', close - 1) + 1;
  const before = html.slice(lineStart, close);
  const wholeLine = /^[ \t]*$/.test(before);
  const childIndent = wholeLine ? `${before}  ` : '  ';
  const block = socialBlock(childIndent, eol) + eol;
  const at = wholeLine ? lineStart : close;

  return { status: 'changed', html: html.slice(0, at) + block + html.slice(at) };
}

function main() {
  const all = [];
  collect(ROOT, all);
  const targets = all.map(toRel).filter(isTarget).sort();
  const counts = { changed: 0, already: 0, 'no-body': 0, error: 0 };
  const changed = [];
  const noBody = [];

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
      if (result.status === 'no-body') noBody.push(rel);
    }
  }

  console.log(`Adsterra Social Bar injector${DRY_RUN ? ' (dry-run)' : ''}`);
  console.log(`targets: ${targets.length}`);
  console.log(`changed: ${counts.changed}`);
  console.log(`already: ${counts.already}`);
  console.log(`no-body: ${counts['no-body']}`);
  if (counts.error) console.log(`errors: ${counts.error}`);
  if (changed.length) {
    console.log('changed files (first 10):');
    changed.slice(0, 10).forEach((f) => console.log(`  ${f}`));
    if (changed.length > 10) console.log(`  ... ${changed.length - 10} more`);
  }
  if (noBody.length) {
    console.log('no-body files:');
    noBody.forEach((f) => console.log(`  ${f}`));
  }

  if (counts.error) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { findBodyClose, inject, isTarget };
