'use strict';
/* AI memory: a small markdown file (ai-memory.md) of lasting facts about the user —
 * injuries, diet, schedule, goals, fitness level, how much detail they like.
 * The AI reads it with every request and can add/remove lines ("remember"/"forget");
 * the user can edit it freely in Settings → AI. */

const SECTIONS = [
  ['Health', /^(health|injur(y|ies)|medical|pain|condition|body)$/i],
  ['Diet', /^(diet|food|nutrition|allerg(y|ies)|eating|meals?|dietary)$/i],
  ['Fitness', /^(fitness|training|level|experience|exercise|workouts?|gym)$/i],
  ['Schedule', /^(schedule|class(es)?|school|work|job|routine|time|availability)$/i],
  ['Goals', /^(goals?|aims?|targets?)$/i],
  ['Preferences', /^(pref(erence)?s?|style|detail|format|likes?|dislikes?)$/i],
];
const HEADER = '# About me\n_The AI reads this with every request and may add to it. Edit freely._\n';
/** What a new memory starts with (and what's added once to an older one — see main.js). */
const DEFAULT_FACTS = ['Add my plans directly to my schedule instead of saving them to memory or my profile'];
const DEFAULT_MEMORY = `${HEADER}\n## Preferences\n${DEFAULT_FACTS.map((f) => `- ${f}`).join('\n')}\n`;
const MAX_FILE = 20000;
const MAX_PROMPT = 3000;

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const isBullet = (l) => /^\s*[-*]\s+/.test(l);
const isHeading = (l) => /^#{1,3}\s+/.test(l);

/** "Health: Achilles tendinitis" → ['Health', 'Achilles tendinitis']; no known prefix → Notes */
function sectionFor(text) {
  const t = String(text ?? '').trim().replace(/^[-*]\s+/, '');
  const m = /^([A-Za-z][\w &/-]{1,24}):\s*(.+)$/s.exec(t);
  if (m) for (const [name, re] of SECTIONS) if (re.test(m[1].trim())) return [name, m[2].trim()];
  return ['Notes', t];
}

function applyUpdates(md, remember = [], forget = []) {
  let lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  if (!String(md || '').trim()) lines = HEADER.split('\n');
  const added = [], removed = [];

  for (const f of (Array.isArray(forget) ? forget : []).slice(0, 10)) {
    const q = norm(sectionFor(f)[1]);
    if (q.length < 3) continue;
    lines = lines.filter((l) => {
      if (isBullet(l) && norm(l).includes(q)) { removed.push(l.replace(/^\s*[-*]\s+/, '')); return false; }
      return true;
    });
  }

  for (const r of (Array.isArray(remember) ? remember : []).slice(0, 10)) {
    const [sec, raw] = sectionFor(r);
    const text = raw.replace(/\s+/g, ' ').slice(0, 300);
    const q = norm(text);
    if (q.length < 3) continue;
    // already known (same or a more detailed line exists) → skip
    if (lines.some((l) => isBullet(l) && norm(l).includes(q))) continue;
    // a shorter, older version of this fact → replace it with the new one
    const older = lines.findIndex((l) => isBullet(l) && norm(l).length >= 8 && q.includes(norm(l)));
    if (older >= 0) { lines[older] = `- ${text}`; added.push(text); continue; }
    const h = lines.findIndex((l) => /^##\s+/.test(l) && norm(l) === norm(sec));
    if (h < 0) {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      lines.push('', `## ${sec}`, `- ${text}`);
    } else {
      let last = h;
      for (let i = h + 1; i < lines.length && !isHeading(lines[i]); i++) if (lines[i].trim()) last = i;
      lines.splice(last + 1, 0, `- ${text}`);
    }
    added.push(text);
  }

  // drop "## Section" headings that no longer have anything under them
  lines = lines.filter((l, i) => {
    if (!/^##\s+/.test(l)) return true;
    for (let j = i + 1; j < lines.length && !isHeading(lines[j]); j++) if (lines[j].trim()) return true;
    return false;
  });
  const out = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return { md: out.slice(0, MAX_FILE), added, removed };
}

/** What goes into the prompt: just the facts (no title/help line), capped for tokens. */
function forPrompt(md) {
  const body = String(md || '').replace(/\r\n/g, '\n').split('\n')
    .filter((l) => l.trim() && !/^#\s/.test(l) && !/^_.*_$/.test(l.trim()))
    .join('\n');
  return body.length > MAX_PROMPT ? body.slice(0, MAX_PROMPT) + '\n…' : body;
}

const countFacts = (md) => String(md || '').split('\n').filter(isBullet).length;

module.exports = { applyUpdates, forPrompt, sectionFor, countFacts, HEADER, MAX_FILE, DEFAULT_FACTS, DEFAULT_MEMORY };
