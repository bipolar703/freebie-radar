/** Render public Atom feed and iCalendar deadline feed from offers.json. */
import { HOUR_MS, computeStatus } from '../../public/app/core.js';

export function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function siteBase(siteUrl) {
  const value = String(siteUrl || 'https://bipolar703.github.io/freebie-radar/');
  return value.endsWith('/') ? value : `${value}/`;
}

function statusLabel(status) {
  return status === 'upcoming' ? 'UPCOMING' : 'LIVE';
}

function worthPhrase(offer) {
  if (offer.worth?.label) return ` Worth about ${offer.worth.label} — yours to keep while the offer lasts.`;
  return '';
}

function windowPhrase(offer, now) {
  const parts = [];
  if (offer.startsAt) parts.push(`starts ${offer.startsAt}`);
  if (offer.endsAt) parts.push(`ends ${offer.endsAt}`);
  if (offer.endsAt) {
    const diff = Date.parse(offer.endsAt) - now;
    if (diff > 0) parts.push(`${Math.floor(diff / HOUR_MS)}h left`);
  }
  return parts.length ? ` Window: ${parts.join(' · ')}.` : '';
}

/** Atom 1.0 feed of live and upcoming offers with claim links. */
export function buildAtomFeed(offers, { siteUrl = 'https://bipolar703.github.io/freebie-radar/', generatedAt = new Date().toISOString() } = {}) {
  const base = siteBase(siteUrl);
  const now = Date.parse(generatedAt);
  const items = offers
    .filter((offer) => ['live', 'upcoming'].includes(computeStatus(offer, now)))
    .sort((a, b) => {
      const sa = computeStatus(a, now) === 'live' ? 0 : 1;
      const sb = computeStatus(b, now) === 'live' ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (sa === 1) return (Date.parse(a.startsAt) || 0) - (Date.parse(b.startsAt) || 0);
      return (a.endsAt ? Date.parse(a.endsAt) : Number.POSITIVE_INFINITY) - (b.endsAt ? Date.parse(b.endsAt) : Number.POSITIVE_INFINITY);
    });

  const updated = new Date(now).toISOString();
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">',
    '  <id>urn:freebie-radar:feed</id>',
    '  <title>Freebie Radar — live free game drops</title>',
    `  <subtitle>Ad-free radar for free games, DLC and seasonal mystery drops. Updated ${xmlEscape(updated)}.</subtitle>`,
    `  <updated>${xmlEscape(updated)}</updated>`,
    '  <author><name>Freebie Radar</name><uri>https://github.com/bipolar703/freebie-radar</uri></author>',
    `  <link rel="self" type="application/atom+xml" href="${xmlEscape(`${base}feed.xml`)}"/>`,
    `  <link rel="alternate" type="text/html" href="${xmlEscape(base)}"/>`,
    '  <rights>Data attributed to Epic Games, LootScraper (MIT) and GamerPower. Feed generator is MIT licensed.</rights>',
    `  <generator uri="https://bipolar703.github.io/freebie-radar/" version="1.0.0">Freebie Radar</generator>`,
  ];

  for (const offer of items) {
    const status = computeStatus(offer, now);
    const title = `[${statusLabel(status)}] ${offer.title} — free on ${offer.storeLabel}`;
    const summary =
      `${offer.title} is free on ${offer.storeLabel} (${offer.typeLabel}; ${(offer.platforms || []).join(', ') || 'platform TBD'}).` +
      worthPhrase(offer) +
      windowPhrase(offer, now) +
      ` Claim: ${offer.claimUrl}. Confidence: ${offer.confidence}.`;
    const contentHtml =
      `<p><strong>${xmlEscape(offer.title)}</strong> is free on ${xmlEscape(offer.storeLabel)}.</p>` +
      `<p>Status: ${xmlEscape(status.toUpperCase())} · Type: ${xmlEscape(offer.typeLabel)} · Platforms: ${xmlEscape((offer.platforms || []).join(', ') || 'TBD')}</p>` +
      `<p>${xmlEscape((offer.description || '').slice(0, 500))}</p>` +
      `<p><a href="${xmlEscape(offer.claimUrl)}">Claim it on ${xmlEscape(offer.storeLabel)}</a></p>` +
      `<p><small>Sources: ${xmlEscape(offer.sourceIds.join(', '))} · Confidence: ${xmlEscape(offer.confidence)}</small></p>`;
    const categories = [
      `store:${offer.store}`,
      `type:${offer.type}`,
      `status:${status}`,
      ...(offer.platforms || []).map((p) => `platform:${p}`),
      ...(offer.isMystery ? ['tag:mystery-drop'] : []),
      ...(offer.isSeasonal ? ['tag:seasonal'] : []),
    ];
    lines.push('  <entry>');
    lines.push(`    <id>${xmlEscape(`urn:freebie-radar:offer:${offer.id}`)}</id>`);
    lines.push(`    <title>${xmlEscape(title)}</title>`);
    lines.push(`    <link rel="alternate" type="text/html" href="${xmlEscape(offer.claimUrl)}"/>`);
    lines.push(`    <published>${xmlEscape(offer.startsAt && Date.parse(offer.startsAt) <= now ? offer.startsAt : offer.discoveredAt || updated)}</published>`);
    lines.push(`    <updated>${xmlEscape(offer.updatedAt || offer.discoveredAt || updated)}</updated>`);
    lines.push(`    <author><name>Freebie Radar</name></author>`);
    for (const category of [...new Set(categories)]) lines.push(`    <category term="${xmlEscape(category)}"/>`);
    lines.push(`    <summary type="text">${xmlEscape(summary)}</summary>`);
    lines.push(`    <content type="html">${xmlEscape(contentHtml)}</content>`);
    lines.push('  </entry>');
  }

  lines.push('</feed>');
  return `${lines.join('\n')}\n`;
}

