import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import type { Review, ReviewAction } from '@sachet/shared';
import { ApiService, apiErrorMessage, type ReviewTarget } from '../core/api.service';
import { shortDate } from '../core/format';
import { ReviewAccess } from '../core/review-access';
import { Icon, type IconName } from './icon';
import { ErrorState } from './states';

type Offered = Exclude<ReviewAction, 'note'>;

const RECORD: Record<ReviewAction, { label: string; icon: IconName }> = {
  note: { label: 'Note', icon: 'file-text' },
  needs_more_data: { label: 'Needs more data', icon: 'circle-help' },
  confirm: { label: 'Confirmed', icon: 'badge-check' },
  dismiss: { label: 'Dismissed', icon: 'circle-x' },
};
const BUTTON: Record<Offered, string> = { confirm: 'Confirm', dismiss: 'Dismiss', needs_more_data: 'Needs more data' };

/** What each action does, said before it is recorded. */
const EXPLAIN: Record<ReviewTarget['kind'], Record<Offered, string>> = {
  candidate: {
    confirm: 'Confirm: this is open water that belongs in the registry. The candidate joins the registry as a discovered lake and is measured like any other lake from then on. A decision is one-way.',
    dismiss: 'Dismiss: this is not a lake (for example snow, ice or shadow). A reason is required. The observations are kept, and a clearly different detection at the same place comes back for review.',
    needs_more_data: 'Needs more data: looked at, and it cannot be decided yet. The candidate stays under review.',
  },
  growth_flag: {
    confirm: 'Confirm: the measured change behind this flag is real in the scenes. It says nothing about whether or when the lake might drain. The flag and its evidence are not changed.',
    dismiss: 'Dismiss: the change is not real (for example an artefact of one scene). A reason is required. The flag and its evidence are kept.',
    needs_more_data: 'Needs more data: looked at, and it cannot be decided yet. The flag stays open.',
  },
};

/**
 * The review record of one candidate or one lake flag, and the three review actions. Every
 * action is one more record with the reviewer's name and the time; nothing is edited and no
 * evidence is removed. The buttons are disabled until the viewer is unlocked, and the API
 * refuses an action without the review password whatever the viewer shows.
 */
