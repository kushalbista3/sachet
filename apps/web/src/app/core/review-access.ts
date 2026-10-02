import { HttpClient, HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { REVIEW_PASSWORD_HEADER } from '@sachet/shared';
import { type Observable, tap } from 'rxjs';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Read-only by default. The API refuses every action (anything that is not a read) unless the
 * request carries the review password, and the API is what checks it. This service only holds
 * the password a reviewer typed, for as long as the page is open: it is never in the viewer's
 * code, never written to browser storage, and gone on reload. While nothing is held, every action
 * button in the viewer is disabled.
 */
@Injectable({ providedIn: 'root' })
export class ReviewAccess {
  private readonly http = inject(HttpClient);
  private password: string | null = null;

  /** Does the server accept actions at all? null until it has answered; false when no review password is set there. */
  readonly configured = signal<boolean | null>(null);
  readonly statusError = signal(false);
  /** True once the API has accepted the typed password. */
  readonly unlocked = signal(false);
  /** The reviewer's name, kept for the next action so it is not typed again (memory only). */
  readonly reviewer = signal('');

  /** Asks the server whether a review password is set (it never says anything about the password). */
  refresh(): void {
    this.statusError.set(false);
    this.http.get<{ configured: boolean }>('/api/review/status').subscribe({
      next: (s) => this.configured.set(s.configured),
      error: () => this.statusError.set(true),
    });
  }

  /** Sends the password to the API to be checked; it is kept only if the API accepts it. */
  unlock(password: string): Observable<unknown> {
    return this.http.post('/api/review/unlock', null, { headers: { [REVIEW_PASSWORD_HEADER]: password } }).pipe(
      tap(() => {
        this.password = password;
        this.unlocked.set(true);
      }),
    );
  }

  lock(): void {
    this.password = null;
    this.unlocked.set(false);
  }

  /** For the interceptor only. */
  held(): string | null {
    return this.password;
  }
}

/** Only characters a request header can carry: printable ASCII. */
export function passwordCanBeSent(password: string): boolean {
  return /^[\x20-\x7e]+$/.test(password);
}

/**
 * Adds the held password to actions sent to the API, and to nothing else: not to reads, and not
 * to any other address. If the API then refuses an action as unauthorised, the password is
 * dropped and the viewer is view-only again.
 */
export const reviewPasswordInterceptor: HttpInterceptorFn = (req, next) => {
  const isAction = !READS.has(req.method) && req.url.startsWith('/api/');
  if (!isAction) return next(req);
  const access = inject(ReviewAccess);
  const password = access.held();
  const out = password && !req.headers.has(REVIEW_PASSWORD_HEADER) ? req.clone({ setHeaders: { [REVIEW_PASSWORD_HEADER]: password } }) : req;
  return next(out).pipe(
    tap({
      error: (e: unknown) => {
        if (e instanceof HttpErrorResponse && (e.status === 401 || e.status === 403)) access.lock();
      },
    }),
  );
};
