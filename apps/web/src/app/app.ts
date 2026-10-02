import { Component, DestroyRef, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { CURRENT_METHOD } from '@sachet/shared';
import { ApiService, type LatestStored } from './core/api.service';
import { Icon, type IconName } from './shared/icon';
import { ReviewLock } from './shared/review-lock';

interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  exact?: boolean;
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, DatePipe, ReviewLock],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly api = inject(ApiService);
  protected readonly method = CURRENT_METHOD;
  /** undefined while loading, null when nothing is stored, 'error' when the API could not say. */
  protected readonly latest = signal<LatestStored | null | undefined | 'error'>(undefined);

  constructor() {
    const load = () => this.api.status().subscribe({ next: (s) => this.latest.set(s.latestMeasurementStored), error: () => this.latest.set('error') });
    load();
    const timer = setInterval(load, 5 * 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected asStored(v: LatestStored | null | undefined | 'error'): LatestStored | null {
    return v && v !== 'error' ? v : null;
  }
  /** The navigation is behind a Menu button on narrow screens. */
  protected readonly menuOpen = signal(false);
  protected readonly nav: NavItem[] = [
    { path: '/', label: 'Home', icon: 'house', exact: true },
    { path: '/purepu', label: 'Purepu case study', icon: 'mountain-snow' },
    { path: '/overview', label: 'Overview', icon: 'layout-dashboard' },
    { path: '/lakes', label: 'Lakes', icon: 'waves' },
    { path: '/review', label: 'Review queue', icon: 'inbox' },
    { path: '/candidates', label: 'Candidates', icon: 'scan-search' },
    { path: '/coverage', label: 'Limits and coverage', icon: 'calendar-days' },
    { path: '/methods', label: 'Methods & sources', icon: 'book-open' },
  ];
}