@Component({
  selector: 'sx-review-actions',
  imports: [Icon, ErrorState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="history">
      <span class="eyebrow">Review</span>
      @if (latest(); as r) {
        <div class="record">
          <p class="who"><span class="act"><sx-icon [name]="RECORD[r.action].icon" [size]="14" />{{ RECORD[r.action].label }}</span> by {{ r.reviewer }}, <time [attr.datetime]="r.reviewedAt">{{ shortDate(r.reviewedAt) }}</time></p>
          <p class="first">{{ firstLine(r.text) }}</p>
          @if (hasMore(r.text)) {
            <details><summary>Full record</summary><p class="full">{{ r.text }}</p><p class="stamp">Recorded <time [attr.datetime]="r.recordedAt">{{ stamp(r.recordedAt) }}</time> UTC</p></details>
          }
        </div>
        @if (earlier().length) {
          <details class="earlier">
            <summary>{{ earlier().length }} earlier</summary>
            @for (e of earlier(); track e._id) {
              <div class="record">
                <p class="who"><span class="act"><sx-icon [name]="RECORD[e.action].icon" [size]="14" />{{ RECORD[e.action].label }}</span> by {{ e.reviewer }}, <time [attr.datetime]="e.reviewedAt">{{ shortDate(e.reviewedAt) }}</time></p>
                <p class="full">{{ e.text }}</p>
              </div>
            }
          </details>
        }
      } @else {
        <p class="none"><sx-icon name="clock" [size]="13" />Not reviewed yet</p>
      }
    </div>

    <div class="actions">
      @for (a of OFFERED; track a) {
        <button type="button" (click)="start(a)" [disabled]="!can(a)" [attr.aria-pressed]="form() === a">{{ BUTTON[a] }}</button>
      }
      @if (!access.unlocked()) {
        <span class="why"><sx-icon name="lock" [size]="13" />View only: unlock review to act</span>
      } @else if (decided()) {
        <span class="why">{{ decided() === 'CONFIRMED' ? 'Confirmed' : 'Dismissed' }}: a decision is one-way.</span>
      }
    </div>

    @if (form(); as a) {
      <form (submit)="$event.preventDefault(); record(a)">
        <p class="explain">{{ EXPLAIN[target().kind][a] }}</p>
        <label>Reviewer<input class="text" type="text" autocomplete="off" [value]="access.reviewer()" (input)="access.reviewer.set($any($event.target).value)" [disabled]="busy()" required /></label>
        <label>Reason<textarea rows="3" [value]="reason()" (input)="reason.set($any($event.target).value)" [disabled]="busy()" required></textarea></label>
        <div class="row">
          <button type="submit" class="primary" [disabled]="busy() || !ready()">{{ busy() ? 'Recording…' : 'Record: ' + BUTTON[a].toLowerCase() }}</button>
          <button type="button" (click)="cancel()" [disabled]="busy()">Cancel</button>
          <span class="why">Recorded with your name and the time. A record is never edited or deleted.</span>
        </div>
        @if (error()) { <sx-error-state title="Not recorded" [message]="error()!" /> }
      </form>
    }
    @if (notice()) { <p class="notice" role="status"><sx-icon name="check" [size]="14" />{{ notice() }}</p> }
  `,
  styles: `
    :host { display: grid; gap: var(--space-2); min-width: 0; padding-top: var(--space-3); border-top: 1px solid var(--line); }
    .history { display: grid; gap: 4px; min-width: 0; }
    .record { display: grid; gap: 2px; font-size: var(--text-sm); min-width: 0; }
    .who { color: var(--slate); }
    .act { display: inline-flex; align-items: center; gap: 5px; color: var(--ink); font-weight: 500; }
    .act sx-icon { position: relative; top: 2px; color: var(--slate); }
    .first { color: var(--ink); }
    .full { white-space: pre-line; color: var(--ink); max-width: 80ch; margin-top: 4px; }
    .stamp { font-size: var(--text-xs); color: var(--slate); margin-top: 4px; }
    .none { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-sm); color: var(--slate); }
    .earlier { display: grid; gap: var(--space-2); }
    .earlier .record { margin-top: var(--space-2); padding-left: var(--space-3); border-left: 2px solid var(--line); }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .actions button[aria-pressed='true'] { border-color: var(--water); }
    .why { display: inline-flex; align-items: center; gap: 5px; font-size: var(--text-xs); color: var(--slate); }
    form { display: grid; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius-sm); background: color-mix(in srgb, var(--paper) 60%, var(--surface)); }
    .explain { font-size: var(--text-sm); max-width: 80ch; }
    label { display: grid; gap: 4px; font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--slate); }
    label input { max-width: 320px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .notice { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-sm); color: var(--ink); }
    .notice sx-icon { color: var(--confirmed); }
  `,
})
export class ReviewActions {
  private readonly api = inject(ApiService);
  protected readonly access = inject(ReviewAccess);

  /** The candidate or the flag the actions are about. */
  readonly target = input.required<ReviewTarget>();
  /** Its review records, oldest first. */
  readonly reviews = input<Review[]>([]);
  /** A candidate's decision, once made: confirm and dismiss are one-way. */
  readonly decided = input<'CONFIRMED' | 'DISMISSED' | null>(null);
  /** Emitted after the API has stored a record, so the page can reload what it shows. */
  readonly recorded = output<Review>();

  protected readonly RECORD = RECORD;
  protected readonly BUTTON = BUTTON;
  protected readonly EXPLAIN = EXPLAIN;
  protected readonly OFFERED: Offered[] = ['confirm', 'dismiss', 'needs_more_data'];
  protected readonly shortDate = shortDate;

  protected readonly form = signal<Offered | null>(null);
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly latest = computed(() => this.reviews().at(-1) ?? null);
  /** Newest first, without the latest one. */
  protected readonly earlier = computed(() => this.reviews().slice(0, -1).reverse());
  protected readonly ready = computed(() => this.access.reviewer().trim() !== '' && this.reason().trim() !== '');

  protected can(a: Offered): boolean {
    if (!this.access.unlocked() || this.busy()) return false;
    return a === 'needs_more_data' || !this.decided();
  }

  protected firstLine(text: string): string {
    return text.split('\n')[0] ?? '';
  }
  protected hasMore(text: string): boolean {
    return text.includes('\n');
  }
  /** "2026-10-02 02:58" from an ISO time. */
  protected stamp(iso: string): string {
    return iso.slice(0, 16).replace('T', ' ');
  }

  protected start(a: Offered): void {
    this.error.set(null);
    this.notice.set(null);
    this.form.set(this.form() === a ? null : a);
  }

  protected cancel(): void {
    this.form.set(null);
    this.reason.set('');
    this.error.set(null);
  }

  protected record(a: Offered): void {
    if (!this.ready() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    const reviewer = this.access.reviewer().trim();
    this.api.review(this.target(), a, reviewer, this.reason().trim()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.cancel();
        this.notice.set(`Recorded: ${BUTTON[a].toLowerCase()}, by ${reviewer}.`);
        this.recorded.emit(r.review);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.error.set(apiErrorMessage(e));
      },
    });
  }
}
