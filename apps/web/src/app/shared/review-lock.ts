import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { apiErrorMessage } from '../core/api.service';
import { ReviewAccess, passwordCanBeSent } from '../core/review-access';
import { Icon } from './icon';

/**
 * The read-only switch in the top bar. "View only" until a reviewer types the review password
 * and the API accepts it; the password is held in memory for this page only. When the server has
 * no review password, it accepts no action and this control says so.
 */
@Component({
  selector: 'sx-review-lock',
  imports: [Icon],
  template: `
    @if (access.unlocked()) {
      <span class="state on"><sx-icon name="lock-open" [size]="14" />Review unlocked</span>
      <button type="button" (click)="access.lock()">Lock</button>
    } @else {
      <span class="state" [title]="hint()"><sx-icon name="lock" [size]="14" />View only</span>
      @if (access.configured()) {
        <button type="button" (click)="toggle()" [attr.aria-expanded]="open()" aria-controls="review-unlock">Unlock review</button>
      } @else if (access.configured() === false) {
        <span class="why">no actions accepted</span>
      } @else if (access.statusError()) {
        <button type="button" (click)="access.refresh()" title="The API did not say whether it accepts actions"><sx-icon name="refresh-cw" [size]="13" />Retry</button>
      }
    }
    @if (open() && !access.unlocked()) {
      <form id="review-unlock" class="panel" (submit)="$event.preventDefault(); submit()" (keydown.escape)="close()">
        <label for="review-password">Review password</label>
        <input #field id="review-password" type="password" autocomplete="off" [value]="typed()" (input)="typed.set($any($event.target).value)" [disabled]="busy()" />
        <div class="row">
          <button type="submit" class="primary" [disabled]="busy() || !typed()">{{ busy() ? 'Checking…' : 'Unlock' }}</button>
          <button type="button" (click)="close()">Cancel</button>
        </div>
        @if (error()) { <p class="err" role="alert">{{ error() }}</p> }
        <p class="note">Checked by the server. Kept in this page's memory only, and gone when the page is reloaded.</p>
      </form>
    }
  `,
  styles: `
    :host { position: relative; display: flex; align-items: center; gap: var(--space-2); }
    .state { display: inline-flex; align-items: center; gap: 6px; color: var(--ink); font-weight: 500; white-space: nowrap; }
    .state sx-icon { color: var(--slate); }
    .state.on sx-icon { color: var(--water); }
    .why { color: var(--slate); font-size: var(--text-xs); white-space: nowrap; }
    button { padding: 6px var(--space-2); white-space: nowrap; }
    .panel { position: absolute; top: calc(100% + 10px); right: 0; z-index: 1200; width: 280px; display: grid; gap: var(--space-2); padding: var(--space-3) var(--space-4); background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: 0 6px 20px color-mix(in srgb, var(--ink) 14%, transparent); white-space: normal; }
    label { font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--slate); }
    input { width: 100%; }
    .row { display: flex; gap: var(--space-2); }
    .err { color: var(--error); font-size: var(--text-sm); }
    .note { color: var(--slate); font-size: var(--text-xs); line-height: 1.45; }
    @media (max-width: 800px) {
      :host { flex-wrap: wrap; }
      .panel { position: static; width: 100%; box-shadow: none; }
    }
  `,
})
export class ReviewLock {
  protected readonly access = inject(ReviewAccess);
  protected readonly open = signal(false);
  protected readonly typed = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  constructor() {
    this.access.refresh();
  }

  protected hint(): string {
    if (this.access.configured() === false) return 'No review password is set on the server, so it refuses every action.';
    if (this.access.configured()) return 'Actions are disabled until the review password is entered.';
    return this.access.statusError() ? 'The API did not say whether it accepts actions.' : '';
  }

  protected toggle(): void {
    this.open.set(!this.open());
    this.error.set(null);
    if (this.open()) setTimeout(() => this.field()?.nativeElement.focus());
  }

  protected close(): void {
    this.open.set(false);
    this.typed.set('');
    this.error.set(null);
  }

  protected submit(): void {
    const password = this.typed();
    if (!password || this.busy()) return;
    if (!passwordCanBeSent(password)) {
      this.error.set('The review password uses plain letters, digits and punctuation only.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.access.unlock(password).subscribe({
      next: () => {
        this.busy.set(false);
        this.close();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.typed.set('');
        this.error.set(apiErrorMessage(e));
        this.access.refresh();
      },
    });
  }
}
