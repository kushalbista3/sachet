import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { CURRENT_METHOD } from '@sachet/shared';
import { Icon, type IconName } from './shared/icon';

interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  exact?: boolean;
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly method = CURRENT_METHOD;
  protected readonly nav: NavItem[] = [
    { path: '/', label: 'Overview', icon: 'layout-dashboard', exact: true },
    { path: '/lakes', label: 'Lakes', icon: 'waves' },
    { path: '/review', label: 'Review queue', icon: 'inbox' },
    { path: '/candidates', label: 'Candidates', icon: 'scan-search' },
    { path: '/coverage', label: 'Coverage', icon: 'calendar-days' },
    { path: '/methods', label: 'Methods & sources', icon: 'book-open' },
  ];
}
