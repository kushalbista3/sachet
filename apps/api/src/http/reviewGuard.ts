/**
 * Read-only by default. Every request that is not a read (GET, HEAD, OPTIONS) needs the review
 * password, sent in the X-Sachet-Review-Password header and compared in constant time. The
 * password is the REVIEW_PASSWORD environment variable; while it is unset, every such request
 * is refused, so the API cannot be written to through HTTP at all. It guards the review actions,
 * the candidate and lineage actions and "Measure this date" (which calls Earth Engine), and any
 * route added later, because it sits in front of the whole API.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { REVIEW_PASSWORD_HEADER } from '@sachet/shared';
import { HttpError } from './errors.js';

export { REVIEW_PASSWORD_HEADER };
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** After this many wrong passwords from one address within the window, further tries are refused until it has passed. */
export const MAX_WRONG_TRIES = 10;
export const TRY_WINDOW_MS = 60_000;
/** Addresses remembered for wrong tries; when the list is full, addresses with no recent try are dropped. */
const MAX_TRACKED_ADDRESSES = 10_000;

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

export interface ReviewGuard {
  /** Express middleware for everything under /api. */
  guard: RequestHandler;
  /** Throws unless the request carries the right password (used by the unlock check). */
  check(req: Request): void;
  configured: boolean;
}

export function createReviewGuard(password: string | undefined, now: () => number = Date.now): ReviewGuard {
  const expected = password ? digest(password) : null;
  const wrong = new Map<string, number[]>();

  function check(req: Request): void {
    if (!expected) throw new HttpError(403, 'read_only', 'This server is view-only: no review password is set, so no action is accepted.');
    const who = req.ip ?? 'unknown';
    const recent = (wrong.get(who) ?? []).filter((t) => now() - t < TRY_WINDOW_MS);
    if (recent.length >= MAX_WRONG_TRIES) {
      wrong.set(who, recent);
      throw new HttpError(429, 'too_many_attempts', 'Too many wrong passwords. Wait a minute and try again.');
    }
    const given = req.get(REVIEW_PASSWORD_HEADER);
    if (typeof given !== 'string' || !timingSafeEqual(digest(given), expected)) {
      if (typeof given === 'string' && given !== '') {
        if (wrong.size >= MAX_TRACKED_ADDRESSES) forgetOld();
        wrong.set(who, [...recent, now()]);
      }
      throw new HttpError(401, 'review_password_required', given ? 'The review password is not correct.' : 'This action needs the review password.');
    }
    wrong.delete(who);
  }

  /** Keeps the list of addresses bounded: drops every address with no wrong try inside the window. */
  function forgetOld(): void {
    for (const [who, tries] of wrong) if (!tries.some((t) => now() - t < TRY_WINDOW_MS)) wrong.delete(who);
    if (wrong.size >= MAX_TRACKED_ADDRESSES) wrong.clear();
  }

  return {
    configured: !!expected,
    check,
    guard: (req, _res, next) => {
      if (READ_METHODS.has(req.method)) { next(); return; }
      check(req);
      next();
    },
  };
}