/* ------------------------------------------------------------------ */
/* iCalendar                                                           */
/* ------------------------------------------------------------------ */

export function icsEscape(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function icsDate(ms) {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/** Fold a content line at 75 UTF-8 octets (RFC 5545 §3.1). */
export function foldIcsLine(line) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const chunks = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (currentBytes + size > limit) {
      chunks.push(current);
      current = char;
      currentBytes = size;
      limit = 74; // continuation lines include a leading space
    } else {
      current += char;
      currentBytes += size;
    }
  }
  if (current) chunks.push(current);
  return chunks.join('\r\n ');
}

/**
 * Calendar with two kinds of reminders:
 *  - "Free drop" at the start of a scheduled (upcoming) drop
 *  - "Last chance" one hour before each offer expires
 */
export function buildIcs(offers, { siteUrl = 'https://bipolar703.github.io/freebie-radar/', generatedAt = new Date().toISOString() } = {}) {
  const now = Date.parse(generatedAt);
  const stamp = icsDate(now);
  const host = (() => {
    try {
      return new URL(siteBase(siteUrl)).host;
    } catch {
      return 'freebie-radar.local';
    }
  })();
  const base = siteBase(siteUrl);
  const events = [];

  for (const offer of offers) {
    const ends = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
    if (!Number.isFinite(ends) || ends <= now) continue;
    const starts = offer.startsAt ? Date.parse(offer.startsAt) : NaN;
    const status = computeStatus(offer, now);
    const sources = (offer.sourceIds || []).join(', ');
    const valueLine = offer.worth?.label ? ` Worth about ${offer.worth.label}.` : '';

    if (status === 'upcoming' && Number.isFinite(starts) && starts > now) {
      const endMs = Math.min(starts + HOUR_MS, ends);
      events.push({
        sort: starts,
        lines: [
          'BEGIN:VEVENT',
          `UID:freebie-radar-drop-${offer.id}@${host}`,
          `DTSTAMP:${stamp}`,
          `DTSTART:${icsDate(starts)}`,
          `DTEND:${icsDate(endMs > starts ? endMs : starts + HOUR_MS)}`,
          `SUMMARY:${icsEscape(`Free drop: ${offer.title} — ${offer.storeLabel}`)}`,
          `DESCRIPTION:${icsEscape(`New free drop on ${offer.storeLabel}.${valueLine} Claim: ${offer.claimUrl} Sources: ${sources}.`)}`,
          `URL:${offer.claimUrl}`,
          'CATEGORIES:Freebie Radar,Drop',
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'TRIGGER:PT0S',
          `DESCRIPTION:${icsEscape(`${offer.title} is now free on ${offer.storeLabel}`)}`,
          'END:VALARM',
          'END:VEVENT',
        ],
      });
    }

    if (ends > now) {
      const startMs = Math.max(now, ends - HOUR_MS);
      events.push({
        sort: startMs,
        lines: [
          'BEGIN:VEVENT',
          `UID:freebie-radar-lastchance-${offer.id}@${host}`,
          `DTSTAMP:${stamp}`,
          `DTSTART:${icsDate(startMs)}`,
          `DTEND:${icsDate(ends)}`,
          `SUMMARY:${icsEscape(`Last chance: ${offer.title} — ${offer.storeLabel}`)}`,
          `DESCRIPTION:${icsEscape(`Free offer expires ${new Date(ends).toISOString()}.${valueLine} Claim: ${offer.claimUrl} Sources: ${sources}.`)}`,
          `URL:${offer.claimUrl}`,
          'CATEGORIES:Freebie Radar,Deadline',
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'TRIGGER:-PT30M',
          `DESCRIPTION:${icsEscape(`${offer.title} expires in 30 minutes on ${offer.storeLabel}`)}`,
          'END:VALARM',
          'END:VEVENT',
        ],
      });
    }
  }

  events.sort((a, b) => a.sort - b.sort);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Freebie Radar//Freebie Radar 1.0//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Freebie Radar — Free Game Deadlines',
    `X-WR-CALDESC:${icsEscape('Drop starts and last-chance reminders for live and upcoming free game offers. Times are UTC.')}`,
    `X-WR-CALSRC:${base}freebies.ics`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
    'X-PUBLISHED-TTL:PT6H',
    `URL:${base}freebies.ics`,
    `SOURCE:${base}`,
    ...events.flatMap((event) => event.lines),
    'END:VCALENDAR',
  ];
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}
